import { expect, test } from 'bun:test'
import { createTiming, describeTiming } from '../src/timing.js'

test('each step takes the time since the previous one, and the total is the whole wait', () => {
  let now = 1000
  const timing = createTiming(() => now)
  timing.start()
  now += 200
  timing.mark('Recognition')
  now += 4900
  timing.mark('Agent')
  const steps = timing.finish()
  expect(steps).toEqual([{ name: 'Recognition', ms: 200 }, { name: 'Agent', ms: 4900 }])
  expect(describeTiming(steps)).toBe('Answered in 5.1 s · Recognition 0.2 s · Agent 4.9 s')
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
