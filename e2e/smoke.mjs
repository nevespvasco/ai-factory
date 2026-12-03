// End-to-end smoke test: launches the built app in Electron against a fake OpenAI-compatible
// model server and drives the real UI. Run with `npm run e2e` (needs a display or xvfb-run).
import { createServer } from 'node:http'
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron } from 'playwright-core'

const shots = process.env.E2E_SHOTS
const log = (m) => console.log(`• ${m}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const model = createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    const last = JSON.parse(body).messages.at(-1).content
    const text = last.includes('Write a pull request') ? 'PR: adds greeting' : '```ts file=src/greet.ts\nexport const greet = () => "hi"\n```'
    res.writeHead(200)
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(0, 10) } }] })}\n\n`)
    setTimeout(() => {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(10) } }] })}\n\n`)
      res.end('data: [DONE]\n\n')
    }, 150)
  })
})
await new Promise((r) => model.listen(0, '127.0.0.1', r))
const modelUrl = `http://127.0.0.1:${model.address().port}/v1`

const userData = await mkdtemp(join(tmpdir(), 'aif-e2e-'))
const project = await mkdtemp(join(tmpdir(), 'aif-e2e-proj-'))
await mkdir(join(project, 'src'))
await writeFile(join(project, 'src/index.ts'), 'export const x = 1\n')

// E2E_EXECUTABLE points at a packaged app (e.g. release/linux-unpacked/ai-factory) to test the real bundle.
const packaged = process.env.E2E_EXECUTABLE
const app = await electron.launch({
  ...(packaged ? { executablePath: packaged } : {}),
  args: [...(packaged ? [] : ['.']), `--user-data-dir=${userData}`, '--no-sandbox'],
  cwd: process.cwd()
})
const page = await app.firstWindow()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => m.type() === 'error' && errors.push(m.text() + ' @ ' + JSON.stringify(m.location())))
await page.waitForLoadState('domcontentloaded')
await page.setViewportSize({ width: 1280, height: 800 }).catch(() => {})
const shot = async (name) => shots && (await page.screenshot({ path: join(shots, `${name}.png`) }))

try {
  // 1. The bridge is real, not the mock.
  const info = await page.evaluate(() => window.factory.app.info())
  log(`app ${info.version} on ${info.platform}, secrets: ${info.secretBackend}`)
  if (!info.dataDir.startsWith(userData)) throw new Error('not using the isolated data dir')
  await shot('01-home')

  // 2. Configure the local provider through the real API, then use the real UI.
  const providers = await page.evaluate(() => window.factory.providers.list())
  const ollama = providers.find((p) => p.id === 'ollama')
  await page.evaluate((p) => window.factory.providers.save(p), { ...ollama, enabled: true, baseUrl: modelUrl, defaultModel: 'fake' })
  const claude = providers.find((p) => p.id === 'claude-cli')
  await page.evaluate((p) => window.factory.providers.save(p), { ...claude, enabled: false })
  const test = await page.evaluate(() => window.factory.providers.test('ollama'))
  if (!test.ok) throw new Error(`provider test failed: ${test.message}`)
  log(`provider test ok (${test.latencyMs}ms)`)

  const factory = await page.evaluate(() => window.factory.factories.createFromTemplate('pr-description', 'E2E factory'))
  const f2 = { ...factory, providerId: 'ollama', context: { ...factory.context, projectPath: project, include: ['src'] },
    steps: [{ ...factory.steps[0], id: 'gen', kind: 'generate', title: 'Generate', prompt: 'Make code for {{input}}\n{{files}}' }, { ...factory.steps[0], id: 'pr', title: 'PR', prompt: 'Write a pull request for {{steps.gen.output}}' }] }
  await page.evaluate((f) => window.factory.factories.save(f), f2)

  await page.reload()
  await page.waitForLoadState('domcontentloaded')
  await page.getByText('E2E factory').first().click()
  await sleep(300)
  await shot('02-factory')

  // 3. Run from the UI.
  await page.getByRole('tab', { name: /run/i }).first().click().catch(() => {})
  const box = page.locator('textarea').first()
  await box.fill('add a greeting')
  await box.press('Control+Enter')
  await page.getByText('PR: adds greeting').first().waitFor({ timeout: 15000 })
  await sleep(300)
  await shot('03-run-finished')
  log('run finished and streamed output rendered')

  // 4. Apply the proposed file through the UI.
  await page.getByText('Generate', { exact: true }).first().click()
  await sleep(400)
  await shot('03b-expanded')
  const apply = page.getByRole('button', { name: /apply/i }).first()
  await apply.click()
  const confirm = page.getByRole('button', { name: /^(apply|confirm|overwrite|create)/i }).last()
  await confirm.click().catch(() => {})
  await sleep(600)
  const written = await readFile(join(project, 'src/greet.ts'), 'utf8')
  if (!written.includes('greet')) throw new Error('artifact not written')
  log('artifact applied to project')
  await shot('04-applied')

  // 5. History records the run.
  const runs = await page.evaluate(() => window.factory.runs.list())
  if (runs.length !== 1 || runs[0].status !== 'succeeded') throw new Error(`unexpected runs ${JSON.stringify(runs)}`)
  await page.keyboard.press('Control+2')
  await sleep(400)
  await shot('05-history')
  await page.keyboard.press('Control+k')
  await sleep(300)
  await shot('06-palette')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+5')
  await sleep(400)
  await shot('07-settings')

  if (errors.length) throw new Error(`renderer errors:\n${errors.join('\n')}`)
  log('E2E OK')
} catch (error) {
  await shot('failure').catch(() => {})
  console.error(error)
  process.exitCode = 1
} finally {
  await app.close()
  model.close()
}
