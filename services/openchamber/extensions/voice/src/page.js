import { connectHost } from '@openchamber/sdk'
import { RATE, loudness, toPcm16 } from './audio.js'
import * as speech from './speech.js'

const RECORD_MAX_MS = 5 * 60_000
const RECOGNIZING = 'Recognizing…'
const SENDING = 'Sending…'
const NO_SUMMARY = 'No summary this time, reading the answer itself.'

const host = connectHost()
const byId = (id) => document.getElementById(id)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let session = null      // the chat that is open in OpenChamber
let state = 'idle'      // idle | opening | recording | busy | speaking | blocked
let label = ''          // what the button says in the busy state
let audio = null        // one AudioContext, unlocked by the first tap, so that later answers can play by themselves
let recording = null
let playing = null
let queued = null       // a phrase that waits for the agent or for a tap
let waitingTurn = false // an answer came while the user was speaking
let last = null         // { reply, spoken } of the last answer
let run = 0             // a new action makes older asynchronous work stop

const MESSAGES = {
  SESSION_BUSY: 'The agent is still working.',
  NO_SESSION: 'Open a chat first, then come back to this page.',
  NO_MODEL: 'No Small Model is selected in the settings.',
  DENIED: 'No access to the microphone.',
  NOT_FOUND: 'No microphone found.',
  NOT_GRANTED: 'The extension has not been given its permissions.',
  NO_SERVICE: 'The extension has not been given its permissions.',
  UNSUPPORTED: 'This browser or OpenChamber version does not support recording.',
}
const explain = (error) => MESSAGES[error?.code] ?? error?.message ?? 'Something went wrong.'

// ---- screen

function set(next, text) {
  state = next
  if (text !== undefined) label = text
  render()
}

const show = (text) => { byId('text').textContent = text }

function render() {
  const waiting = state === 'idle' && queued
  const working = state === 'idle' && !queued && session?.busy
  document.documentElement.dataset.state = waiting && !session?.busy ? 'queued' : working || (waiting && session?.busy) ? 'working' : state
  byId('label').textContent = {
    idle: !session ? 'Open a chat'
      : waiting ? (session.busy ? 'Agent is working, phrase is waiting' : 'Send the phrase')
      : working ? 'Agent is working' : 'Tap and speak',
    opening: 'Starting the microphone…',
    recording: 'Listening. Tap to send',
    busy: label,
    speaking: 'Speaking. Tap to reply',
    blocked: 'Tap to listen',
  }[state]
  byId('level').style.transform = 'scaleY(0)'

  const buttons = []
  if (state === 'recording') buttons.push(['Cancel', cancelRecording])
  else if (state === 'speaking' || state === 'blocked') buttons.push(['Stop', stopEverything])
  else if (waiting) buttons.push(['Delete the phrase', () => { queued = null; show(''); render() }])
  else if (state === 'idle' && last) buttons.push(['Repeat', repeat], ['More details', details])
  byId('more').replaceChildren(...buttons.map(([text, action]) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = text
    button.onclick = () => { unlock(); void action() }
    return button
  }))
}

function fail(error) {
  console.error(error)
  show(explain(error))
  set('idle')
}

// ---- service

async function service(path, { bytes, responseType, method = 'POST', query } = {}) {
  const answer = await host.serviceRequest({ method, path, ...(query && { query }), ...(bytes && { bytes }), ...(responseType && { responseType }) })
  const text = () => typeof answer.body === 'string' ? answer.body : new TextDecoder().decode(answer.bytes)
  if (answer.status !== 200) {
    let message
    try { message = JSON.parse(text()).error } catch { /* not JSON */ }
    throw new Error(message ?? 'The voice service did not answer.')
  }
  return responseType === 'bytes' ? answer.bytes : JSON.parse(text())
}

// ---- playback

function unlock() {
  audio ??= new AudioContext()
  if (audio.state !== 'running') audio.resume().catch(() => {})
}

function stopPlaying() {
  if (!playing) return
  playing.onended = null
  playing.stop()
  playing = null
}

