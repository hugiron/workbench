// Runs next to OpenChamber. The page cannot reach the speech engine built into OpenChamber, so this service does it.
// /api/dictation is not a part of the extension SDK: check this file when OpenChamber is updated.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { createServiceHost, readSessionEventRequest, SESSION_EVENTS_PATH } from '@openchamber/sdk'

const OPENCHAMBER = 'http://127.0.0.1:3000'
const CHUNK = 32_000
const RUSSIAN = 'Это обычное предложение на русском языке, по нему выбирается голос для озвучки ответа.'
// Multilingual models, the best first. The default one may know only English.
const STT_MODELS = ['parakeet-ultra-int8', 'parakeet-tdt-0.6b-v3-int8', 'whisper-large-v3-turbo-int8', 'qwen3-asr-0.6b-int8', 'whisper-tiny-int8']

const token = process.env.OPENCHAMBER_SERVICE_TOKEN
const host = createServiceHost({ env: process.env })
const turns = new Map()   // session id → the last event with its content

class Failure extends Error {}

async function transcribe(pcm) {
  const status = await (await fetch(`${OPENCHAMBER}/api/dictation/status`)).json()
  const installed = new Set(status.models.filter((model) => model.installed).map((model) => model.id))
  const localModel = STT_MODELS.find((id) => installed.has(id))
  if (!localModel) throw new Failure('Нет модели распознавания. Скачай её в Settings → Voice.')

  return new Promise((resolve, reject) => {
    const dictationId = `voice-${randomUUID()}`
    const socket = new WebSocket(`${OPENCHAMBER.replace('http', 'ws')}/api/dictation/ws`)
    const timer = setTimeout(() => finish(reject, new Failure('Распознавание не ответило.')), 60_000)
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
      if (message.type === 'error') finish(reject, new Failure(message.message ?? message.error ?? 'Ошибка распознавания.'))
    }
    socket.onerror = () => finish(reject, new Failure('Распознавание недоступно.'))
  })
}

async function speak(text) {
  // OpenChamber picks an installed voice for the language of the sample. A short text alone is often taken for another language
  const response = await fetch(`${OPENCHAMBER}/api/dictation/tts/speak`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text, model: 'supertonic-3', language: 'auto', languageSample: RUSSIAN }),
  })
  if (response.ok) return Buffer.from(await response.arrayBuffer())
  const { reasonCode, error } = await response.json().catch(() => ({}))
  throw new Failure(reasonCode === 'models_missing' ? 'Нет русского голоса. Скачай его в Settings → Voice.' : error ?? 'Ошибка озвучки.')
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
      turns.delete(event.session.id)
      turns.set(event.session.id, { id: event.id, content })
      if (turns.size > 50) turns.delete(turns.keys().next().value)
      await host.emit('turn', { sessionId: event.session.id }).catch((error) => console.error('emit:', error.message))
      return { ok: true }
    }
    case 'GET /turn':
      return turns.get(url.searchParams.get('session')) ?? null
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
    reply(error instanceof Failure ? 422 : 500, { error: error instanceof Failure ? error.message : 'Сервис голоса не справился.' })
  }
}).listen(Number(process.env.OPENCHAMBER_SERVICE_PORT), '127.0.0.1')
