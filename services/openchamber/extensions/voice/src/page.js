import { connectHost } from '@openchamber/sdk'
import { RATE, loudness, toPcm16 } from './audio.js'
import * as speech from './speech.js'

const RECORD_MAX_MS = 5 * 60_000
const SOUND_TEST_MS = 2 * 60_000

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
  SESSION_BUSY: 'Агент ещё работает.',
  NO_SESSION: 'Сначала открой чат, потом вернись на эту страницу.',
  NO_MODEL: 'В настройках не выбрана Small Model.',
  DENIED: 'Нет доступа к микрофону.',
  NOT_FOUND: 'Микрофон не найден.',
  NOT_GRANTED: 'Расширению не выданы разрешения.',
  NO_SERVICE: 'Расширению не выданы разрешения.',
  UNSUPPORTED: 'Этот браузер или версия OpenChamber не поддерживает запись.',
}
const explain = (error) => MESSAGES[error?.code] ?? error?.message ?? 'Что-то пошло не так.'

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
    idle: !session ? 'Открой чат'
      : waiting ? (session.busy ? 'Агент работает, фраза ждёт' : 'Отправить сказанное')
      : working ? 'Агент работает' : 'Нажми и говори',
    opening: 'Включаю микрофон…',
    recording: 'Слушаю. Нажми, чтобы отправить',
    busy: label,
    speaking: 'Говорю. Нажми, чтобы ответить',
    blocked: 'Нажми, чтобы послушать',
  }[state]
  byId('level').style.transform = 'scaleY(0)'

  const buttons = []
  if (state === 'recording') buttons.push(['Отмена', cancelRecording])
  else if (state === 'speaking' || state === 'blocked') buttons.push(['Хватит', stopEverything])
  else if (waiting) buttons.push(['Удалить фразу', () => { queued = null; show(''); render() }])
  else if (state === 'idle' && last) buttons.push(['Повторить', repeat], ['Подробнее', details])
  else if (state === 'idle') buttons.push(['Проверить звук через 2 минуты', soundTest])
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
    throw new Error(message ?? 'Сервис голоса не ответил.')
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

async function say(text) {
  const mine = ++run
  stopPlaying()
  show(text)
  set('busy', 'Готовлю голос…')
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
    if (turn.content.type !== 'turn-finished') return say(speech.describeEvent(turn.content))
    const { reply } = turn.content
    if (!reply.trim()) return
    let spoken = speech.cleanForSpeech(reply)
    if (speech.needsSummary(reply)) {
      set('busy', 'Готовлю выжимку…')
      spoken = await summarize(speech.SUMMARY_SYSTEM, speech.summaryPrompt(reply)) ?? speech.fallbackSpeech(reply)
      if (mine !== run) return
    }
    last = { reply, spoken }
    await say(spoken)
  } catch (error) {
    if (mine === run) fail(error)
  }
}

async function summarize(system, prompt) {
  try {
    const { text } = await host.generate({ system, prompt, maxOutputTokens: 1500 })
    return speech.cleanForSpeech(text) || null
  } catch (error) {
    console.error('summary:', error)
    return null
  }
}

const repeat = () => last ? say(last.spoken) : say('Пока нечего повторять.')

async function details() {
  if (!last) return say('Пока нечего рассказывать.')
  const { reply, spoken } = last
  const mine = ++run
  stopPlaying()
  set('busy', 'Готовлю подробности…')
  const text = await summarize(speech.DETAILS_SYSTEM, speech.detailsPrompt(reply, spoken))
  if (mine === run) await say(text ?? speech.fallbackSpeech(reply))
}

async function soundTest() {
  const mine = ++run
  set('busy', 'Жди 2 минуты, ничего не нажимай')
  await sleep(SOUND_TEST_MS)
  if (mine === run) await say('Проверка звука. Если ты это слышишь, ответы будут звучать сами.')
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
  set('busy', 'Распознаю…')
  await sleep(300)   // the last words are still on the way
  current.close()
  try {
    const pcm = toPcm16(current.chunks, audio.sampleRate)
    const { text } = pcm.length < RATE / 2 ? { text: '' } : await service('/transcribe', { bytes: pcm, responseType: 'bytes' }).then((bytes) => JSON.parse(new TextDecoder().decode(bytes)))
    if (mine !== run) return
    if (!text) {
      show('Ничего не расслышал.')
      set('idle')
      return void (waitingTurn && announce())
    }
    const command = speech.voiceCommand(text)
    if (command === 'details') return void details()
    if (command === 'repeat') return void repeat()
    if (command === 'cancel') return set('idle')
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
  show(`«${text}»`)
  set('busy', 'Отправляю…')
  try {
    const { sent } = await host.prompt({ text, send: true })
    if (mine !== run) return
    if (sent !== 'sent') throw new Error(sent === 'no-model' ? 'В чате не выбрана модель.' : 'Промпт не отправился.')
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
  if (state === 'opening' || (state === 'busy' && label.startsWith('Распознаю')) || (state === 'busy' && label.startsWith('Отправляю'))) return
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
  if (state === 'opening' || state === 'recording' || (state === 'busy' && label.startsWith('Распознаю'))) waitingTurn = true
  else void announce()
})
// The service must run before the first answer, otherwise the first event waits for its start
service('/turn', { method: 'GET', query: { session: '' } }).catch(fail)
render()
