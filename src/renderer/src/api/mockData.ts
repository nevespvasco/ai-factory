import type { Factory, FactoryTemplate, MemoryEntry, ProviderView, Step, TreeNode } from '@shared/domain'

/** Seed content for the in-memory mock API used by `npm run dev:ui`. */

export const MOCK_PROJECT_PATH = '/home/dev/projects/acme-api'

const FENCE = '```'

function step(id: string, partial: Partial<Step> & Pick<Step, 'title' | 'kind'>): Step {
  return { prompt: '', system: '', gate: 'none', remember: false, disabled: false, ...partial, id }
}

const PLAN_PROMPT = 'Create a short plan for this task.\n\n## Task\n{{input}}\n\n## Project\n{{files}}\n\n## Memory\n{{memory}}'
const GENERATE_PROMPT = `Implement the plan. Return each file as a fenced block like ${FENCE}ts file=src/example.ts\n\n## Task\n{{input}}\n\n## Plan\n{{steps.plan.output}}\n\n{{files}}`
const REVIEW_PROMPT = 'Review the latest implementation. Reply LGTM when nothing needs to change.\n\n{{previous}}'
const REFINE_PROMPT = 'Apply the review feedback and return the updated files.\n\n## Feedback\n{{previous}}\n\nIteration {{iteration}}'
const DOCS_PROMPT = 'Write a changelog entry for this change.\n\n{{steps.generate.output}}'

