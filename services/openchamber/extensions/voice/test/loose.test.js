import { expect, test } from 'bun:test'
import { chatStatus, chatsInWork } from '../src/chats.js'
import { asSnapshot, remember } from '../src/loose.js'

test('a chat used again moves to the front and is kept once, with its title', () => {
  let chats = remember([], { id: 'a', title: 'Trip' }, 1)
  chats = remember(chats, { id: 'b', title: 'Recipe' }, 2)
  chats = remember(chats, { id: 'a' }, 3)
  expect(chats.map(({ id, title }) => [id, title])).toEqual([['a', 'Trip'], ['b', 'Recipe']])
})

test('only the last chats are kept', () => {
  let chats = []
  for (let i = 0; i < 30; i++) chats = remember(chats, { id: `c${i}`, title: 't' }, i)
  expect(chats.length).toBe(10)
  expect(chats[0].id).toBe('c29')
})

test('remembered chats are offered with their state, like the chats of a project', () => {
  const chats = [{ id: 'a', title: 'A', usedAt: 1, status: 'busy' }, { id: 'b', title: 'B', usedAt: 2, status: 'waiting' }, { id: 'c', title: 'C', usedAt: 3 }]
  const listed = chatsInWork(asSnapshot(chats).sessions, new Set())
  expect(listed.map((chat) => [chat.id, chatStatus(chat, new Set()).text])).toEqual([['b', 'Waits for you'], ['a', 'Working'], ['c', 'Ready']])
})
