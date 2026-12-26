import { connectHost } from '@openchamber/sdk'
import { RATE, loudness, toPcm16 } from './audio.js'
import { isRunning, titleOf } from './chats.js'
import { NO_PROJECT, asSnapshot, remember } from './loose.js'
import { newChatPlace, ownerOf } from './place.js'
import { around, mergeAnswers, nextNew } from './queue.js'
import { createRail } from './rail.js'
import { speakInParts } from './speaker.js'
import * as speech from './speech.js'
import { createTiming } from './timing.js'
import { SLOW_AFTER_S, STEPS, clock, icon, view } from './view.js'

const RECORD_MAX_MS = 5 * 60_000
const KEEP_VOICE_MS = 4 * 60_000   // OpenChamber stops the service, and the voice with it, after ten minutes without requests
const LOOSE_REFRESH_MS = 10_000
const PAUSE_MS = 500          // between two answers
const POLL_MS = 2000
const DOUBLE_TAP_MS = 250
const WATCHED_MAX = 30   // projects; OpenChamber allows 32 subscriptions
const NO_SUMMARY = 'No summary this time, reading the answer itself.'

const host = connectHost()
const byId = (id) => document.getElementById(id)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let opened = null       // the chat that is open in OpenChamber
let picked = null       // chosen on this page instead: { projectId, name, chat: { id, title, busy } }, for a new chat { projectId, name, directory }
let directory = null    // the folder chosen in OpenChamber
let projects = []
let worktrees = []
const snapshots = new Map()   // project id → its chats, kept up to date by OpenChamber
let loose = []                // chats without a project, see loose.js
let unheard = new Map()       // chat id → number of answers not heard to the end
const queues = new Map()      // chat id → those answers: { id, asks, reply, voiced } or { id, asks, notice }, see queue.js
const unread = new Set()      // chats whose answers could not be read
const heard = new Set()       // ids of the answers heard to the end: they are gone from this page
const spokenTo = new Set()    // chats that got a phrase from this page
const several = new Set()     // chats that got a phrase while the agent worked: nobody tells when the first answer is ready
let current = null            // the answer on the screen: it plays or was interrupted
let state = 'idle'      // idle | opening | recording | busy | speaking | blocked
let step = null         // one of STEPS in the busy state
let since = 0           // when the screen began to show the present state
let shown = ''          // what the screen shows, to leave running animations alone
let audio = null        // one AudioContext, unlocked by the first tap, so that later answers can play by themselves
let recording = null
let playing = null
let queued = []         // [{ text, key }], phrases that could not be sent
let onTheWay = 0        // phrases being recognized or sent
let outbox = Promise.resolve()      // they are sent one by one, in the order they were said
let microphoneFree = Promise.resolve()
const ended = new Set() // chats whose turn ended meanwhile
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

const record = (id) => [...snapshots.values()].flatMap(({ sessions }) => sessions).find((entry) => entry.id === id)

/** The chat in use: { id, title, busy }, or null if the next phrase starts a new one. */
function chat() {
  if (!picked) return opened
  if (!picked.chat) return null
  const { id, title, busy } = picked.chat
  const known = record(id)
  return { id, title: titleOf(known) ?? title, busy: busy ?? isRunning(known) }
}

/** Where a new chat would start. */
const place = () => picked && !picked.chat ? picked : newChatPlace({ directory, projects, worktrees })

/** { projectId, name } of the project in use, or null if none is chosen. */
function project() {
  if (picked) return picked
  if (!opened) return place()
  const owner = projects.find(({ id }) => id === record(opened.id)?.projectId)
  if (owner) return { projectId: owner.id, name: owner.name }
  return (directory && ownerOf(directory, projects, worktrees)) || { projectId: NO_PROJECT.id, name: NO_PROJECT.name }
}

/** Moments when the phrase is on its way to a chat, so the chat must not change. */
const isLocked = () => state === 'opening' || state === 'recording' || onTheWay > 0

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

