// What the list of chats shows. Pure functions, covered by test/chats.test.js.

export const isRunning = (record) => record?.activity === 'running' || record?.activity === 'retrying'

/** What a chat needs, in a few words, and how to color it. `unheard` is a map from the id of a chat to the number of its answers that were not heard. */
export function chatStatus(record, unheard) {
  if (record.activity === 'waiting-permission' || record.activity === 'waiting-question') return { text: 'Waits for you', tone: 'amber' }
  const answers = unheard.get(record.id)
  if (answers) return { text: `${answers === 1 ? 'New answer' : `${answers} new answers`}${isRunning(record) ? ', working' : ''}`, tone: 'green' }
  if (isRunning(record)) return { text: 'Working', tone: 'violet' }
  return { text: 'Ready', tone: 'gray' }
}

/** The chats the user has not finished with, those that need the user first. */
export function chatsInWork(records, unheard) {
  const order = ['amber', 'green', 'violet', 'gray']
  const rank = (record) => order.indexOf(chatStatus(record, unheard).tone)
  return records
    .filter((record) => record.inWork && !record.parentId && !record.archivedAt)
    .sort((a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt)
}

/** OpenChamber gives the id as the title until the chat has one. */
export const titleOf = (chat) => chat?.title && chat.title !== chat.id ? chat.title : undefined
