// Builds page/index.html and service/main.js. Run with: bun run build
const build = async (options) => {
  const result = await Bun.build({ minify: true, ...options })
  if (!result.success) throw new AggregateError(result.logs, 'Build failed')
  return result.outputs[0].text()
}

// The script is a part of the page: behind a login proxy such as Cloudflare Access, the isolated frame of an extension
// requests its other files without the login cookie, and the page would stay empty.
const script = await build({ entrypoints: ['src/page.js'], format: 'iife', target: 'browser' })
const page = await Bun.file('src/page.html').text()
if (!page.includes('<!-- script -->')) throw new Error('src/page.html has no place for the script')
await Bun.write('page/index.html', page.replace('<!-- script -->', () => `<script>${script.replaceAll('</script', '<\\/script')}</script>`))
await Bun.write('service/main.js', await build({ entrypoints: ['src/service.js'], format: 'esm', target: 'node' }))