export const MOCK_TEMPLATES: FactoryTemplate[] = [
  {
    id: 'feature-build',
    name: 'Plan, build and polish a feature',
    description: 'Turns a feature request into a plan, an implementation you approve, and a review loop.',
    category: 'build',
    outline: ['Draft a plan from the task and project files', 'Generate the code and pause for your approval', 'Review and refine until the reviewer says LGTM', 'Write a changelog entry'],
    inputHint: 'Describe the feature, e.g. "Add rate limiting to the public API"',
    steps: [
      step('plan', { title: 'Plan', kind: 'plan', prompt: PLAN_PROMPT }),
      step('generate', { title: 'Implement', kind: 'generate', prompt: GENERATE_PROMPT, gate: 'after' }),
      step('polish', {
        title: 'Review and refine',
        kind: 'loop',
        maxIterations: 3,
        stopWhen: 'LGTM',
        steps: [step('review', { title: 'Review', kind: 'review', prompt: REVIEW_PROMPT }), step('refine', { title: 'Refine', kind: 'refine', prompt: REFINE_PROMPT })]
      }),
      step('docs', { title: 'Changelog', kind: 'document', prompt: DOCS_PROMPT, remember: true })
    ],
    context: { include: ['src', 'README.md'] }
  },
  {
    id: 'bug-fix',
    name: 'Diagnose and fix a bug',
    description: 'Reasons about a bug report, proposes a fix and drafts a regression test.',
    category: 'fix',
    outline: ['Diagnose the likely cause', 'Propose the smallest fix', 'Write a regression test'],
    inputHint: 'Paste the bug report or failing stack trace',
    steps: [
      step('diagnose', { title: 'Diagnose', kind: 'plan', prompt: 'Find the most likely cause.\n\n## Report\n{{input}}\n\n{{files}}' }),
      step('fix', { title: 'Fix', kind: 'generate', prompt: 'Propose the smallest fix as files.\n\n{{previous}}', gate: 'before' }),
      step('regression', { title: 'Regression test', kind: 'test', prompt: 'Write a regression test for the fix.\n\n{{previous}}' })
    ],
    context: { include: ['src'] }
  },
  {
    id: 'pr-review',
    name: 'Review a change',
    description: 'A careful reviewer pass over a diff or file set, with follow-up questions.',
    category: 'quality',
    outline: ['Summarise what changed', 'List issues by severity', 'Suggest follow-ups'],
    inputHint: 'Paste a diff or describe the change to review',
    steps: [
      step('summary', { title: 'Summarise', kind: 'custom', prompt: 'Summarise this change in five bullets.\n\n{{input}}' }),
      step('findings', { title: 'Findings', kind: 'review', prompt: 'List issues by severity.\n\n{{previous}}' })
    ]
  },
  {
    id: 'refactor',
    name: 'Refactor a module safely',
    description: 'Plans a behaviour-preserving refactor, applies it, and checks it with a review loop.',
    category: 'build',
    outline: ['Describe the current structure', 'Apply the refactor in small steps', 'Review until nothing is left to flag'],
    inputHint: 'Which module should be refactored, and why?',
    steps: [
      step('survey', { title: 'Survey', kind: 'plan', prompt: 'Describe the structure of the code to refactor.\n\n{{input}}\n\n{{files}}' }),
      step('apply', { title: 'Refactor', kind: 'generate', prompt: 'Refactor without changing behaviour.\n\n{{previous}}', gate: 'before' }),
      step('check', {
        title: 'Check',
        kind: 'loop',
        maxIterations: 2,
        stopWhen: 'LGTM',
        steps: [step('verify', { title: 'Verify', kind: 'review', prompt: 'Verify behaviour is preserved.\n\n{{previous}}' }), step('adjust', { title: 'Adjust', kind: 'refine', prompt: 'Fix what was flagged.\n\n{{previous}}' })]
      })
    ],
    context: { include: ['src'] }
  },
  {
    id: 'test-writer',
    name: 'Write tests for a module',
    description: 'Reads a module and drafts focused unit tests that match the project conventions.',
    category: 'quality',
    outline: ['Read the module and existing tests', 'Draft tests for the happy path and edge cases'],
    inputHint: 'Which file or function needs tests?',
    steps: [step('tests', { title: 'Draft tests', kind: 'test', prompt: 'Write unit tests for:\n\n{{input}}\n\n{{files}}' })],
    context: { include: ['src', 'tests'] }
  },
  {
    id: 'docs-refresh',
    name: 'Refresh documentation',
    description: 'Brings README and API docs in line with the current code.',
    category: 'docs',
    outline: ['Read the current docs and code', 'Rewrite what is outdated'],
    inputHint: 'Which docs should be updated?',
    steps: [step('docs', { title: 'Update docs', kind: 'document', prompt: 'Update the docs.\n\n{{input}}\n\n{{files}}' })],
    context: { include: ['README.md', 'docs'] }
  }
]

const NOW = Date.now()
const HOUR = 3_600_000

export function seedFactories(): Factory[] {
  const context = { projectPath: MOCK_PROJECT_PATH, include: ['src', 'README.md'], exclude: ['**/*.test.ts'], maxBytes: 60_000, includeTree: true }
  const feature = MOCK_TEMPLATES[0]
  const bug = MOCK_TEMPLATES[1]
  return [
    {
      id: 'fac_feature',
      name: 'Feature builder',
      description: 'Plan, implement with approval, then review until it is clean.',
      templateId: feature?.id,
      providerId: 'anthropic',
      model: 'claude-sonnet-4-5',
      context,
      inputHint: feature?.inputHint ?? '',
      steps: feature?.steps ?? [],
      createdAt: NOW - 9 * 24 * HOUR,
      updatedAt: NOW - 2 * HOUR,
      pinned: true
    },
    {
      id: 'fac_bug',
      name: 'Bug triage',
      description: 'Diagnose a report, approve the prompt, get a fix and a regression test.',
      templateId: bug?.id,
      context: { ...context, include: ['src'] },
      inputHint: bug?.inputHint ?? '',
      steps: bug?.steps ?? [],
      createdAt: NOW - 6 * 24 * HOUR,
      updatedAt: NOW - 30 * HOUR,
      pinned: false
    },
    {
      id: 'fac_notes',
      name: 'Release notes',
      description: 'Turn merged PR titles into customer-friendly release notes.',
      context: { include: [], exclude: [], maxBytes: 20_000, includeTree: false },
      inputHint: 'Paste the list of merged pull requests',
      steps: [step('notes', { title: 'Write release notes', kind: 'custom', prompt: 'Write friendly release notes for:\n\n{{input}}\n\nKeep it short. {{memory}}', remember: true })],
      createdAt: NOW - 3 * 24 * HOUR,
      updatedAt: NOW - 3 * 24 * HOUR,
      pinned: false
    }
  ]
}

