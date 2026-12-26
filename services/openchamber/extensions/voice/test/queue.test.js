import { expect, test } from 'bun:test'
import { around, mergeAnswers, nextNew } from '../src/queue.js'

const item = (id, started) => ({ id, started })
const ids = (queue) => queue.map(({ id }) => id)

test('an answer heard to the end does not come back', () => {
  expect(ids(mergeAnswers([], [item('a'), item('b')], { heard: new Set(['a']) }))).toEqual(['b'])
})

test('reading the chat again does not forget what was started', () => {
  const [first] = mergeAnswers([item('a', true)], [item('a'), item('b')], { heard: new Set() })
  expect(first.started).toBe(true)
})

test('the answer that is being heard stays in its place, other replaced answers go away', () => {
  const a = item('a'), b = item('b', true)
  expect(ids(mergeAnswers([a, b], [item('c')], { heard: new Set(), current: b }))).toEqual(['c', 'b'])
  expect(ids(mergeAnswers([a, b], [item('c')], { heard: new Set() }))).toEqual(['c'])
})

test('new answers play in order, then the skipped ones, but not the interrupted ones', () => {
  const queue = [item('skipped'), item('interrupted', true), item('new')]
  expect(nextNew(queue, 1).id).toBe('new')
  expect(nextNew(queue.slice(0, 2), 2).id).toBe('skipped')
  expect(nextNew([item('interrupted', true)])).toBeUndefined()
})

test('the arrows lead to the neighbors and stop at the ends', () => {
  const queue = [item('a'), item('b'), item('c')]
  expect(around(queue, queue[1])).toMatchObject({ at: 1, previous: queue[0], next: queue[2] })
  expect(around(queue, queue[0]).previous).toBeUndefined()
  expect(around(queue, queue[2]).next).toBeUndefined()
})

test('after a phrase was sent the way back leads to the last answer', () => {
  const queue = [item('a'), item('b')]
  expect(around(queue, null)).toMatchObject({ at: 2, previous: queue[1], next: undefined })
})
