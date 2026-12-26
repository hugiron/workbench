import { chatStatus, chatsInWork, titleOf } from './chats.js'
import { icon } from './view.js'

/**
 * The list next to the button: the chats of one project that are in work, or all projects to choose from.
 * `read()` returns { projects, snapshots, unheard, current, newIn }: snapshots are lists of chats by project id, current is the
 * id of the chat in use, or null while the next phrase starts a new one, in the project newIn.
 */
export function createRail(root, { read, onChat, onNew, onProject }) {
  const header = root.querySelector('.project')
  const list = root.querySelector('.list')
  let shownId = null     // the project whose chats are shown
  let choosing = true    // the projects are shown instead
  let followed = null
  let listed = []        // the chats keep their places while they are on the screen: they must not move under the finger
  let shown = ''

  const inWork = (id) => {
    const { snapshots, unheard } = read()
    return chatsInWork(snapshots.get(id)?.sessions ?? [], unheard)
  }

  function row({ image, title, note, tone, current, onclick }) {
    const element = document.createElement('button')
    element.type = 'button'
    element.className = 'row'
    if (current) element.setAttribute('aria-current', 'true')
    element.innerHTML = `${image ? icon(image) : '<i class="dot"></i>'}<span><b></b><small></small></span>`
    if (tone) element.dataset.tone = tone
    element.querySelector('b').textContent = title
    element.querySelector('small').textContent = note ?? ''
    element.onclick = onclick
    return element
  }

  function showProject(id) {
    shownId = id
    choosing = false
    listed = inWork(id).map((chat) => chat.id)
    list.scrollTop = 0
    update()
    onProject(id)
  }

  function projectRows({ projects, unheard }) {
    return projects.map(({ id, name }) => {
      const chats = inWork(id)
      const tones = chats.map((chat) => chatStatus(chat, unheard).tone)
      const count = (tone, text) => { const found = tones.filter((entry) => entry === tone).length; return found ? `${found} ${text}` : '' }
      const note = [count('amber', 'waiting for you'), count('green', 'answered'), count('violet', 'working')].filter(Boolean).join(', ')
      return {
        image: 'folder', title: name, note: note || (chats.length ? `${chats.length} in work` : ''), current: id === shownId,
        tone: tones.includes('amber') ? 'amber' : tones.includes('green') ? 'green' : '', onclick: () => showProject(id),
      }
    })
  }

  function chatRows({ projects, snapshots, unheard, current, newIn }) {
    const project = projects.find(({ id }) => id === shownId)
    const { sessions = [], state } = snapshots.get(shownId) ?? {}
    const known = inWork(shownId)
    listed.unshift(...known.map(({ id }) => id).filter((id) => !listed.includes(id)))
    const rows = [{ image: 'plus', title: 'New chat', current: newIn === shownId, onclick: () => finish(() => onNew(project)) }]
    for (const id of listed) {
      // The chat in use stays in the list when it is marked as done
      const chat = known.find((entry) => entry.id === id) ?? (id === current && sessions.find((entry) => entry.id === id))
      if (!chat) continue
      const { text, tone } = chatStatus(chat, unheard)
      const title = titleOf(chat) ?? 'New chat'
      rows.push({ title, note: text, tone, current: id === current, onclick: () => finish(() => onChat({ id, title, project })) })
    }
    const empty = state === 'error' ? 'The chats could not be loaded' : state === 'ready' ? 'No chats in work' : 'Loading the chats…'
    return { rows, empty: rows.length === 1 ? empty : '' }
  }

  /** Draws only what has changed, so that a tap is not lost when a chat reports something at that moment. */
  function update() {
    const data = read()
    const project = data.projects.find(({ id }) => id === shownId)
    const listing = choosing || !project
    const { rows, empty = '' } = listing ? { rows: projectRows(data) } : chatRows(data)
    const elsewhere = listing ? 0 : data.projects.filter(({ id }) => id !== shownId)
      .flatMap(({ id }) => inWork(id)).filter((chat) => ['amber', 'green'].includes(chatStatus(chat, data.unheard).tone)).length
    const next = JSON.stringify([listing, project?.name, elsewhere, rows, empty])
    if (next === shown) return
    shown = next
    header.querySelector('b').textContent = listing ? 'Projects' : project.name
    header.querySelector('small').textContent = elsewhere ? `${elsewhere} new elsewhere` : ''
    header.setAttribute('aria-expanded', String(listing))
    list.replaceChildren(...rows.map(row))
    if (empty) list.append(Object.assign(document.createElement('p'), { textContent: empty }))
  }

  /** In a narrow window the list covers the button until something is chosen. */
  function finish(action) {
    close()
    action()
  }
  const close = () => { delete root.dataset.open }

  header.onclick = () => {
    choosing = !choosing || !shownId
    list.scrollTop = 0
    update()
  }
  root.querySelector('.close').innerHTML = icon('close')
  root.querySelector('.close').onclick = close

  return {
    update,
    open() { root.dataset.open = 'true' },
    chooseProject() {
      choosing = true
      root.dataset.open = 'true'
      update()
    },
    /** Shows the project in use when it changes, but does not take the user away from another one on every update. */
    follow(id) {
      if (id === followed) return
      followed = id
      if (id && id !== shownId) showProject(id)
    },
    get shownId() { return choosing ? null : shownId },
  }
}
