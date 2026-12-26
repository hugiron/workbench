/**
 * Runs a task once per key. The page may not hear the answer and try again: then it gets the result of the first attempt
 * instead of a second chat or a second message. A task that failed can run again.
 */
export function createOnce(limit = 100) {
  const results = new Map()
  return (key, task) => {
    if (results.has(key)) return results.get(key)
    const result = Promise.resolve().then(task)
    results.set(key, result)
    result.catch(() => results.delete(key))
    if (results.size > limit) results.delete(results.keys().next().value)
    return result
  }
}
