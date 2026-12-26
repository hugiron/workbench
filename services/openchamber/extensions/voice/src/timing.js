/** Durations of the steps between the end of a phrase and the first sound of the answer. Holds no text of the user. */
export function createTiming(now = () => performance.now()) {
  let steps = null
  let last = 0
  return {
    start() {
      steps = []
      last = now()
    },
    /** Ends a step: it took the time since the previous one. */
    mark(name) {
      if (!steps) return
      const at = now()
      steps.push({ name, ms: Math.round(at - last) })
      last = at
    },
    /** Ends the measurement and returns the steps, or null if there was none. */
    finish() {
      const done = steps
      steps = null
      return done?.length ? done : null
    },
    cancel() { steps = null },
    get running() { return Boolean(steps) },
  }
}

export function describeTiming(steps) {
  const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`
  const total = steps.reduce((sum, { ms }) => sum + ms, 0)
  return [`Answered in ${seconds(total)}`, ...steps.map(({ name, ms }) => `${name} ${seconds(ms)}`)].join(' · ')
}