export function seedProviders(): ProviderView[] {
  return [
    {
      id: 'anthropic',
      name: 'Anthropic API',
      kind: 'anthropic-api',
      enabled: true,
      description: 'Bring your own Anthropic key',
      baseUrl: 'https://api.anthropic.com',
      defaultModel: 'claude-sonnet-4-5',
      models: ['claude-opus-4-1', 'claude-sonnet-4-5', 'claude-haiku-4-5'],
      requiresKey: true,
      args: [],
      promptVia: 'stdin',
      timeoutSec: 900,
      builtin: true,
      hasSecret: false
    },
    {
      id: 'claude-cli',
      name: 'Claude CLI',
      kind: 'cli',
      enabled: false,
      description: 'Uses the `claude` command already signed in on this machine',
      defaultModel: '',
      models: ['sonnet', 'opus'],
      requiresKey: false,
      command: 'claude',
      args: ['-p', '--output-format', 'text'],
      modelFlag: '--model',
      promptVia: 'stdin',
      timeoutSec: 900,
      builtin: true,
      hasSecret: false
    }
  ]
}

export function seedMemory(): MemoryEntry[] {
  return [
    { id: 'mem_style', scope: 'global', title: 'Code style', text: 'TypeScript strict mode, no default exports, prefer small pure functions. Two-space indentation, single quotes, no semicolons.', pinned: true, createdAt: NOW - 20 * 24 * HOUR },
    { id: 'mem_api', scope: 'fac_feature', title: 'API conventions', text: 'All HTTP handlers live in src/routes and return { data, error }. Errors use the AppError class from src/errors.ts and never leak stack traces.', pinned: false, createdAt: NOW - 5 * 24 * HOUR },
    { id: 'mem_release', scope: 'fac_notes', title: 'Tone for release notes', text: 'Friendly, short sentences. Lead with the customer benefit. Mention breaking changes first, in bold.', pinned: false, createdAt: NOW - 2 * 24 * HOUR }
  ]
}

function file(path: string, size: number): TreeNode {
  return { name: path.slice(path.lastIndexOf('/') + 1), path, type: 'file', size }
}

function dir(path: string, children: TreeNode[]): TreeNode {
  return { name: path.slice(path.lastIndexOf('/') + 1), path, type: 'dir', children }
}

export function mockTree(projectPath: string): TreeNode {
  return {
    name: projectPath.slice(projectPath.lastIndexOf('/') + 1) || projectPath,
    path: '',
    type: 'dir',
    children: [
      dir('src', [
        file('src/index.ts', 1840),
        file('src/errors.ts', 920),
        dir('src/routes', [file('src/routes/users.ts', 3120), file('src/routes/orders.ts', 4210), file('src/routes/health.ts', 410)]),
        dir('src/lib', [file('src/lib/db.ts', 2380), file('src/lib/logger.ts', 760)])
      ]),
      dir('tests', [file('tests/users.test.ts', 2210), file('tests/orders.test.ts', 3050)]),
      dir('docs', [file('docs/architecture.md', 5200)]),
      file('README.md', 2400),
      file('package.json', 980),
      file('tsconfig.json', 420)
    ]
  }
}

export function flattenTree(node: TreeNode): TreeNode[] {
  return [node, ...(node.children ?? []).flatMap(flattenTree)]
}