function render() {
  const now = view({ state, step, hasSession: Boolean(chat()), place: place()?.name, agentBusy: chat()?.busy, queued: queued.length > 0 })
  document.documentElement.dataset.state = state !== 'idle' ? state : queued.length ? 'queued' : chat()?.busy ? 'working' : 'idle'
  const next = JSON.stringify(now)
  if (next !== shown) {
    shown = next
    since = Date.now()
    orb.dataset.tone = now.tone
    orb.dataset.motion = now.motion
    byId('icon').innerHTML = icon(now.icon)
    byId('title').textContent = now.title
    byId('hint').textContent = now.hint
    orb.setAttribute('aria-label', [now.title, now.hint].filter(Boolean).join('. '))
    setLevel(0)
  }
  tick()
  unheard = new Map([...[...unread].map((id) => [id, 1]), ...[...queues].filter(([, { length }]) => length).map(([id, { length }]) => [id, length])])
  renderAnswers()
  renderButtons()
  const dialog = chat()?.title ?? 'New chat'
  byId('project').textContent = byId('place').textContent = project()?.name ?? ''
  byId('dialog').textContent = byId('current').textContent = dialog
  byId('open').hidden = !chat()
  byId('open').disabled = byId('context').disabled = byId('rail').inert = isLocked()
  const answers = [...unheard.keys()].filter((id) => id !== chat()?.id && record(id)?.inWork).length
  byId('answers').textContent = answers ? `${answers} new` : ''
  rail.follow(project()?.projectId ?? null)
  rail.update()
}

/** The arrows, the place in the queue and the phrases that are answered. */
function renderAnswers() {
  const list = queue()
  const { at, previous, next } = around(list, current)
  byId('stage').dataset.arrows = String(!isLocked() && Boolean(previous || next))
  byId('previous').disabled = !previous
  byId('next').disabled = !next
  byId('count').textContent = current && list.length > 1 && !isLocked() ? `${at + 1} of ${list.length}` : ''
  byId('asks').textContent = current && !isLocked() ? current.asks.map((text) => `“${text}”`).join(' ') : ''
}

