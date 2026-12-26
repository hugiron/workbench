import { connectHost } from '@openchamber/sdk'
import { RATE, loudness, toPcm16 } from './audio.js'
import { newChatPlace, placeName } from './place.js'
import { speakInParts } from './speaker.js'
import * as speech from './speech.js'
import { createTiming, describeTiming } from './timing.js'
import { SLOW_AFTER_S, STEPS, clock, icon, view } from './view.js'

const RECORD_MAX_MS = 5 * 60_000
const KEEP_VOICE_MS = 4 * 60_000   // OpenChamber stops the service, and the voice with it, after ten minutes without requests
const NO_SUMMARY = 'No summary this time, reading the answer itself.'

const host = connectHost()
const byId = (id) => document.getElementById(id)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let opened = null       // the chat that is open in OpenChamber
let started = null      // the chat started from this page, while none is open in OpenChamber
let directory = null    // the folder chosen in OpenChamber
let chosen = null       // { directory, name } chosen on this page
let choosing = false    // the user is changing the project
let projects = []
let worktrees = []
let state = 'idle'      // idle | opening | recording | busy | speaking | blocked
let step = null         // one of STEPS in the busy state
let since = 0           // when the screen began to show the present state
let shown = ''          // what the screen shows, to leave running animations alone
let audio = null        // one AudioContext, unlocked by the first tap, so that later answers can play by themselves
let recording = null
let playing = null
let queued = null       // { text, key } of a phrase that was not sent
let sending = false     // the answer can come before the page knows the chat it has just started
const early = new Map() // session id → type of an event that came meanwhile
let waitingTurn = false // an answer came while the user was speaking
let last = null         // { reply, spoken } of the last answer
const timing = createTiming()   // from the end of a phrase to the first sound of the answer
let run = 0             // a new action makes older asynchronous work stop

const MESSAGES = {
  HOST_TIMEOUT: 'OpenChamber did not answer in time.',
  NO_MODEL: 'No Small Model is selected in the settings.',
  DENIED: 'No access to the microphone.',
  NOT_FOUND: 'No microphone found.',
  NOT_GRANTED: 'The extension has not been given its permissions.',
  NO_SERVICE: 'The extension has not been given its permissions.',
  UNSUPPORTED: 'This browser or OpenChamber version does not support recording.',
}
const explain = (error) => MESSAGES[error?.code] ?? error?.message ?? 'Something went wrong.'

const chat = () => opened ?? started
const place = () => choosing ? null : newChatPlace({ chosen, directory, projects, worktrees })

// ---- screen

function set(next, nextStep) {
  state = next
  if (nextStep) step = nextStep
  render()
}

function show(text, tone = '') {
  byId('text').textContent = text
  byId('text').dataset.tone = tone
}

const orb = byId('main')
const part = (name) => orb.querySelector(`.${name}`)

function render() {
  const now = view({ state, step, hasSession: Boolean(chat()), place: place()?.name, agentBusy: chat()?.busy, queued: Boolean(queued) })
  document.documentElement.dataset.state = state !== 'idle' ? state : queued ? 'queued' : chat()?.busy ? 'working' : 'idle'
  const next = JSON.stringify(now)
  if (next !== shown) {
    shown = next
    since = Date.now()
    orb.dataset.tone = now.tone
    orb.dataset.motion = now.motion
    part('icon').innerHTML = icon(now.icon)
    part('title').textContent = now.title
    part('hint').textContent = now.hint
    setLevel(0)
  }
  tick()
  renderButtons()
}

/** The clock and the warning are what tells a long step from a stuck one. */
function tick() {
  const seconds = (Date.now() - since) / 1000
  part('clock').textContent = JSON.parse(shown).clock && seconds >= 1 ? clock(seconds) : ''
  if (state === 'busy' && seconds >= SLOW_AFTER_S) part('hint').textContent = 'Longer than usual'
}
setInterval(tick, 1000)

