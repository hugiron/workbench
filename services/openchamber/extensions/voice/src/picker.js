import { chatStatus, chatsInWork } from './chats.js'
import { icon } from './view.js'

/**
 * The screen with large buttons: first the projects, then the chats of the project that are in work and a new chat.
 * `read()` returns { projects, snapshots, unheard, current, home }: snapshots are lists of chats by project id,
 * current is the id of the chat in use.
 */
export function createPicker(root, { read, onChat, onNew }) {
  let project = null
  let listed = []   // the chats keep their places while the list is open: they must not move under the finger
  let shown = ''

  const button = ({ image, title, note, tone, current, onclick }) => {
    const element = document.createElement('button')
    element.type = 'button'
    element.className = 'choice'
    if (current) element.setAttribute('aria-current', 'true')
    element.innerHTML = `${icon(image)}<span><b></b><i></i></span>`
    element.querySelector('b').textContent = title
    element.querySelector('i').textContent = note ?? ''
    if (tone) element.querySelector('i').dataset.tone = tone
    element.onclick = onclick
    return element
  }

  const message = (text) => Object.assign(document.createElement('p'), { textContent: text })

  function openProject(next) {
    const { snapshots, unheard } = read()
    project = next
    listed = chatsInWork(snapshots.get(project.id)?.sessions ?? [], unheard).map(({ id }) => id)
    update()
    root.querySelector('.list').scrollTop = 0
  }

  function projectList({ projects, snapshots, unheard }) {
    const items = projects.map((entry) => {
      const chats = chatsInWork(snapshots.get(entry.id)?.sessions ?? [], unheard)
      const waiting = chats.filter((chat) => ['amber', 'green'].includes(chatStatus(chat, unheard).tone)).length
      const note = chats.length ? `${chats.length} in work${waiting ? `, ${waiting} for you` : ''}` : 'Nothing in work'
      return { image: 'folder', title: entry.name, note, tone: waiting ? 'amber' : '', onclick: () => openProject(entry) }
    })
    return { title: 'Choose a project', items }
  }

  function chatList({ snapshots, unheard, current }) {
    const { sessions = [], state } = snapshots.get(project.id) ?? {}
    for (const { id } of chatsInWork(sessions, unheard)) if (!listed.includes(id)) listed.push(id)
    const { name } = project
    const items = [{ image: 'plus', title: 'New chat', note: name, onclick: () => finish(() => onNew(project)) }]
    for (const id of listed) {
      const chat = sessions.find((entry) => entry.id === id)
      if (!chat) continue
      const { text, tone } = chatStatus(chat, unheard)
      items.push({ image: 'chat', title: chat.title, note: text, tone, current: id === current, onclick: () => finish(() => onChat({ id, title: chat.title, name })) })
    }
    const empty = state === 'error' ? 'The chats could not be loaded.' : state === 'ready' ? 'No chats in work.' : 'Loading the chats…'
    return { title: name, items, empty: items.length === 1 && empty }
  }

  /** Draws only what has changed, so that a tap is not lost when a chat reports something at that moment. */
  function update() {
    if (root.hidden) return
    const { title, items, empty } = project ? chatList(read()) : projectList(read())
    const next = JSON.stringify([title, items, empty])
    if (next === shown) return
    shown = next
    root.querySelector('h1').textContent = title
    const nodes = items.map(button)
    if (empty) nodes.push(message(empty))
    root.querySelector('.list').replaceChildren(...nodes)
  }

  function finish(action) {
    root.hidden = true
    action()
  }

  root.querySelector('.back').innerHTML = `${icon('back')}Back`
  root.querySelector('.back').onclick = () => {
    if (!project) return void (root.hidden = true)
    project = null
    update()
  }

  return {
    update,
    open() {
      project = null
      shown = ''
      root.hidden = false
      update()
    },
  }
}
