import { expect, test } from 'bun:test'
import { chatStatus, chatsInWork, titleOf } from '../src/chats.js'

const chat = (id, more) => ({ id, title: id, parentId: null, archivedAt: null, inWork: true, activity: 'idle', updatedAt: 1, ...more })

test('only chats in work are offered: no finished, archived or subagent chats', () => {
  const records = [chat('mine'), chat('finished', { inWork: false }), chat('old', { inWork: undefined }), chat('archived', { archivedAt: 5 }), chat('subagent', { parentId: 'mine' })]
  expect(chatsInWork(records, new Map()).map(({ id }) => id)).toEqual(['mine'])
})

test('the chats that need the user come first, then the latest', () => {
  const records = [chat('older'), chat('newer', { updatedAt: 9 }), chat('running', { activity: 'running' }), chat('answered'), chat('asks', { activity: 'waiting-question' })]
  expect(chatsInWork(records, new Map([['answered', 1]])).map(({ id }) => id)).toEqual(['asks', 'answered', 'running', 'newer', 'older'])
})

test('a chat says what happens in it', () => {
  const text = (more, answers = 0) => chatStatus(chat('a', more), new Map([['a', answers]])).text
  expect(text({ activity: 'waiting-permission' }, 1)).toBe('Waits for you')
  expect(text({ activity: 'retrying' })).toBe('Working')
  expect(text({}, 1)).toBe('New answer')
  expect(text({}, 3)).toBe('3 new answers')
  expect(text({ activity: 'running' }, 1)).toBe('New answer, working')
  expect(text({ activity: 'unknown' })).toBe('Ready')
})

test('an id is not a title', () => {
  expect(titleOf({ id: 'ses_1', title: 'ses_1' })).toBeUndefined()
  expect(titleOf({ id: 'ses_1', title: 'Trip' })).toBe('Trip')
  expect(titleOf(undefined)).toBeUndefined()
})