function setLevel(level, bars) {
  orb.style.setProperty('--level', level.toFixed(3))
  orb.querySelectorAll('.bars path').forEach((bar, index) => {
    if (bars) bar.style.setProperty('--bar', bars[index].toFixed(3))
  })
}

let shownButtons = ''
function renderButtons() {
  const buttons = []
  if (state === 'recording') buttons.push(['Cancel', 'close', 'danger', cancelRecording])
  else if (state === 'speaking' || state === 'blocked') buttons.push(['Stop', 'stop', 'danger', stopEverything])
  else if (state === 'idle' && queued) buttons.push(['Delete the phrase', 'trash', 'danger', () => { queued = null; show(''); render() }])
  else if (state === 'idle' && !chat()) {
    const choose = (name, directory) => buttons.push([name, 'folder', 'more', () => { chosen = { directory, name }; choosing = false; render() }])
    if (!place()) {
      for (const project of projects) choose(project.name, project.directory)
      if (directory && !placeName(directory, projects, worktrees)) choose('No project', directory)
    }
    else if (projects.length > 1) buttons.push(['Another project', 'folder', 'more', () => { choosing = true; render() }])
  } else if (state === 'idle' && last) buttons.push(['Repeat', 'repeat', 'sound', repeat], ['More details', 'more', 'more', details])
  const next = buttons.map(([text]) => text).join()
  if (next === shownButtons) return
  shownButtons = next
  byId('more').replaceChildren(...buttons.map(([text, image, kind, action]) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.kind = kind
    button.innerHTML = icon(image)
    button.append(text)
    button.onclick = () => { unlock(); void action() }
    return button
  }))
}

function fail(error) {
  console.error(error)
  show(explain(error), 'error')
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
  timing.cancel()
  stopPlaying()
  set('idle')
}

async function say(text, language, note) {
  const mine = ++run
  stopPlaying()
  show(note ? `${note}\n${text}` : text)
  set('busy', STEPS.voice)
  const parts = speech.splitForSpeech(text, language, { quickStart: true })
  try {
    if (!parts.length) throw new Error('There is nothing to say.')
    await speakInParts(parts, {
      active: () => mine === run,
      synthesize: async (part) => {
        const query = { yo: speech.spellsYo(text) ? '1' : '0' }
        const wav = await service('/speak', { bytes: new TextEncoder().encode(part), responseType: 'bytes', query })
        audio ??= new AudioContext()
        return audio.decodeAudioData(wav.slice().buffer)
      },
      play: (buffer) => play(buffer, mine),
    })
    if (mine === run) set('idle')
  } catch (error) {
    if (mine !== run) return
    stopPlaying()
    fail(error)
  }
}

/** Ends when the sound was heard. After an interruption it may never end, and nobody waits for it then. */
async function play(buffer, mine) {
  await Promise.race([audio.resume().catch(() => {}), sleep(1500)])
  while (mine === run && audio.state !== 'running') {   // the browser wants a tap first
    timing.cancel()   // the wait for the tap is not the time of the answer
    set('blocked')
    await new Promise((resolve) => { unblock = resolve })
    await Promise.race([audio.resume().catch(() => {}), sleep(1500)])
  }
  if (mine !== run) return
  playing = audio.createBufferSource()
  playing.buffer = buffer
  const analyser = audio.createAnalyser()
  analyser.fftSize = 256
  playing.connect(analyser).connect(audio.destination)
  const ended = new Promise((resolve) => {
    playing.onended = () => {
      playing = null
      resolve()
    }
  })
  playing.start()
  set('speaking')
  followSound(playing, analyser)
  reportTiming()
  await ended
}
let unblock = () => {}

function reportTiming() {
  timing.mark('Voice')
  const steps = timing.finish()
  if (!steps) return
  byId('timing').textContent = describeTiming(steps)
  service('/timing', { bytes: new TextEncoder().encode(JSON.stringify(steps)) }).catch((error) => console.error('timing:', error))
}

