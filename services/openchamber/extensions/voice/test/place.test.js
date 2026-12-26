import { expect, test } from 'bun:test'
import { newChatPlace, ownerOf } from '../src/place.js'

const projects = [
  { id: '1', name: 'Shop', directory: '/work/shop' },
  { id: '2', name: 'Shop API', directory: '/work/shop/api/' },
]
const worktrees = [
  { directory: '/work/shop', name: 'main', project: { id: '1', name: 'Shop' } },
  { directory: '/worktrees/1/fix-login', name: 'fix-login', project: { id: '1', name: 'Shop' } },
]

test('a folder is called by its nearest project', () => {
  expect(ownerOf('/work/shop', projects, worktrees)?.name).toBe('Shop')
  expect(ownerOf('/work/shop/', projects)?.name).toBe('Shop')
  expect(ownerOf('/work/shop/web', projects)?.name).toBe('Shop')
  expect(ownerOf('/work/shop/api/src', projects)?.name).toBe('Shop API')
})

test('a worktree is called by its project and its own name', () => {
  expect(ownerOf('/worktrees/1/fix-login', projects, worktrees)?.name).toBe('Shop, fix-login')
})

test('a folder outside of the projects has no name', () => {
  expect(ownerOf('/work/shop-old', projects, worktrees)).toBe(null)
})

test('a new chat starts in the project chosen in OpenChamber', () => {
  expect(newChatPlace({ directory: '/work/shop', projects, worktrees })).toEqual({ directory: '/work/shop', projectId: '1', name: 'Shop' })
})

test('without a project the user is asked, except when there is only one', () => {
  for (const directory of [null, '', '/home/me/.config/openchamber/chats']) {
    expect(newChatPlace({ directory, projects, worktrees })).toBe(null)
    expect(newChatPlace({ directory, projects: [projects[0]], worktrees })).toEqual({ directory: '/work/shop', projectId: '1', name: 'Shop' })
    expect(newChatPlace({ directory, projects: [], worktrees: [] })).toBe(null)
  }
})
