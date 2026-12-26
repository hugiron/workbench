import { expect, test } from 'bun:test'
import { STEPS, clock, icon, view } from '../src/view.js'

const chat = { state: 'idle', step: STEPS.voice, hasSession: true, agentBusy: false, queued: false }
const SCREENS = {
  ready: chat,
  noProject: { ...chat, hasSession: false },
  opening: { ...chat, state: 'opening' },
  recording: { ...chat, state: 'recording' },
  busy: { ...chat, state: 'busy' },
  working: { ...chat, agentBusy: true },
  speaking: { ...chat, state: 'speaking' },
  blocked: { ...chat, state: 'blocked' },
  queued: { ...chat, queued: true },
}

test('screens can be told apart without color and without reading', () => {
  const looks = Object.values(SCREENS).map((screen) => `${view(screen).icon} ${view(screen).motion}`)
  expect(new Set(looks).size).toBe(looks.length)
})

test('color says who acts: red records, green speaks, amber waits for the user, work is quiet', () => {
  const tones = Object.fromEntries(Object.entries(SCREENS).map(([name, screen]) => [name, view(screen).tone]))
  expect(tones).toEqual({ ready: 'ink', noProject: 'ink', opening: 'red', recording: 'red', busy: 'quiet', working: 'quiet', speaking: 'green', blocked: 'amber', queued: 'amber' })
})

test('every state in which the user waits moves and shows the time', () => {
  for (const step of Object.values(STEPS)) expect(view({ ...chat, state: 'busy', step })).toMatchObject({ motion: 'spin', clock: true })
  expect(view(SCREENS.working)).toMatchObject({ motion: 'orbit', clock: true })
})

test('the next phrase can be said at any step', () => {
  for (const step of Object.values(STEPS)) expect(view({ ...chat, state: 'busy', step }).hint).toBe('Tap to speak')
})

test('without a project a tap leads to the choice of one', () => {
  expect(view(SCREENS.noProject).hint).toBe('Tap to choose a project')
})

test('without a chat the screen says that a new one starts', () => {
  expect(view({ ...chat, hasSession: false, place: 'Shop' })).toMatchObject({ tone: 'ink', title: 'Tap to speak', hint: 'Starts a new chat' })
})

test('a phrase that was not sent can be sent while the agent works', () => {
  expect(view({ ...chat, agentBusy: true, queued: true })).toMatchObject({ title: 'Send', hint: 'Tap to send your phrase' })
})

test('every icon is drawn', () => {
  for (const name of [...Object.values(SCREENS).map((screen) => view(screen).icon), ...Object.values(STEPS).map((step) => step.icon), 'close', 'stop', 'trash', 'left', 'right', 'more', 'folder', 'chevron', 'open', 'plus']) {
    expect(icon(name)).toMatch(/^<svg.*<(path|rect)/)
  }
})

test('the clock', () => {
  expect([0, 9.9, 60, 754].map(clock)).toEqual(['0:00', '0:09', '1:00', '12:34'])
})
