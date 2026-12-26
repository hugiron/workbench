// Runs next to OpenChamber. The page cannot reach the speech engine built into OpenChamber, so this service does it.
// /api/dictation is not a part of the extension SDK: check this file when OpenChamber is updated.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readAnswers } from './answers.js'
import { createOnce } from './once.js'
import { languageName, splitForSpeech, withVoiceNote } from './speech.js'
import { createTera } from './tera.js'
import { ServiceHostError, createServiceHost, readSessionEventRequest, SESSION_EVENTS_PATH } from '@openchamber/sdk'

const OPENCHAMBER = 'http://127.0.0.1:3000'   // OpenChamber does not tell its services another port
const CHUNK = 32_000
// Multilingual models, the best first. The default one may know only English.
const STT_MODELS = ['parakeet-ultra-int8', 'parakeet-tdt-0.6b-v3-int8', 'whisper-large-v3-turbo-int8', 'qwen3-asr-0.6b-int8', 'whisper-tiny-int8']

// Values of the "voice" setting in package.json
const TERA_VOICES = { 'tera-ru-male': 'ru_m5', 'tera-ru-female': 'ru_f1' }

const token = process.env.OPENCHAMBER_SERVICE_TOKEN
const host = createServiceHost({ env: process.env })
const tera = createTera(process.env.OPENCHAMBER_SERVICE_DATA_DIR)
const once = createOnce()
let pageSeen = 0          // when the page last asked for the voice
const events = new Map()   // session id → its last event: { id, at, content }

const PAGE_GONE_MS = 10 * 60_000   // the open page asks more often than this
const TIMINGS_MAX = 200

class Failure extends Error {}

let downloadStarted = 0
const speechModels = async () => (await fetch(`${OPENCHAMBER}/api/dictation/status`)).json()

/**
 * The best installed recognition model. If there is none, OpenChamber starts to download the best one, the same as after
 * pressing Download in Settings → Voice.
 */
async function findRecognition() {
  const { models } = await speechModels()
  const model = STT_MODELS.find((id) => models.some((entry) => entry.id === id && entry.installed))
  if (model) return { model }
  const wanted = models.find(({ id }) => id === STT_MODELS[0])
  if (!wanted) return { preparing: { percent: 0, error: 'Download a multilingual model in Settings → Voice.' } }
  if (!wanted.downloading && Date.now() - downloadStarted > 60_000) {   // after a failure, not more often than once a minute
    downloadStarted = Date.now()
    const response = await fetch(`${OPENCHAMBER}/api/dictation/models/${wanted.id}/download`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    if (!response.ok) return { preparing: { percent: 0, error: `HTTP ${response.status}` } }
  }
  return { preparing: { percent: Math.round(wanted.downloadProgress ?? 0), ...(wanted.downloadError && { error: wanted.downloadError }) } }
}

async function transcribe(pcm) {
  const { model: localModel, preparing } = await findRecognition()
  if (!localModel) throw new Failure(preparing.error ? `No speech recognition: ${preparing.error}` : `Speech recognition is being downloaded: ${preparing.percent}%`)

  return new Promise((resolve, reject) => {
    const dictationId = `voice-${randomUUID()}`
    const socket = new WebSocket(`${OPENCHAMBER.replace('http', 'ws')}/api/dictation/ws`)
    const timer = setTimeout(() => finish(reject, new Failure('Speech recognition did not answer.')), 60_000)
    const finish = (done, value) => {
      clearTimeout(timer)
      socket.close()
      done(value)
    }
    const send = (message) => socket.send(JSON.stringify({ dictationId, ...message }))
    const sendAudio = () => {
      let seq = 0
      for (let offset = 0; offset < pcm.length; offset += CHUNK) {
        send({ type: 'chunk', seq: seq++, audio: pcm.subarray(offset, offset + CHUNK).toString('base64') })
      }
      send({ type: 'finish', finalSeq: seq - 1 })
    }
    let started = false
    socket.onopen = () => send({ type: 'start', format: 'audio/pcm;rate=16000;bits=16', options: { provider: 'local', localModel } })
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data)
      if (message.type === 'ack' && !started) {   // audio sent before the first ack is refused
        started = true
        sendAudio()
      }
      if (message.type === 'final') finish(resolve, message.text.trim())
      if (message.type === 'error') finish(reject, new Failure(message.message ?? message.error ?? 'Speech recognition failed.'))
    }
    socket.onerror = () => finish(reject, new Failure('Speech recognition is not available.'))
  })
}

