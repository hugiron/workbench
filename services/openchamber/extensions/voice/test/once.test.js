import { expect, test } from 'bun:test'
import { createOnce } from '../src/once.js'

test('a repeated request gets the result of the first one', async () => {
  const once = createOnce()
  let chats = 0
  const start = async () => {
    await Bun.sleep(5)
    return ++chats
  }
  expect(await Promise.all([once('a', start), once('a', start)])).toEqual([1, 1])
  expect(await once('a', start)).toBe(1)
  expect(await once('b', start)).toBe(2)
})

test('a failed request can be repeated', async () => {
  const once = createOnce()
  await expect(once('a', async () => { throw new Error('offline') })).rejects.toThrow('offline')
  expect(await once('a', async () => 'sent')).toBe('sent')
})
