import { StepSchema, newId, type Step } from '@shared/domain'
import { z } from 'zod'
import { AppError, errorMessage } from './errors'
import type { ModelProvider } from './providers/types'

const PROPOSAL = z.array(
  z.object({
    title: z.string().min(1),
    kind: z.enum(['plan', 'generate', 'review', 'refine', 'test', 'document', 'custom']).default('custom'),
    prompt: z.string().min(1),
    gate: z.enum(['none', 'before', 'after']).default('none')
  })
)

export const PLANNER_SYSTEM = `You design multi-step workflows in which AI agents help a senior software developer.
Return ONLY a JSON array (no prose, no code fences) of 2-8 steps. Each step is an object:
{"title": short imperative title, "kind": one of plan|generate|review|refine|test|document|custom, "prompt": the full prompt for that step, "gate": "none"|"before"|"after"}
Prompts may use these variables: {{input}} (the user's task), {{files}} (project code), {{memory}} (saved notes), {{previous}} (output of the previous step).
Put a human approval gate ("after") on plan steps and on any step whose result changes code.
Order steps so that planning comes first and a review step follows generation.`

/** Extract the first top-level JSON array from model output, tolerating prose and code fences. */
export function extractJsonArray(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  const candidates = [fenced?.[1], text].filter((c): c is string => !!c)
  for (const candidate of candidates) {
    const start = candidate.indexOf('[')
    if (start === -1) continue
    for (let end = candidate.lastIndexOf(']'); end > start; end = candidate.lastIndexOf(']', end - 1)) {
      try {
        return JSON.parse(candidate.slice(start, end + 1))
      } catch {
        /* try a shorter slice */
      }
    }
  }
  throw new AppError('The model did not return a list of steps. Try again or use a stronger model.', 'invalid')
}

export function proposalToSteps(raw: unknown): Step[] {
  const parsed = PROPOSAL.safeParse(raw)
  if (!parsed.success) throw new AppError('The model returned steps in an unexpected shape. Try again.', 'invalid')
  return parsed.data.slice(0, 12).map((p) =>
    StepSchema.parse({
      id: `${p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'step'}-${newId('s').slice(-4)}`,
      title: p.title,
      kind: p.kind,
      prompt: p.prompt,
      gate: p.gate
    })
  )
}

export async function breakdownGoal(
  provider: ModelProvider,
  goal: string,
  model: string | undefined,
  projectContext: string,
  signal: AbortSignal
): Promise<Step[]> {
  const prompt = `Goal:\n${goal}\n${projectContext ? `\nProject overview:\n${projectContext}\n` : ''}\nDesign the workflow.`
  let text = ''
  try {
    for await (const chunk of provider.generate({ system: PLANNER_SYSTEM, prompt, model, signal }))
      if (chunk.type === 'text') text += chunk.text
  } catch (error) {
    throw new AppError(`Could not break down the goal: ${errorMessage(error)}`, 'unknown', { cause: error })
  }
  return proposalToSteps(extractJsonArray(text))
}