function stopEverything() {
  run++
  stopPlaying()
  set('idle')
}

async function say(text, note) {
  const mine = ++run
  stopPlaying()
  show(note ? `${note}\n${text}` : text)
  set('busy', 'Preparing the voice…')
  try {
    const wav = await service('/speak', { bytes: new TextEncoder().encode(text), responseType: 'bytes' })
    if (mine !== run) return
    audio ??= new AudioContext()
    const buffer = await audio.decodeAudioData(wav.slice().buffer)
    if (mine !== run) return
    play(buffer, mine)
  } catch (error) {
    if (mine === run) fail(error)
  }
}

async function play(buffer, mine) {
  await Promise.race([audio.resume().catch(() => {}), sleep(1500)])
  if (mine !== run) return
  if (audio.state !== 'running') {   // the browser wants a tap first
    blockedBuffer = buffer
    return set('blocked')
  }
  playing = audio.createBufferSource()
  playing.buffer = buffer
  playing.connect(audio.destination)
  playing.onended = () => {
    playing = null
    if (mine === run) set('idle')
  }
  playing.start()
  set('speaking')
}
let blockedBuffer = null

// ---- answers of the agent

async function announce() {
  waitingTurn = false
  const mine = ++run
  try {
    const turn = await service('/turn', { method: 'GET', query: { session: session.id } })
    if (mine !== run || !turn?.content) return
    const { language } = await service('/voice', { method: 'GET' })
    if (mine !== run) return
    if (turn.content.type !== 'turn-finished') {
      const notice = speech.describeEvent(turn.content)
      show(notice)
      set('busy', 'Preparing the voice…')
      const text = await ask(speech.noticeSystem(speech.languageName(language)), speech.noticePrompt(notice))
      return void (mine === run && await say(text ?? notice))
    }
    const { reply } = turn.content
    if (!reply.trim()) return
    let spoken = speech.cleanForSpeech(reply)
    let note
    if (speech.needsSummary(reply, language)) {
      set('busy', 'Preparing a summary…')
      const summary = await ask(speech.summarySystem(speech.languageName(language)), speech.summaryPrompt(reply))
      spoken = summary ?? speech.fallbackSpeech(reply)
      if (!summary) note = NO_SUMMARY
      if (mine !== run) return
    }
    last = { reply, spoken }
    await say(spoken, note)
  } catch (error) {
    if (mine === run) fail(error)
  }
}

async function ask(system, prompt) {
  try {
    const { text } = await host.generate({ system, prompt, maxOutputTokens: 1500 })
    return speech.cleanForSpeech(text) || null
  } catch (error) {
    console.error('small model:', error)
    return null
  }
}

function nothingYet() {
  show('There is no answer to repeat yet.')
  set('idle')
}

const repeat = () => last ? say(last.spoken) : nothingYet()

async function details() {
  if (!last) return nothingYet()
  const { reply, spoken } = last
  const mine = ++run
  stopPlaying()
  set('busy', 'Preparing the details…')
  try {
    const { language } = await service('/voice', { method: 'GET' })
    const text = await ask(speech.detailsSystem(speech.languageName(language)), speech.detailsPrompt(reply, spoken))
    if (mine === run) await say(text ?? speech.fallbackSpeech(reply), text ? undefined : NO_SUMMARY)
  } catch (error) {
    if (mine === run) fail(error)
  }
}

// ---- recording

async function startRecording() {
  const mine = ++run
  stopPlaying()
  set('opening')
  try {
    const microphone = await host.openMicrophone()
    if (mine !== run) return microphone.close()
    const source = audio.createMediaStreamSource(microphone.stream)
    const processor = audio.createScriptProcessor(4096, 1, 1)
    const chunks = []
    processor.onaudioprocess = ({ inputBuffer }) => {
      const chunk = inputBuffer.getChannelData(0).slice()
      chunks.push(chunk)
      byId('level').style.transform = `scaleY(${Math.min(1, loudness(chunk) * 6)})`
    }
    source.connect(processor)
    processor.connect(audio.destination)   // it stays silent: the output buffer is never filled
    recording = {
      chunks,
      timer: setTimeout(stopRecording, RECORD_MAX_MS),
      close() {
        clearTimeout(this.timer)
        processor.onaudioprocess = null
        source.disconnect()
        processor.disconnect()
        microphone.close()
      },
    }
    microphone.onEnded(() => { if (recording) void stopRecording() })
    show('')
    set('recording')
  } catch (error) {
    if (mine === run) fail(error)
  }
}