/** The clock and the warning are what tells a long step from a stuck one. */
function tick() {
  const seconds = (Date.now() - since) / 1000
  byId('clock').textContent = JSON.parse(shown).clock && seconds >= 1 ? clock(seconds) : ''
  if (state === 'busy' && seconds >= SLOW_AFTER_S) byId('hint').textContent = 'Longer than usual'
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
  const more = current?.reply && !telling ? [['More', 'more', '', () => playAnswer(current, details)]] : []
  if (state === 'recording') buttons.push(['Cancel', 'close', 'danger', cancelRecording])
  else if (state === 'speaking' || state === 'blocked') buttons.push(['Stop', 'stop', 'danger', stopEverything], ...more)
  else if (state === 'idle' && queued.length) buttons.push(['Delete the phrase', 'trash', 'danger', () => { queued = []; showIdle() }])
  else if (state === 'idle' && current) buttons.push(['Play', 'play', '', () => playAnswer(current)], ...more)
  const next = buttons.map(([text]) => text).join()
  if (next === shownButtons) return
  shownButtons = next
  byId('dock').replaceChildren(...buttons.map(([text, image, kind, action]) => {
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

// ---- choice of the chat

const rail = createRail(byId('rail'), {
  read: () => ({
    projects: [...projects, NO_PROJECT],
    snapshots,
    unheard,
    current: chat()?.id ?? null,
    newIn: chat() ? null : project()?.projectId ?? null,
  }),
  onChat: ({ id, title, project }) => { if (id !== chat()?.id) use({ projectId: project.id, name: project.name, chat: { id, title } }) },
  onNew: ({ id, directory, name }) => use({ projectId: id, name, directory }),
  onProject: (id) => { if (id === NO_PROJECT.id) void refreshLoose() },
})
setInterval(() => { if (rail.shownId === NO_PROJECT.id) void refreshLoose() }, LOOSE_REFRESH_MS)
byId('rail').addEventListener('click', unlock)
byId('context').onclick = () => { unlock(); rail.open() }
for (const element of document.querySelectorAll('.chevron')) element.innerHTML = icon('chevron')
for (const [id, image, side] of [['previous', 'left', 'previous'], ['next', 'right', 'next']]) {
  byId(id).innerHTML = icon(image)
  byId(id).onclick = () => {
    unlock()
    timing.cancel()
    const answer = around(queue(), current)[side]
    if (answer) void playAnswer(answer)
  }
}
byId('open').innerHTML = `${icon('open')}Open chat`
byId('open').onclick = () => { host.openSession(chat().id).catch(fail) }

function setLoose(next) {
  loose = next
  snapshots.set(NO_PROJECT.id, asSnapshot(loose))
  render()
}

function rememberLoose(entry) {
  setLoose(remember(loose, entry, Date.now()))
  host.storage.set('loose', loose.map(({ id, title, usedAt }) => ({ id, title, usedAt }))).catch((error) => console.error('storage:', error))
}

/** Nobody tells the page about these chats, so it asks. A deleted chat leaves the list. */
async function refreshLoose() {
  const states = new Map(await Promise.all(loose.map(async ({ id }) =>
    [id, await service('/status', { method: 'GET', query: { session: id } }).then(({ status }) => status, () => undefined)])))
  setLoose(loose.map((entry) => states.has(entry.id) ? { ...entry, status: states.get(entry.id) } : entry).filter(({ status }) => status !== 'gone'))
}

function use(next) {
  if (!picked && opened && project().projectId === NO_PROJECT.id) rememberLoose(opened)   // to be able to come back
  run++
  stopPlaying()
  picked = next
  current = null
  timing.cancel()
  queued = queued.map((phrase) => ({ ...phrase, key: crypto.randomUUID() }))   // they were kept, now they go to another chat
  showIdle()
  void enter()
}

/** An answer that waits in a chat plays as soon as the user comes to it, the oldest first. */
async function enter() {
  const id = chat()?.id
  if (unread.has(id)) await readChat(id).catch((error) => console.error('answers:', error))
  const [first] = queue()
  if (first && id === chat()?.id && state === 'idle') void playAnswer(first)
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
  showIdle()
}

/** Ends when the whole text was heard. */
async function say({ text, note }, language, mine) {
  show(note ? `${note}\n${text}` : text)
  set('busy', STEPS.voice)
  const parts = speech.splitForSpeech(text, language, { quickStart: true })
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

const queue = () => queues.get(chat()?.id) ?? []

/** Answers from before the page was opened are not read aloud. By the clock of the server: the device can have another time. */
const openedAt = service('/clock', { method: 'GET' }).then(({ now }) => now, () => Date.now())

async function readChat(id) {
  const { title, items } = await service('/answers', { method: 'GET', query: { session: id, since: String(await openedAt) } })
  unread.delete(id)
  queues.set(id, mergeAnswers(queues.get(id) ?? [], items, { heard, current }))
  if (title && picked?.chat?.id === id) picked.chat.title = title
  if (title && loose.some((entry) => entry.id === id)) rememberLoose({ id, title })
  render()
}

async function onTurn(id) {
  try {
    await readChat(id)
  } catch (error) {
    unread.add(id)
    if (id === chat()?.id && state === 'idle') fail(error)
    else render()
    return
  }
  if (id === chat()?.id) playNew()
}

/** Plays an answer that has not sounded yet, unless the user is busy with something else. */
function playNew(from = around(queue(), current).at) {
  const answer = nextNew(queue(), from)
  if (!answer || state !== 'idle') return false
  timing.mark('Agent')
  void playAnswer(answer)
  return true
}

let telling = false   // the details are being told, not the answer

/** An answer heard to the end is gone, an interrupted one stays. `words` returns what to say about it: { text, note }. */
async function playAnswer(answer, words = spoken) {
  const mine = ++run
  const { id } = chat()
  stopPlaying()
  current = answer
  current.started = true
  telling = words === details
  show(answer.text ?? '')
  set('busy', telling ? STEPS.details : STEPS.voice)
  try {
    const { language } = await service('/voice', { method: 'GET' })
    if (mine !== run) return
    const said = await words(answer, language, mine)
    if (mine !== run) return
    await say(said, language, mine)
  } catch (error) {
    if (mine !== run) return
    stopPlaying()
    return fail(error)
  }
  if (mine !== run) return
  heard.add(answer.id)
  const { at } = around(queue(), answer)
  const rest = queue().filter((entry) => entry !== answer)
  queues.set(id, rest)
  current = null
  show('')
  set('idle')
  if (nextNew(rest)) {
    await sleep(PAUSE_MS)
    if (mine !== run) return
    if (playNew(at)) return
  }
  current = queue()[Math.min(at, queue().length - 1)] ?? null
  showIdle()
}

const quote = (phrases) => phrases.map(({ text }) => `“${text}”`).join(' ')

/** The phrases that could not be sent or the interrupted answer, without a sound. */
function showIdle() {
  telling = false
  show(queued.length ? quote(queued) : current?.text ?? '')
  set('idle')
}

/** What to say about an answer. It is prepared once: an interrupted answer can be played again. */
async function spoken(answer, language, mine) {
  if (answer.said?.language === language) return answer.said
  const said = await prepare(answer, language, mine)
  answer.said = { ...said, language }
  answer.text = said.text
  return said
}

async function prepare({ reply, voiced, notice }, language, mine) {
  if (notice) {
    const text = speech.describeEvent(notice)
    show(text)
    const translated = await ask(speech.noticeSystem(speech.languageName(language)), speech.noticePrompt(text))
    if (mine === run) timing.mark('Translation')
    return { text: translated ?? text }
  }
  const ready = (voiced && speech.spokenPart(reply, language)) || (!speech.needsSummary(reply, language) && speech.cleanForSpeech(reply))
  if (ready) return { text: ready }
  set('busy', STEPS.summarize)
  const summary = await ask(speech.summarySystem(speech.languageName(language)), speech.summaryPrompt(reply))
  if (mine === run) timing.mark('Summary')
  return summary ? { text: summary } : { text: speech.fallbackSpeech(reply), note: NO_SUMMARY }
}

async function details({ reply, text = '' }, language) {
  const more = await ask(speech.detailsSystem(speech.languageName(language)), speech.detailsPrompt(reply, text))
  return more ? { text: more } : { text: speech.fallbackSpeech(reply), note: NO_SUMMARY }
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

// ---- recording

async function startRecording() {
  if (state !== 'idle') timing.cancel()   // the answer that is interrupted will not be heard
  const mine = ++run
  stopPlaying()
  set('opening')
  try {
    await microphoneFree
    if (mine !== run) return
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
  showIdle()
  playNew()
}

async function stopRecording() {
  const current = recording
  if (!current) return
  recording = null
  stoppedAt = Date.now()
  const mine = ++run
  timing.start()
  set('busy', STEPS.recognize)
  microphoneFree = sleep(300).then(() => current.close())   // the last words are still on the way
  submit(mine, microphoneFree.then(async () => {
    const pcm = toPcm16(current.chunks, audio.sampleRate)
    if (pcm.length < RATE / 2) return []
    const bytes = await service('/transcribe', { bytes: pcm, responseType: 'bytes' })
    const { text } = JSON.parse(new TextDecoder().decode(bytes))
    if (mine === run) timing.mark('Recognition')
    return text ? [{ text, key: crypto.randomUUID() }] : []
  }))
}
let stoppedAt = 0

/**
 * Sends phrases in the background: the user can already say the next one, then `mine` is not the latest action any more and
 * the screen is left alone.
 */
function submit(mine, recognized) {
  const onScreen = () => mine === run
  recognized.catch(() => {})   // reported below, when its turn comes
  onTheWay++
  render()
  outbox = outbox.then(async () => {
    let phrases = []
    let failure
    try {
      phrases = await recognized
      if (phrases.length && onScreen()) {
        show(quote(phrases))
        set('busy', STEPS.send)
      }
      while (phrases.length) {
        await send(phrases[0])
        phrases = phrases.slice(1)
      }
    } catch (error) {
      console.error(error)
      failure = error
      queued.push(...phrases)   // nothing said is lost: it can be sent with one tap
    }
    onTheWay--
    if (!onScreen()) return render()
    if (failure || queued.length) timing.cancel()
    if (failure) return fail(failure)
    if (queued.length) return showIdle()
    if (step === STEPS.recognize) {
      timing.cancel()
      show('Did not hear anything.')
    } else {
      current = null
      timing.mark('Sending')
      if (several.has(chat()?.id) || nextNew(queue())) timing.cancel()   // the answer that is heard next can be to another phrase
    }
    set('idle')
    playNew()
  })
}

function sendQueued() {
  const phrases = queued
  queued = []
  step = STEPS.send
  submit(++run, Promise.resolve(phrases))
}

async function send({ text, key }) {
  const target = chat()
  ended.clear()
  const query = { key, ...(target ? { session: target.id } : place().projectId === NO_PROJECT.id ? { project: NO_PROJECT.id } : { directory: place().directory }) }
  const bytes = await service('/prompt', { bytes: new TextEncoder().encode(text), responseType: 'bytes', query })
  const { sessionId } = JSON.parse(new TextDecoder().decode(bytes))
  if (!target) {
    const { projectId, name } = place()
    picked = { projectId, name, chat: { id: sessionId, title: text } }
    if (projectId === NO_PROJECT.id) rememberLoose(picked.chat)
  }
  spokenTo.add(sessionId)
  if (target?.busy) several.add(sessionId)
  if (picked) picked.chat.busy = ended.has(sessionId) ? undefined : true
}

// ---- events

byId('main').onclick = () => {
  unlock()
  if (state === 'idle' && !chat() && !place()) return rail.chooseProject()
  if (state === 'recording') return void stopRecording()
  if (state === 'opening' || Date.now() - stoppedAt < DOUBLE_TAP_MS) return
  if (state === 'blocked') return unblock()
  if (state === 'idle' && queued.length) return sendQueued()
  void startRecording()
}

host.onReady(({ theme }) => {
  const root = document.documentElement
  root.dataset.theme = theme.mode
  const { background, foreground, muted, font } = theme.tokens ?? {}
  for (const [name, value] of Object.entries({ bg: background, ink: foreground, sub: muted, font })) {
    if (value) root.style.setProperty(`--${name}`, value)
  }
})
host.onDirectory((next) => {
  if (next === directory) return
  directory = next
  if (picked && !picked.chat) picked = null
  render()
})
host.onProjects(async (snapshot) => {
  projects = snapshot.projects
  render()
  watchChats()
  const lists = await Promise.all(projects.map(({ id, name }) => host.listWorktrees(id)
    .then((list) => list.worktrees.map((worktree) => ({ ...worktree, project: { id, name } })))
    .catch((error) => { console.error('worktrees:', error); return [] })))
  if (projects !== snapshot.projects) return
  worktrees = lists.flat()
  render()
}).catch((error) => {
  console.error('projects:', error)
  if (!chat() && !place()) show(explain(error), 'error')
})
host.storage.get('loose').then((saved) => { if (Array.isArray(saved)) setLoose([...loose, ...saved.filter(({ id }) => !loose.some((entry) => entry.id === id))]) })
  .catch((error) => console.error('storage:', error))
host.onSession((next) => {
  const before = chat()?.id
  if (next && next.id !== opened?.id) picked = null
  opened = next
  if (chat()?.id !== before) {
    queued = []
    current = null
    if (!isLocked()) {   // else the phrase that is being said goes to the new chat
      run++
      stopPlaying()
      timing.cancel()
      show('')
      state = 'idle'
      void enter()
    }
  }
  render()
})
host.onServiceEvent(({ topic, data }) => {
  if (topic !== 'turn' || !data) return
  const { sessionId: id, type } = data
  if (type === 'turn-finished' || type === 'turn-failed') {
    several.delete(id)
    if (onTheWay) ended.add(id)
    if (picked?.chat?.id === id) picked.chat.busy = undefined   // from now on OpenChamber knows better
  }
  void onTurn(id)
})
setInterval(() => {
  const { id, busy } = chat() ?? {}
  if (several.has(id) && busy && !onTheWay) readChat(id).then(() => { if (id === chat()?.id) playNew() }, (error) => console.error('answers:', error))
}, POLL_MS)
/** A hidden page is silent in a car, and events can pass it by. */
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return
  if (state === 'blocked') unblock()
  for (const id of new Set([...spokenTo, chat()?.id].filter(Boolean))) void onTurn(id)
})

const watched = new Set()
function watchChats() {
  for (const { id } of projects) {
    if (watched.has(id) || watched.size === WATCHED_MAX) continue
    watched.add(id)
    host.onSessions(id, (snapshot) => {
      snapshots.set(id, snapshot)
      render()
    }).catch((error) => {
      console.error('chats:', error)
      snapshots.set(id, { state: 'error', sessions: [] })
      watched.delete(id)
      render()
    })
  }
}
