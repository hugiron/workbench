import { expect, test } from 'bun:test'
import { answersOf, readAnswers } from '../src/answers.js'
import { withVoiceNote } from '../src/speech.js'

let clock = 0
const user = (text) => ({ id: `u${++clock}`, type: 'user', text, time: { created: clock } })
const agent = (text, finish = 'stop') => ({ id: `a${++clock}`, type: 'assistant', finish, content: [{ type: 'reasoning', text: 'hm' }, { type: 'text', text }], time: { created: clock, ...(finish && { completed: clock }) } })
const brief = (answers) => answers.map(({ asks, reply }) => [asks.join('+'), reply])

test('a phrase sent while the agent works has an answer of its own', () => {
  expect(brief(answersOf([user('one'), agent('first'), user('two'), agent('second')]))).toEqual([['one', 'first'], ['two', 'second']])
})

test('phrases sent during one step share an answer', () => {
  expect(brief(answersOf([user('one'), agent('first'), user('two'), user('three'), agent('both')]))).toEqual([['one', 'first'], ['two+three', 'both']])
})

test('what the agent writes between tool calls is not an answer, and a phrase sent meanwhile joins the first one', () => {
  expect(brief(answersOf([user('one'), agent('I will check', 'tool-calls'), user('two'), agent('done')]))).toEqual([['one+two', 'done']])
})

test('an unfinished or empty message is not an answer', () => {
  expect(answersOf([user('one'), agent('half', null), agent('')])).toEqual([])
})

test('the agent goes on by itself: only the last answer counts', () => {
  expect(brief(answersOf([user('one'), agent('started a helper'), { id: 's', type: 'synthetic', time: { created: 1 } }, agent('all done')]))).toEqual([['one', 'all done']])
})

test('the note for the agent is not shown as a phrase, but tells how to read the answer', () => {
  const [spoken, typed] = answersOf([user(withVoiceNote('привет', 'Russian')), agent('a'), user('typed'), agent('b')])
  expect(spoken).toMatchObject({ asks: ['привет'], voiced: true })
  expect(typed).toMatchObject({ asks: ['typed'], voiced: false })
})

test('history is read back to the phrase of the first new answer, not further', async () => {
  const messages = [user('ancient'), agent('ancient'), user('old'), agent('old'), user('long work'), agent('step', 'tool-calls'), agent('step', 'tool-calls'), agent('result'), user('more'), agent('more')]
  const since = messages[5].time.created
  const newest = [...messages].reverse()
  let pages = 0
  const readPage = async (from = 0) => {
    pages++
    return { data: newest.slice(from, from + 2), cursor: { next: from + 2 < newest.length ? from + 2 : null } }
  }
  expect(brief(await readAnswers(readPage, since))).toEqual([['long work', 'result'], ['more', 'more']])
  expect(pages).toBe(3)
})
