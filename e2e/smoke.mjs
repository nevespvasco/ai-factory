// End-to-end smoke test: launches the built app in Electron against a fake OpenAI-compatible
// model server and drives the real UI. Run with `npm run e2e` (needs a display or xvfb-run).
import { createServer } from 'node:http'
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { _electron as electron } from 'playwright-core'

const shots = process.env.E2E_SHOTS
const log = (m) => console.log(`• ${m}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let modelCalls = 0
const model = createServer((req, res) => {
  modelCalls++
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

  // 6. Features added after the first release, exercised through the real engine and services.
  const api = (fn, ...args) => page.evaluate(([name, a]) => name.split('.').reduce((o, k) => o[k], window.factory)(...a), [fn, args])
  const waitFor = async (what, check, ms = 15000) => {
    const end = Date.now() + ms
    for (;;) {
      const value = await check()
      if (value) return value
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
      await sleep(100)
    }
  }
  const finish = (runId) =>
    waitFor(`run ${runId} to finish`, async () => {
      const r = await api('runs.get', runId)
      return r && !['running', 'awaiting-approval'].includes(r.status) ? r : null
    })
  const saveFactory = async (name, steps, extra = {}) => {
    const made = await api('factories.createFromTemplate', 'pr-description', name)
    return api('factories.save', { ...made, providerId: 'ollama', context: { ...made.context, projectPath: project, include: [] }, steps, ...extra })
  }
  const llm = (id, prompt) => ({ ...f2.steps[0], id, title: id, kind: 'generate', prompt })

  // 6a. Git through the API: the applied file shows up as a change and can be committed.
  const git = (...a) => execFileSync('git', a, { cwd: project, stdio: 'pipe' })
  git('init', '-q')
  git('config', 'user.email', 'e2e@example.test')
  git('config', 'user.name', 'E2E')
  git('config', 'commit.gpgsign', 'false')
  const status = await api('git.status', project)
  if (!status.isRepo || !status.changes.some((c) => c.path === 'src/greet.ts')) throw new Error(`git status: ${JSON.stringify(status)}`)
  const commit = await api('git.commit', { projectPath: project, message: 'Add greeting', files: ['src/greet.ts'], runId: runs[0].id })
  const events = await api('runs.events', runs[0].id)
  if (!commit.sha || !events.some((e) => e.type === 'git.committed')) throw new Error('commit not recorded in the audit trail')
  const read = await api('project.readFile', project, 'src/greet.ts')
  if (!read.exists || !read.content.includes('greet')) throw new Error('readFile failed')
  log(`git status/commit/readFile ok (${commit.sha})`)

  // 6b. Search finds the finished run.
  const hits = await api('runs.search', 'greeting')
  if (!hits.length) throw new Error('search found nothing')
  log(`search ok (${hits.length} hits)`)

  // 6c. Command steps stop at an approval gate; allowFailure keeps the exit code in the output.
  const cmd = await saveFactory('E2E command', [
    llm('gen', 'Make code for {{input}}'),
    { ...llm('t', ''), title: 'Tests', kind: 'command', command: 'echo from-the-shell && exit 3', allowFailure: true },
    llm('after', 'Summarise {{steps.t.output}}')
  ])
  const callsBefore = modelCalls
  const { runId: cmdRun } = await api('runs.start', { factoryId: cmd.id, input: 'x' })
  await waitFor('command approval', async () => (await api('runs.get', cmdRun))?.status === 'awaiting-approval')
  const pending = (await api('runs.get', cmdRun)).stepRuns.find((s) => s.status === 'awaiting-approval')
  if (pending.kind !== 'command' || pending.command !== 'echo from-the-shell && exit 3') throw new Error(`unexpected gate ${JSON.stringify(pending)}`)
  await api('runs.resolveApproval', cmdRun, pending.path, { action: 'approve' })
  const cmdDone = await finish(cmdRun)
  const t = cmdDone.stepRuns.find((s) => s.stepId === 't')
  if (cmdDone.status !== 'succeeded' || !t.output.includes('from-the-shell') || !t.output.includes('exit code: 3') || t.exitCode !== 3)
    throw new Error(`command run: ${cmdDone.status} ${JSON.stringify(t)}`)
  if (modelCalls - callsBefore !== 2) throw new Error('expected two model calls around the command step')
  log('command step gated, approved, exit code captured')

  // 6d. A trusted factory runs the command unattended; a failing command fails the run, and resume reuses finished steps.
  const flaky = await saveFactory(
    'E2E resume',
    [llm('gen', 'Make code for {{input}}'), { ...llm('t', ''), title: 'Tests', kind: 'command', command: 'exit 1' }],
    { trustCommands: true }
  )
  const { runId: failRun } = await api('runs.start', { factoryId: flaky.id, input: 'y' })
  const failed = await finish(failRun)
  if (failed.status !== 'failed') throw new Error(`expected failed, got ${failed.status}`)
  const callsAfterFail = modelCalls
  const { runId: resumed } = await api('runs.resume', failRun)
  const resumedRun = await finish(resumed)
  if (resumedRun.trigger !== 'resume' || resumedRun.resumedFrom !== failRun) throw new Error('resume metadata missing')
  if (modelCalls !== callsAfterFail) throw new Error('resume re-ran the finished model step')
  log('resume reused the finished step without calling the model again')

  // 6e. Parallel group, condition, cost and budget.
  const ollamaNow = (await api('providers.list')).find((p) => p.id === 'ollama')
  await api('providers.save', { ...ollamaNow, pricing: { '*': { inputPerMTok: 1, outputPerMTok: 2 } } })
  const par = await saveFactory('E2E parallel', [
    { ...llm('grp', ''), title: 'Reviewers', kind: 'parallel', steps: [llm('a', 'Make code A {{input}}'), llm('b', 'Make code B {{input}}')] },
    { ...llm('skipme', 'never'), when: { source: 'previous', op: 'contains', value: 'zzz-not-present' } },
    llm('sum', 'Summarise {{previous}}')
  ])
  const parDone = await finish((await api('runs.start', { factoryId: par.id, input: 'z' })).runId)
  const states = Object.fromEntries(parDone.stepRuns.map((s) => [s.path, s.status]))
  if (parDone.status !== 'succeeded' || states['grp/a'] !== 'succeeded' || states['grp/b'] !== 'succeeded' || states.skipme !== 'skipped')
    throw new Error(`parallel run: ${parDone.status} ${JSON.stringify(states)}`)
  if (!(parDone.usage.costUsd > 0)) throw new Error(`cost missing: ${JSON.stringify(parDone.usage)}`)
  log(`parallel group and condition ok, cost $${parDone.usage.costUsd.toFixed(6)}`)
  const tight = await saveFactory('E2E budget', [llm('one', 'Make code'), llm('two', 'More code')], { budget: { maxTokens: 1 } })
  const budgetRun = await finish((await api('runs.start', { factoryId: tight.id, input: 'q' })).runId)
  if (budgetRun.status !== 'failed' || !/budget exceeded/i.test(budgetRun.error ?? '')) throw new Error(`budget: ${budgetRun.status} ${budgetRun.error}`)
  log('budget stops the run')

  // 6f. Scheduler lists schedules; doctor reports a usable provider; imports start untrusted.
  await api('factories.save', { ...flaky, schedule: { enabled: true, kind: 'daily', at: '03:30', input: 'nightly' } })
  const schedules = await api('scheduler.list')
  if (!schedules.some((x) => x.factoryId === flaky.id && x.nextRunAt > Date.now())) throw new Error(`scheduler: ${JSON.stringify(schedules)}`)
  const checks = await api('app.doctor')
  if (checks.find((c) => c.id === 'providers')?.status === 'fail') throw new Error(`doctor: ${JSON.stringify(checks)}`)
  const exported = await api('factories.exportToText', flaky.id)
  const imported = await api('factories.importFromText', exported)
  if (imported.trustCommands || imported.schedule?.enabled) throw new Error('import kept trust or schedule')
  log('scheduler, doctor and safe import ok')

  // 6g. The new UI surfaces render against the real bridge without console errors.
  await page.reload()
  await page.waitForLoadState('domcontentloaded')
  await page.getByText('E2E command').first().click()
  await sleep(400)
  await shot('08-command-factory')
  await page.keyboard.press('Control+5')
  await sleep(300)
  await page.getByText(/setup/i).first().click().catch(() => {})
  await sleep(500)
  await shot('09-setup')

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