/** The first installed voice made for one language, so that installing a voice also chooses the spoken language. */
async function findOpenChamberVoice() {
  const { ttsModels } = await speechModels()
  const installed = ttsModels.filter((model) => model.installed)
  const voice = installed.find((model) => model.languages.length === 1) ?? installed[0]
  if (!voice) throw new Failure('No voice is chosen. Choose one in Settings → Extensions → Voice.')
  return { model: voice.id, language: voice.languages[0] }
}

/** The voice from the settings. While it is being installed, a voice of OpenChamber for the same language speaks instead. */
async function findVoice() {
  const { voice } = await host.readSettings()
  if (!Object.hasOwn(TERA_VOICES, voice ?? '')) return findOpenChamberVoice()
  const preparing = await tera.prepare()
  if (!preparing) {
    void tera.warm()
    return { teraVoice: TERA_VOICES[voice], language: 'ru' }
  }
  const substitute = await findOpenChamberVoice().catch(() => null)
  return { language: 'ru', preparing, ...(substitute?.language === 'ru' && { model: substitute.model }) }
}

/** `text` can be a part of an answer, `spellsYo` is about the whole answer. */
async function speak(text, spellsYo) {
  const { teraVoice, model, language, preparing } = await findVoice()
  if (teraVoice) {
    const parts = splitForSpeech(text, language)
    if (!parts.length) throw new Failure('There is nothing to say.')
    return tera.speak(parts, teraVoice, !spellsYo)
  }
  if (!model) throw new Failure(preparing.error ? `The voice could not be installed: ${preparing.error}` : `The voice is being installed: ${preparing.percent}%`)
  const response = await fetch(`${OPENCHAMBER}/api/dictation/tts/speak`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text, model }),
  })
  if (response.ok) return Buffer.from(await response.arrayBuffer())
  const { error } = await response.json().catch(() => ({}))
  throw new Failure(error ?? 'Speech synthesis failed.')
}

/** Starts a chat with the phrase, or sends the phrase to a chat, also to one where the agent is working. */
async function deliver(query, prompt) {
  const session = query.get('session')
  const send = async () => {
    const language = await findVoice().then((voice) => voice.language, () => null)   // a phrase is sent even without a voice
    const text = language ? withVoiceNote(prompt, languageName(language)) : prompt
    if (session) await host.sessions.send(session, text)
    const sessionId = session ?? (await host.sessions.start({ prompt: text, ...(query.get('project') ? { projectId: query.get('project') } : { directory: query.get('directory') }) })).sessionId
    return { sessionId }
  }
  try {
    return await once(query.get('key'), send)
  } catch (error) {
    if (error instanceof ServiceHostError) throw new Failure(error.message)
    throw error
  }
}

/** A page of the history, the newest messages first. A page with large messages can be refused, then a smaller one is read. */
async function readMessages(session, cursor, limits = [40, 10, 2]) {
  const [limit, ...smaller] = limits
  const query = new URLSearchParams({ limit, ...(cursor && { cursor }) })
  const response = await fetch(`${process.env.OPENCHAMBER_OPENCODE_URL}/api/session/${encodeURIComponent(session)}/message?${query}`, {
    headers: { authorization: `Bearer ${token}` },
  })
  if (response.ok) return response.json()
  if (response.status === 404) return { data: [] }
  if (response.status === 502 && smaller.length) return readMessages(session, cursor, smaller)
  throw new Failure(`The answers of the chat could not be read: HTTP ${response.status}`)
}

