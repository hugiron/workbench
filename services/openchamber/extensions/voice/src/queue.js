// The answers of one chat that were not heard to the end, the oldest first. Pure functions, covered by test/queue.test.js.
// An item is { id, started, … }: an answer that was started plays again only when the user asks for it.

/** `items` are read from the chat again; `current` stays even if a newer answer has replaced it: it is being heard. */
export function mergeAnswers(queue, items, { heard, current }) {
  const known = new Map(queue.map((item) => [item.id, item]))
  const next = items.filter(({ id }) => !heard.has(id)).map((item) => known.get(item.id) ?? item)
  if (queue.includes(current) && !next.includes(current)) next.splice(queue.indexOf(current), 0, current)
  return next
}

/** The answer to play by itself: the next one that has not sounded yet, else an earlier one. */
export function nextNew(queue, from = 0) {
  return [...queue.slice(from), ...queue.slice(0, from)].find(({ started }) => !started)
}

/** The place of the current answer and its neighbors. Without a current answer the place is after the last one. */
export function around(queue, current) {
  const at = queue.includes(current) ? queue.indexOf(current) : queue.length
  return { at, previous: queue[at - 1], next: queue[at + 1] }
}
