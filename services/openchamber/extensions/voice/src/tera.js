// The optional TeraTTSv2 voice. OpenChamber does not have this engine, so the service installs and runs it itself.
// Everything is pinned: uv and the model by checksum, the Python packages by tts/uv.lock.
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const UV_VERSION = '0.14.0'
const UV_BUILDS = {
  x64: { name: 'uv-x86_64-unknown-linux-gnu', size: 17300110, sha256: '5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9' },
  arm64: { name: 'uv-aarch64-unknown-linux-gnu', size: 16372297, sha256: '8c02faed8eca1fba99194a9ee56c4795ff78d894bb28559cc2898257d7a88fef' },
}
const RETRY_MS = 60_000
const SPEAK_TIMEOUT_MS = 120_000

/** Downloads a file and puts it in place only if it is exactly the expected one. */
export async function download(url, path, { size, sha256 }, onBytes = () => {}) {
  if ((await stat(path).catch(() => null))?.size === size) return onBytes(size)   // left from an interrupted installation
  await mkdir(dirname(path), { recursive: true })
  const part = `${path}.part`
  const hash = createHash('sha256')
  try {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
    const file = createWriteStream(part)
    const failed = new Promise((_, reject) => file.once('error', reject))
    for await (const bytes of response.body) {
      hash.update(bytes)
      onBytes(bytes.length)
      if (!file.write(bytes)) await Promise.race([new Promise((resolve) => file.once('drain', resolve)), failed])
    }
    await Promise.race([new Promise((resolve) => file.end(resolve)), failed])
    if (hash.digest('hex') !== sha256) throw new Error(`${url}: wrong checksum`)
    await rename(part, path)
  } catch (error) {
    await rm(part, { force: true })
    throw error
  }
}

function runCommand(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'pipe'] })
    let errors = ''
    child.stderr.on('data', (data) => { errors = (errors + data).slice(-2000) })
    child.on('error', reject)
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(`${command} failed: ${errors.trim()}`)))
  })
}

export async function installedVersion(assets) {
  const pins = createHash('sha256').update(UV_VERSION)
  for (const name of ['model.json', 'pyproject.toml', 'uv.lock']) pins.update(await readFile(join(assets, name)))
  return pins.digest('hex')
}

export function createTera(dataDir, assets = fileURLToPath(new URL('../tts/', import.meta.url))) {
  const root = join(dataDir, 'tera')
  const venv = join(root, 'venv')
  let installing = null
  let ready = false
  let failure = null    // { message, at } of the last installation
  let done = 0
  let total = 1
  let worker = null

  const marker = join(root, 'installed')
  const isInstalled = async (version) => await readFile(marker, 'utf8').catch(() => '') === version

  async function install() {
    const model = JSON.parse(await readFile(join(assets, 'model.json'), 'utf8'))
    const version = await installedVersion(assets)
    if (await isInstalled(version)) return

    const build = UV_BUILDS[process.arch]
    if (process.platform !== 'linux' || !build) throw new Error(`This voice does not support ${process.platform} ${process.arch}`)
    await rm(marker, { force: true })
    done = 0
    total = build.size + model.files.reduce((sum, file) => sum + file.size, 0)
    const count = (bytes) => { done += bytes }

    const archive = join(root, `uv-${UV_VERSION}.tar.gz`)
    await download(`https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${build.name}.tar.gz`, archive, build, count)
    await runCommand('tar', ['-xzf', archive, '-C', root, '--strip-components=1'])
    await chmod(join(root, 'uv'), 0o755)
    await runCommand(join(root, 'uv'), ['sync', '--frozen', '--no-config', '--project', assets], {
      UV_PROJECT_ENVIRONMENT: venv,
      UV_PYTHON_INSTALL_DIR: join(root, 'python'),
      UV_PYTHON_PREFERENCE: 'only-managed',
      UV_CACHE_DIR: join(root, 'cache'),
    })
    // A model of another version may have files of the same size, so each version has its own folder
    for (const file of model.files) await download(model.url + file.path, join(modelDir(model), file.path), file, count)
    await rm(join(root, 'cache'), { recursive: true, force: true })
    await writeFile(marker, version)
  }

  const modelDir = (model) => join(root, `model-${createHash('sha256').update(model.url).digest('hex').slice(0, 12)}`)

  /** Starts the installation if it is needed. Returns null when the voice can be used. */
  async function prepare() {
    ready ||= await isInstalled(await installedVersion(assets))
    if (ready) return null
    if (!installing && !(failure && Date.now() - failure.at < RETRY_MS)) {
      failure = null
      installing = install()
        .then(() => { ready = true })
        .catch((error) => {
          console.error('voice installation:', error)
          failure = { message: error.message, at: Date.now() }
        })
        .finally(() => { installing = null })
    }
    return { percent: Math.min(99, Math.floor(100 * done / total)), ...(failure && { error: failure.message }) }
  }

  async function startWorker(onStop) {
    const model = JSON.parse(await readFile(join(assets, 'model.json'), 'utf8'))
    const child = spawn(join(venv, 'bin', 'python'), ['-I', join(assets, 'worker.py'), modelDir(model)], {
      env: { ...process.env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' },
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    const waiting = new Map()
    const stop = (error) => {
      onStop()
      for (const { reject } of waiting.values()) reject(error)
      waiting.clear()
    }
    child.on('error', stop)
    child.on('close', (code) => stop(new Error(`The voice process stopped with code ${code}`)))
    child.stdin.on('error', () => {})   // reported by "close"
    createInterface({ input: child.stdout }).on('line', (line) => {
      const { id, error } = JSON.parse(line)
      const request = waiting.get(id)
      waiting.delete(id)
      if (error) request?.reject(new Error(error))
      else request?.resolve()
    })
    return {
      child,
      send: (message) => new Promise((resolve, reject) => {
        const id = randomUUID()
        const timer = setTimeout(() => { child.kill('SIGKILL') }, SPEAK_TIMEOUT_MS)
        const settle = (finish) => (value) => { clearTimeout(timer); finish(value) }
        waiting.set(id, { resolve: settle(resolve), reject: settle(reject) })
        child.stdin.write(`${JSON.stringify({ id, ...message })}\n`)
      }),
    }
  }
  /** Loading the model takes several seconds, so it starts before there is something to say. */
  function warm() {
    if (worker) return worker
    const mine = startWorker(() => { if (worker === mine) worker = null })
    mine.catch((error) => {
      console.error('voice process:', error)
      if (worker === mine) worker = null
    })
    worker = mine
    return mine
  }

  /** @returns {Promise<Buffer>} WAV */
  async function speak(parts, voice, guessYo) {
    const out = join(tmpdir(), `voice-${randomUUID()}.wav`)
    try {
      await (await warm()).send({ parts, voice, out, guess_yo: guessYo })
      return await readFile(out)
    } finally {
      await rm(out, { force: true })
    }
  }

  return { prepare, warm, speak, stop: () => worker?.then(({ child }) => child.kill()).catch(() => {}) }
}
