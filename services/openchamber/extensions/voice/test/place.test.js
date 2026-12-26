import { expect, test } from 'bun:test'
import { newChatPlace, placeName } from '../src/place.js'

const projects = [
  { id: '1', name: 'Shop', directory: '/work/shop' },
  { id: '2', name: 'Shop API', directory: '/work/shop/api/' },
]
const worktrees = [
  { directory: '/work/shop', name: 'main', project: 'Shop' },
  { directory: '/worktrees/1/fix-login', name: 'fix-login', project: 'Shop' },
]

test('a folder is called by its nearest project', () => {
  expect(placeName('/work/shop', projects, worktrees)).toBe('Shop')
  expect(placeName('/work/shop/', projects)).toBe('Shop')
  expect(placeName('/work/shop/web', projects)).toBe('Shop')
  expect(placeName('/work/shop/api/src', projects)).toBe('Shop API')
})

test('a worktree is called by its project and its own name', () => {
  expect(placeName('/worktrees/1/fix-login', projects, worktrees)).toBe('Shop, fix-login')
})

test('a folder outside of the projects has no name', () => {
  expect(placeName('/work/shop-old', projects, worktrees)).toBe(null)
})

test('a new chat starts in the project chosen here, then in the one chosen in OpenChamber', () => {
  const chosen = { directory: '/work/shop/api', name: 'Shop API' }
  expect(newChatPlace({ chosen, directory: '/work/shop', projects, worktrees })).toEqual(chosen)
  expect(newChatPlace({ chosen: null, directory: '/work/shop', projects, worktrees })).toEqual({ directory: '/work/shop', name: 'Shop' })
})

test('without a project the user is asked, except when there is only one', () => {
  for (const directory of [null, '', '/home/me/.config/openchamber/chats']) {
    expect(newChatPlace({ chosen: null, directory, projects, worktrees })).toBe(null)
    expect(newChatPlace({ chosen: null, directory, projects: [projects[0]], worktrees })).toEqual({ directory: '/work/shop', name: 'Shop' })
    expect(newChatPlace({ chosen: null, directory, projects: [], worktrees: [] })).toBe(null)
  }
})
