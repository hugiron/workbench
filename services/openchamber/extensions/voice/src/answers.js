// The answers of a chat, read from its history. OpenChamber reports only the last answer of a turn, but phrases sent while
// the agent works can have answers of their own. Covered by test/answers.test.js.

const PAGES_MAX = 10

const withoutNote = (text) => text.replace(/\s*<voice-mode>[\s\S]*?<\/voice-mode>\s*/g, '').trim()

/** An agent also writes between its tool calls: that is not an answer yet. */
const isAnswer = ({ type, finish, time }) => type === 'assistant' && Boolean(time.completed && finish) && finish !== 'tool-calls'

const textOf = ({ content = [] }) => content.filter(({ type }) => type === 'text').map(({ text }) => text).join('\n\n').trim()

/**
 * `messages` go from the oldest to the newest. Phrases sent during one step get one answer, so an answer has all phrases since
 * the previous one. Without a new phrase the last answer counts: before it the agent only said that it goes on.
 * Returns [{ id, at, asks, reply, voiced }]; voiced: the agent was asked to answer for the ear.
 */
export function answersOf(messages) {
  const answers = []
  let phrases = []
  let answer = null
  const close = () => {
    if (!answer) return
    answers.push(answer)
    phrases = []
    answer = null
  }
  for (const message of messages) {
    if (message.type === 'user') {
      close()
      phrases.push(message.text ?? '')
    } else if (isAnswer(message) && textOf(message)) {
      answer = {
        id: message.id,
        at: message.time.completed,
        asks: phrases.map(withoutNote).filter(Boolean),
        reply: textOf(message),
        voiced: phrases.at(-1)?.includes('<voice-mode>') ?? false,
      }
    }
  }
  close()
  return answers
}

/** The answers completed after `since`. `readPage(cursor)` returns { data, cursor: { next } }, the newest messages first. */
export async function readAnswers(readPage, since) {
  const messages = []
  let cursor
  for (let page = 0; page < PAGES_MAX; page++) {
    const { data, cursor: { next } = {} } = await readPage(cursor)
    messages.push(...data)
    // An answer can belong to a phrase that is older than `since`
    if (!next || !data.length || data.some(({ type, time }) => type === 'user' && time.created <= since)) break
    cursor = next
  }
  return answersOf(messages.reverse()).filter(({ at }) => at > since)
}