/** The rings and the bars move with the voice that is heard, so they stop when it stops. */
function followSound(source, analyser) {
  const spectrum = new Uint8Array(analyser.frequencyBinCount)
  const draw = () => {
    if (playing !== source || state !== 'speaking') return
    analyser.getByteFrequencyData(spectrum)
    const band = (from, to) => spectrum.slice(from, to).reduce((sum, value) => sum + value, 0) / (to - from) / 255
    const low = band(1, 4), middle = band(4, 9), high = band(9, 20)
    setLevel(Math.min(1, middle * 1.3), [high, middle, low, middle, high])
    setTimeout(draw, 80)
  }
  draw()
}

// ---- answers of the agent

async function announce() {
  waitingTurn = false
  const mine = ++run
  try {
    const turn = await service('/turn', { method: 'GET', query: { session: chat().id } })
    if (mine !== run || !turn?.content) return
    const { language } = await service('/voice', { method: 'GET' })
    if (mine !== run) return
    if (turn.content.type !== 'turn-finished') {
      const notice = speech.describeEvent(turn.content)
      show(notice)
      set('busy', STEPS.voice)
      const text = await ask(speech.noticeSystem(speech.languageName(language)), speech.noticePrompt(notice))
      timing.mark('Translation')
      return void (mine === run && await say(text ?? notice, language))
    }
    const { reply } = turn.content
    if (!reply.trim()) return
    let spoken = turn.voiced ? speech.spokenPart(reply, language) : null
    let note
    if (!spoken && !speech.needsSummary(reply, language)) spoken = speech.cleanForSpeech(reply)
    if (!spoken) {
      set('busy', STEPS.summarize)
      const summary = await ask(speech.summarySystem(speech.languageName(language)), speech.summaryPrompt(reply))
      if (mine !== run) return
      timing.mark('Summary')
      spoken = summary ?? speech.fallbackSpeech(reply)
      if (!summary) note = NO_SUMMARY
    }
    last = { reply, spoken, language }
    await say(spoken, language, note)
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

function repeat() {
  timing.cancel()
  return last ? say(last.spoken, last.language) : nothingYet()
}

async function details() {
  timing.cancel()
  if (!last) return nothingYet()
  const { reply, spoken, language } = last
  const mine = ++run
  stopPlaying()
  set('busy', STEPS.details)
  try {
    const text = await ask(speech.detailsSystem(speech.languageName(language)), speech.detailsPrompt(reply, spoken))
    if (mine === run) await say(text ?? speech.fallbackSpeech(reply), language, text ? undefined : NO_SUMMARY)
  } catch (error) {
    if (mine === run) fail(error)
  }
}

// ---- recording

async function startRecording() {
  if (state !== 'idle') timing.cancel()   // the answer that is interrupted will not be heard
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
      setLevel(Math.min(1, loudness(chunk) * 8))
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
  timing.start()
  set('busy', STEPS.recognize)
  await sleep(300)   // the last words are still on the way
  current.close()
  try {
    const pcm = toPcm16(current.chunks, audio.sampleRate)
    const { text } = pcm.length < RATE / 2 ? { text: '' } : await service('/transcribe', { bytes: pcm, responseType: 'bytes' }).then((bytes) => JSON.parse(new TextDecoder().decode(bytes)))
    if (mine !== run) return
    timing.mark('Recognition')
    if (!text) {
      timing.cancel()
      show('Did not hear anything.')
      set('idle')
      return void (waitingTurn && announce())
    }
    const command = speech.mayBeCommand(text) ? speech.parseCommand(await ask(speech.TRANSLATE_SYSTEM, speech.phrasePrompt(text))) : null
    if (mine !== run) return
    if (speech.mayBeCommand(text)) timing.mark('Command check')
    if (command || waitingTurn) timing.cancel()   // not an answer of the agent to this phrase
    if (command === 'details') return void details()
    if (command === 'repeat') return void repeat()
    // The user has not heard the new answer yet, so the phrase waits for a tap after it
    if (waitingTurn) {
      queued = { text, key: crypto.randomUUID() }
      return void announce()
    }
    await sendPrompt({ text, key: crypto.randomUUID() })
  } catch (error) {
    if (mine === run) fail(error)
  }
}

async function sendPrompt(phrase) {
  const mine = ++run
  const target = chat()
  show(`“${phrase.text}”`)
  set('busy', STEPS.send)
  sending = true
  try {
    const query = { key: phrase.key, ...(target ? { session: target.id } : { directory: place().directory }) }
    const { sessionId } = await service('/prompt', { bytes: new TextEncoder().encode(phrase.text), responseType: 'bytes', query })
      .then((bytes) => JSON.parse(new TextDecoder().decode(bytes)))
    if (mine !== run) return
    if (!target) started = { id: sessionId }
    if (started?.id === sessionId) started.busy = true
    queued = null
    timing.mark('Sending')
  } catch (error) {
    if (mine !== run) return
    timing.cancel()
    queued = phrase   // nothing said is lost: it can be sent with one tap
    return fail(error)
  } finally {
    sending = false
  }
  set('idle')
  const id = chat()?.id
  if (early.has(id)) onTurn(id, early.get(id))
  early.clear()
}

// ---- events

byId('main').onclick = () => {
  unlock()
  if (!chat() && !place()) return
  if (state === 'recording') return void stopRecording()
  if (state === 'opening' || (state === 'busy' && step.final)) return
  if (state === 'blocked') return unblock()
  if (state === 'idle' && queued) return void sendPrompt(queued)
  void startRecording()
}

host.onReady((context) => { document.documentElement.dataset.theme = context.theme.mode })
host.onDirectory((next) => {
  if (next === directory) return
  directory = next
  chosen = null
  render()
})
host.onProjects(async (snapshot) => {
  projects = snapshot.projects
  render()
  const lists = await Promise.all(projects.map(({ id, name }) => host.listWorktrees(id)
    .then((list) => list.worktrees.map((worktree) => ({ ...worktree, project: name })))
    .catch((error) => { console.error('worktrees:', error); return [] })))
  if (projects !== snapshot.projects) return
  worktrees = lists.flat()
  render()
}).catch((error) => {
  console.error('projects:', error)
  if (!chat() && !place()) show(explain(error), 'error')
})
host.onSession((next) => {
  const before = chat()?.id
  if (next) started = null
  opened = next
  if (chat()?.id !== before) {
    last = null
    queued = null
    waitingTurn = false
    timing.cancel()
    show(next?.title ?? '')
  }
  render()
})
host.onServiceEvent(({ topic, data }) => {
  if (topic !== 'turn' || !data) return
  if (data.sessionId === chat()?.id) onTurn(data.sessionId, data.type)
  else if (sending) early.set(data.sessionId, data.type)
})

function onTurn(id, type) {
  if (started?.id === id && (type === 'turn-finished' || type === 'turn-failed')) started.busy = false
  if (state === 'opening' || state === 'recording' || (state === 'busy' && step === STEPS.recognize)) waitingTurn = true
  else {
    timing.mark('Agent')
    void announce()
  }
}

/** Shows what is still missing until everything is there. Also starts the service: otherwise the first answer would wait for it. */
async function watchSetup(waited = false) {
  const lines = []
  let failed = false
  for (const [name, path] of [['Speech recognition', '/recognition'], ['Voice', '/voice']]) {
    try {
      const { preparing } = await service(path, { method: 'GET' })
      if (!preparing) continue
      failed ||= Boolean(preparing.error)
      lines.push(preparing.error ? `${name} is not installed: ${preparing.error}` : `Downloading ${name.toLowerCase()}: ${preparing.percent}%`)
    } catch (error) {
      failed = true
      lines.push(explain(error))
    }
  }
  if (state === 'idle' && !queued && !last) {
    if (lines.length) show([...new Set(lines)].join('\n'), failed ? 'error' : '')
    else if (waited) show('Everything is installed.')
  }
  if (lines.length) setTimeout(() => watchSetup(true), 3000)
}
void watchSetup()
setInterval(() => { service('/voice', { method: 'GET' }).catch((error) => console.error('voice:', error)) }, KEEP_VOICE_MS)
render()
