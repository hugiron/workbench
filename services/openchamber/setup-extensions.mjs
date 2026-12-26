// Adds the extensions of this repository to OpenChamber and approves what they ask for, through the same API as the
// dialog in Settings → Extensions. Runs at every start of the container, see the Dockerfile.
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * @param folder  the extensions, one folder each
 * @param state   a file in the OpenChamber volume with the ids added before: an extension that the user removed stays removed
 */
export async function setupExtensions({ server, folder, state, log = console.log }) {
  const api = async (method, path, body) => {
    const response = await fetch(`${server}/api/guests${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    })
    const answer = await response.json().catch(() => ({}))
    if (!response.ok) throw Object.assign(new Error(`${method} /api/guests${path}: ${response.status} ${JSON.stringify(answer)}`), { code: answer.error })
    return answer
  }
  const find = async (id) => (await api('GET', '')).guests.find((guest) => guest.id === id)
  const added = new Set(await readFile(state, 'utf8').then(JSON.parse).catch(() => []))

  for (const name of await readdir(folder)) {
    const path = join(folder, name)
    try {
      const { id } = JSON.parse(await readFile(join(path, 'package.json'), 'utf8')).openchamber
      let guest = await find(id)
      if (!guest) {
        if (added.has(id)) {
          log(`${id}: removed by the user, skipped`)
          continue
        }
        try {
          await api('POST', '', { path })
        } catch (error) {
          // Installed from a folder that is gone: it is not in the list, but its id is still taken
          if (error.code !== 'id-taken') throw error
          await api('DELETE', `/${id}`)
          await api('POST', '', { path })
        }
        guest = await find(id)
        log(`${id}: added`)
      } else if (guest.path !== path) {
        log(`${id}: installed from ${guest.path}, skipped`)
        continue
      }
      // An update can ask for more. A disabled extension is left as it is
      const { requested, granted } = guest.capabilities
      if (guest.enabled && requested.some((capability) => !granted.includes(capability))) {
        await api('PUT', `/${id}/capabilities`, { granted: requested })
        log(`${id}: approved ${requested.join(', ')}`)
      }
      added.add(id)
      await writeFile(state, JSON.stringify([...added]))
    } catch (error) {
      log(`${name}: ${error.message}`)   // the other extensions and OpenChamber itself must still work
    }
  }
}

async function waitFor(server, seconds) {
  for (let i = 0; i < seconds; i++) {
    if (await fetch(`${server}/api/guests`).then((response) => response.ok, () => false)) return
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  throw new Error(`OpenChamber did not start in ${seconds} seconds`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const server = `http://127.0.0.1:${process.env.OPENCHAMBER_PORT || 3000}`
  const data = process.env.OPENCHAMBER_DATA_DIR || join(process.env.HOME, '.config/openchamber')
  const log = (message) => console.log(`[extensions] ${message}`)
  try {
    await waitFor(server, 300)
    await setupExtensions({ server, folder: process.argv[2], state: join(data, 'workbench-extensions.json'), log })
  } catch (error) {
    log(error.message)
    process.exitCode = 1
  }
}
