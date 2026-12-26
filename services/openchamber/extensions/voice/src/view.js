// What each state looks like. A state differs in color, icon and motion at once, so it can be told apart without reading
// and without seeing colors. Pure functions, covered by test/view.test.js.

/**
 * Tones:  ink - ready, red - recording, quiet - work is going on, green - speaking, amber - waits for the user
 * Motion: calm - none, level - follows the sound, spin - a running arc, orbit - a slow arc, call - a spreading ring
 * `clock` shows how long the state lasts.
 */
export function view({ state, step, hasSession, place, agentBusy, queued }) {
  switch (state) {
    case 'opening': return { tone: 'red', icon: 'mic', motion: 'spin', title: 'Starting', hint: 'Allow the microphone' }
    case 'recording': return { tone: 'red', icon: 'mic', motion: 'level', title: 'Listening', hint: 'Tap to send', clock: true }
    case 'busy': return { tone: 'quiet', icon: step.icon, motion: 'spin', title: step.title, hint: 'Tap to speak', clock: true }
    case 'speaking': return { tone: 'green', icon: 'wave', motion: 'level', title: 'Speaking', hint: 'Tap to reply' }
    case 'blocked': return { tone: 'amber', icon: 'play', motion: 'call', title: 'Listen', hint: 'Tap to play the answer' }
  }
  if (!hasSession && !place) return { tone: 'ink', icon: 'folder', motion: 'calm', title: 'New chat', hint: 'Tap to choose a project' }
  if (queued) return { tone: 'amber', icon: 'send', motion: 'call', title: 'Send', hint: 'Tap to send your phrase' }
  if (agentBusy) return { tone: 'quiet', icon: 'mic', motion: 'orbit', title: 'Working', hint: 'Tap to speak', clock: true }
  return { tone: 'ink', icon: 'mic', motion: 'calm', title: 'Tap to speak', hint: hasSession ? '' : 'Starts a new chat' }
}

/** Steps of the busy state. A tap starts the next phrase, the phrase that is being recognized or sent goes on. */
export const STEPS = {
  recognize: { title: 'Recognizing', icon: 'text' },
  send: { title: 'Sending', icon: 'send' },
  summarize: { title: 'Summarizing', icon: 'text' },
  details: { title: 'Finding details', icon: 'text' },
  voice: { title: 'Preparing voice', icon: 'wave' },
}

/** An animation runs even if the server is gone, so a step that takes too long says so. */
export const SLOW_AFTER_S = 30

export const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

const ICONS = {
  mic: '<rect x="9" y="2.5" width="6" height="11.5" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3.5"/>',
  wave: '<g class="bars"><path d="M3 10v4"/><path d="M7.5 7v10"/><path d="M12 3.5v17"/><path d="M16.5 7v10"/><path d="M21 10v4"/></g>',
  text: '<path d="M4 6h16M4 12h16M4 18h9"/>',
  send: '<path d="M12 20.5V4M5 11l7-7 7 7"/>',
  play: '<path d="M7.5 4.5v15l12-7.5z" fill="currentColor"/>',
  chat: '<path d="M4 4.5h16v11.5H10.5L6 20v-4H4z"/>',
  left: '<path d="M14.5 6l-6 6 6 6"/>',
  right: '<path d="M9.5 6l6 6-6 6"/>',
  chevron: '<path d="M7 10l5 5 5-5"/>',
  open: '<path d="M14 5h5v5M19 5l-8 8M10 6H5v13h13v-5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>',
  trash: '<path d="M4 7h16M9.5 7V4h5v3M6.5 7l1 13h9l1-13M10.5 11v5M13.5 11v5"/>',
  folder: '<path d="M3.5 6h6l2 2.5h9V19h-17z"/>',
  plus: '<path d="M12 4.5v15M4.5 12h15"/>',
  more: '<path d="M5 7h14M5 12h14M5 17h8"/>',
}

export const icon = (name) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`
