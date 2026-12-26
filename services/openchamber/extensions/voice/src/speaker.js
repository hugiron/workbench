/**
 * Speaks a text part by part: the first part is heard while the next one is being prepared, so the wait does not grow
 * with the length of the text. At most one part is prepared ahead, so little work is lost when the user interrupts.
 *
 * `synthesize(part)` returns a sound, `play(sound)` ends when it was heard, `active()` turns false after an interruption.
 */
export async function speakInParts(parts, { synthesize, play, active }) {
  let next = parts.length ? synthesize(parts[0]) : null
  for (let index = 0; next; index++) {
    const sound = await next
    if (!active()) return
    next = index + 1 < parts.length ? synthesize(parts[index + 1]) : null
    next?.catch(() => {})   // reported by the await above, after the part that plays now
    await play(sound)
    if (!active()) return
  }
}
