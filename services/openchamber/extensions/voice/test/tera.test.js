import { afterAll, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTera, download, installedVersion } from '../src/tera.js'

const CONTENT = 'model'.repeat(100_000)
const expected = { size: CONTENT.length, sha256: createHash('sha256').update(CONTENT).digest('hex') }
const dir = mkdtempSync(join(tmpdir(), 'voice-test-'))
const server = Bun.serve({
  port: 0,
  fetch: (request) => new URL(request.url).pathname === '/model' ? new Response(CONTENT) : new Response('missing', { status: 404 }),
})
afterAll(() => {
  server.stop()
  rmSync(dir, { recursive: true })
})

test('a file is downloaded into a new folder and its bytes are counted', async () => {
  let bytes = 0
  await download(`${server.url}model`, join(dir, 'a/b/model'), expected, (count) => { bytes += count })
  expect(readFileSync(join(dir, 'a/b/model'), 'utf8')).toBe(CONTENT)
  expect(bytes).toBe(expected.size)
})

test('a file with other content is refused and leaves nothing behind', async () => {
  const path = join(dir, 'c/model')
  await expect(download(`${server.url}model`, path, { ...expected, sha256: '0'.repeat(64) })).rejects.toThrow('wrong checksum')
  expect(existsSync(path)).toBe(false)
  expect(readdirSync(join(dir, 'c'))).toEqual([])
})

test('a missing file is an error', async () => {
  await expect(download(`${server.url}other`, join(dir, 'd/model'), expected)).rejects.toThrow('HTTP 404')
})

test('an incomplete file is downloaded again, a complete one is kept', async () => {
  const path = join(dir, 'model')
  writeFileSync(path, 'mod')
  await download(`${server.url}model`, path, expected)
  expect(readFileSync(path, 'utf8')).toBe(CONTENT)
  await download('http://127.0.0.1:1/unreachable', path, expected)
})

test('an installed voice can be used at once after a restart of the service', async () => {
  const assets = new URL('../tts/', import.meta.url).pathname
  mkdirSync(join(dir, 'tera'))
  writeFileSync(join(dir, 'tera/installed'), await installedVersion(assets))
  expect(await createTera(dir, assets).prepare()).toBe(null)
})
