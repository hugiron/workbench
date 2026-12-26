import { expect, test } from 'bun:test'
import { createTiming } from '../src/timing.js'

test('each step takes the time since the previous one', () => {
  let now = 1000
  const timing = createTiming(() => now)
  timing.start()
  now += 200
  timing.mark('Recognition')
  now += 4900
  timing.mark('Agent')
  const steps = timing.finish()
  expect(steps).toEqual([{ name: 'Recognition', ms: 200 }, { name: 'Agent', ms: 4900 }])
})

test('without a start, after a cancel and after the end nothing is measured', () => {
  const timing = createTiming(() => 0)
  timing.mark('Agent')
  expect(timing.finish()).toBe(null)
  timing.start()
  timing.mark('Agent')
  timing.cancel()
  expect(timing.finish()).toBe(null)
  timing.start()
  timing.mark('Agent')
  timing.finish()
  expect(timing.finish()).toBe(null)
})