function cancelRecording() {
  recording?.close()
  recording = null
  run++
  set('idle')
  if (waitingTurn) void announce()
}

async function stopRecording() {
  const current = recording
  if (!current) return
  recording = null
  const mine = ++run
  set('busy', RECOGNIZING)
  await sleep(300)   // the last words are still on the way
  current.close()
  try {
    const pcm = toPcm16(current.chunks, audio.sampleRate)
    const { text } = pcm.length < RATE / 2 ? { text: '' } : await service('/transcribe', { bytes: pcm, responseType: 'bytes' }).then((bytes) => JSON.parse(new TextDecoder().decode(bytes)))
    if (mine !== run) return
    if (!text) {
      show('Did not hear anything.')
      set('idle')
      return void (waitingTurn && announce())
    }
    const command = speech.mayBeCommand(text) ? speech.parseCommand(await ask(speech.TRANSLATE_SYSTEM, speech.phrasePrompt(text))) : null
    if (mine !== run) return
    if (command === 'details') return void details()
    if (command === 'repeat') return void repeat()
    // The user has not heard the new answer yet, so the phrase waits for a tap after it
    if (waitingTurn) {
      queued = text
      return void announce()
    }
    await sendPrompt(text)
  } catch (error) {
    if (mine === run) fail(error)
  }
}

async function sendPrompt(text) {
  const mine = ++run
  show(`“${text}”`)
  set('busy', SENDING)
  try {
    const { sent } = await host.prompt({ text, send: true })
    if (mine !== run) return
    if (sent !== 'sent') throw new Error(sent === 'no-model' ? 'No model is selected in the chat.' : 'The prompt was not sent.')
    queued = null
  } catch (error) {
    if (mine !== run) return
    queued = text   // nothing said is lost: it can be sent with one tap
    if (error?.code !== 'SESSION_BUSY') return fail(error)
  }
  set('idle')
}

// ---- events

byId('main').onclick = () => {
  unlock()
  if (!session) return
  if (state === 'recording') return void stopRecording()
  if (state === 'opening' || (state === 'busy' && label === RECOGNIZING) || (state === 'busy' && label === SENDING)) return
  if (state === 'blocked') {
    const mine = ++run
    return void play(blockedBuffer, mine)
  }
  if (state === 'idle' && queued) return session.busy ? undefined : void sendPrompt(queued)
  void startRecording()
}

host.onReady((context) => { document.documentElement.dataset.theme = context.theme.mode })
host.onSession((next) => {
  if (next?.id !== session?.id) {
    last = null
    queued = null
    waitingTurn = false
    show(next?.title ?? '')
  }
  session = next
  render()
})
host.onServiceEvent(({ topic, data }) => {
  if (topic !== 'turn' || !session || data?.sessionId !== session.id) return
  if (state === 'opening' || state === 'recording' || (state === 'busy' && label === RECOGNIZING)) waitingTurn = true
  else void announce()
})
// The service must run before the first answer, otherwise the first event waits for its start
async function watchVoice(waited = false) {
  try {
    const { preparing } = await service('/voice', { method: 'GET' })
    const free = state === 'idle' && !queued && !last
    if (free && preparing) show(preparing.error ? `The voice could not be installed: ${preparing.error}` : `Installing the voice: ${preparing.percent}%`)
    if (free && waited && !preparing) show('The new voice is ready.')
    if (preparing) setTimeout(() => watchVoice(true), 3000)
  } catch (error) {
    if (state === 'idle') fail(error)
  }
}
void watchVoice()
render()
