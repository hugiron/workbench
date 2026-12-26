// Chats without a project. OpenChamber does not list them for extensions, so the page remembers those it was used with.
// Covered by test/loose.test.js.

const KEPT = 10
export const NO_PROJECT = { id: 'openchamber:chats', name: 'No project' }   // the id OpenChamber itself uses for them

const ACTIVITY = { idle: 'idle', busy: 'running', waiting: 'waiting-question' }

/** `chats` is a list of { id, title, usedAt, status }; the chat becomes the latest one. */
export function remember(chats, { id, title }, now) {
  const known = chats.find((chat) => chat.id === id)
  return [{ ...known, id, title: title || known?.title || 'Chat', usedAt: now }, ...chats.filter((chat) => chat.id !== id)].slice(0, KEPT)
}

/** In the form of the lists that OpenChamber gives for projects. */
export const asSnapshot = (chats) => ({
  state: 'ready',
  sessions: chats.map(({ id, title, usedAt, status }) => ({
    id, title, projectId: NO_PROJECT.id, parentId: null, archivedAt: null, inWork: true, activity: ACTIVITY[status] ?? 'unknown', updatedAt: usedAt,
  })),
})
