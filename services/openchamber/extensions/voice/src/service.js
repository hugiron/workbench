// Runs next to OpenChamber. The page cannot reach the speech engine built into OpenChamber, so this service does it.
// /api/dictation is not a part of the extension SDK: check this file when OpenChamber is updated.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { splitForSpeech } from './speech.js'
import { createTera } from './tera.js'
import { createServiceHost, readSessionEventRequest, SESSION_EVENTS_PATH } from '@openchamber/sdk'

const OPENCHAMBER = 'http://127.0.0.1:3000'
const CHUNK = 32_000
// Multilingual models, the best first. The default one may know only English.
const STT_MODELS = ['parakeet-ultra-int8', 'parakeet-tdt-0.6b-v3-int8', 'whisper-large-v3-turbo-int8', 'qwen3-asr-0.6b-int8', 'whisper-tiny-int8']

// Values of the "voice" setting in package.json
const TERA_VOICES = { 'tera-ru-male': 'ru_m5', 'tera-ru-female': 'ru_f1' }

const token = process.env.OPENCHAMBER_SERVICE_TOKEN
const host = createServiceHost({ env: process.env })
const tera = createTera(process.env.OPENCHAMBER_SERVICE_DATA_DIR)
const turns = new Map()   // session id → the last event with its content

class Failure extends Error {}

async function transcribe(pcm) {
  const status = await (await fetch(`${OPENCHAMBER}/api/dictation/status`)).json()
  const installed = new Set(status.models.filter((model) => model.installed).map((model) => model.id))
  const localModel = STT_MODELS.find((id) => installed.has(id))
  if (!localModel) throw new Failure('No speech recognition model is installed. Download one in Settings → Voice.')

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
  const { ttsModels } = await (await fetch(`${OPENCHAMBER}/api/dictation/status`)).json()
  const installed = ttsModels.filter((model) => model.installed)
  const voice = installed.find((model) => model.languages.length === 1) ?? installed[0]
  if (!voice) throw new Failure('No voice is installed. Download one in Settings → Voice.')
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

async function speak(text) {
  const { teraVoice, model, language, preparing } = await findVoice()
  if (teraVoice) {
    const parts = splitForSpeech(text, language)
    if (!parts.length) throw new Failure('There is nothing to say.')
    return tera.speak(parts, teraVoice)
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
      void findVoice().catch(() => {})   // starts the voice while the summary is being made
      turns.delete(event.session.id)
      turns.set(event.session.id, { id: event.id, content })
      if (turns.size > 50) turns.delete(turns.keys().next().value)
      await host.emit('turn', { sessionId: event.session.id }).catch((error) => console.error('emit:', error.message))
      return { ok: true }
    }
    case 'GET /turn':
      return turns.get(url.searchParams.get('session')) ?? null
    case 'GET /voice':
      return findVoice()
    case 'POST /transcribe':
      return { text: await transcribe(await readBody(request)) }
    case 'POST /speak':
      return speak((await readBody(request)).toString())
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
