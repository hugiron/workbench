import { expect, test } from 'bun:test'
import { speakInParts } from '../src/speaker.js'

/** Records what happens; a sound ends only when the test says so. */
function stage({ failOn } = {}) {
  const log = []
  let active = true
  let end
  return {
    log,
    endSound: async () => { end(); await Bun.sleep(0) },
    interrupt: () => { active = false },
    actions: {
      active: () => active,
      synthesize: async (part) => {
        log.push(`prepare ${part}`)
        if (part === failOn) throw new Error(`no ${part}`)
        return part
      },
      play: (sound) => {
        log.push(`play ${sound}`)
        return new Promise((resolve) => { end = resolve })
      },
    },
  }
}

test('the first part is heard before the rest is prepared, and the parts keep their order', async () => {
  const { log, endSound, actions } = stage()
  const done = speakInParts(['a', 'b', 'c'], actions)
  await Bun.sleep(0)
  expect(log).toEqual(['prepare a', 'prepare b', 'play a'])
  await endSound()
  expect(log.slice(3)).toEqual(['prepare c', 'play b'])
  await endSound()
  await endSound()
  await done
  expect(log.slice(5)).toEqual(['play c'])
})

test('an interruption stops both the sound and the preparation', async () => {
  const { log, endSound, interrupt, actions } = stage()
  const done = speakInParts(['a', 'b', 'c'], actions)
  await Bun.sleep(0)
  interrupt()
  await endSound()
  await done
  expect(log).not.toContain('play b')
  expect(log).not.toContain('prepare c')
})

test('an interruption before the first sound leaves silence', async () => {
  const { log, interrupt, actions } = stage()
  const done = speakInParts(['a', 'b'], actions)
  interrupt()
  await done
  expect(log).toEqual(['prepare a'])
})

test('a failed part is reported after the parts before it were heard', async () => {
  const { log, endSound, actions } = stage({ failOn: 'b' })
  const done = speakInParts(['a', 'b', 'c'], actions)
  const failure = expect(done).rejects.toThrow('no b')
  await Bun.sleep(0)
  expect(log).toContain('play a')
  await endSound()
  await failure
  expect(log).not.toContain('play b')
})

test('nothing to say ends at once', async () => {
  await speakInParts([], stage().actions)
})