/** What the user has to hear from a chat since the given time: the answers, then a question or a failure if the agent stopped at it. */
async function findAnswers(session, since) {
  const { id, at, content } = events.get(session) ?? {}
  const items = await readAnswers((cursor) => readMessages(session, cursor), since)
  if (content && content.type !== 'turn-finished' && at > since) items.push({ id, at, asks: [], notice: content })
  return { title: content?.sessionTitle, items }
}

/** Keeps the durations of the last answers, to see what is slow in a car or on a phone, where the page has no console. */
let timings = Promise.resolve()
function saveTiming(body) {
  const steps = JSON.parse(body).map(({ name, ms }) => ({ name: String(name).slice(0, 40), ms: Number(ms) }))
  const file = join(process.env.OPENCHAMBER_SERVICE_DATA_DIR, 'timings.jsonl')
  const save = async () => {
    const lines = (await readFile(file, 'utf8').catch(() => '')).split('\n').filter(Boolean)
    lines.push(JSON.stringify({ at: new Date().toISOString(), steps }))
    await writeFile(file, `${lines.slice(-TIMINGS_MAX).join('\n')}\n`)
  }
  timings = timings.then(save, save)
  return timings.then(() => ({ ok: true }))
}

async function readBody(request) {
  const parts = []
  for await (const part of request) parts.push(part)
  return Buffer.concat(parts)
}

async function handle(request) {
  const url = new URL(request.url, 'http://service')
  switch (`${request.method} ${url.pathname}`) {
    case 'GET /health':
      return { ok: true }
    case `POST ${SESSION_EVENTS_PATH}`: {
      const received = readSessionEventRequest((await readBody(request)).toString())
      if (!received) throw new Failure('Not a session event')
      const { event, content } = received
      if (event.session.parentId) return { ok: true }   // a subagent
      // Starts the voice while the summary is being made. It takes memory, so not when nobody listens.
      if (Date.now() - pageSeen < PAGE_GONE_MS) void findVoice().catch(() => {})
      events.delete(event.session.id)
      events.set(event.session.id, { id: event.id, at: event.at, content })
      if (events.size > 50) events.delete(events.keys().next().value)
      await host.emit('turn', { sessionId: event.session.id, type: event.type }).catch((error) => console.error('emit:', error.message))
      return { ok: true }
    }
    case 'GET /clock':
      return { now: Date.now() }
    case 'GET /answers':
      return findAnswers(url.searchParams.get('session'), Number(url.searchParams.get('since')))
    case 'GET /status':
      return host.sessions.status(url.searchParams.get('session')).catch((error) => {
        if (error instanceof ServiceHostError && error.status === 404) return { status: 'gone' }
        throw error
      })
    case 'GET /voice':
      pageSeen = Date.now()
      return findVoice()
    case 'GET /recognition':
      return findRecognition()
    case 'POST /transcribe':
      return { text: await transcribe(await readBody(request)) }
    case 'POST /prompt':
      return deliver(url.searchParams, (await readBody(request)).toString())
    case 'POST /speak':
      return speak((await readBody(request)).toString(), url.searchParams.get('yo') === '1')
    case 'POST /timing':
      return saveTiming((await readBody(request)).toString())
    default:
      return undefined
  }
}

createServer(async (request, response) => {
  const reply = (status, value) => {
    const audio = Buffer.isBuffer(value)
    response.writeHead(status, { 'content-type': audio ? 'audio/wav' : 'application/json' })
    response.end(audio ? value : JSON.stringify(value))
  }
  if (request.headers.authorization !== `Bearer ${token}`) return reply(401, { error: 'Unauthorized' })
  try {
    const result = await handle(request)
    reply(result === undefined ? 404 : 200, result === undefined ? { error: 'Not found' } : result)
  } catch (error) {
    if (!(error instanceof Failure)) console.error(error)
    reply(error instanceof Failure ? 422 : 500, { error: error instanceof Failure ? error.message : 'The voice service failed.' })
  }
}).listen(Number(process.env.OPENCHAMBER_SERVICE_PORT), '127.0.0.1')

process.on('SIGTERM', () => {
  tera.stop()
  process.exit()
})
