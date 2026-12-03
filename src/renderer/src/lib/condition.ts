import type { Condition } from '@shared/domain'

export const CONDITION_OPS: readonly { value: Condition['op']; label: string }[] = [
  { value: 'contains', label: 'contains' },
  { value: 'not-contains', label: 'does not contain' },
  { value: 'matches', label: 'matches regex' }
]

/** Error for a `when` condition, or undefined when it is usable. A `matches` value must compile as a regular expression. */
export function validateCondition(condition: Pick<Condition, 'op' | 'value'>): string | undefined {
  if (condition.value.trim() === '') return 'Enter the text to look for.'
  if (condition.op === 'matches') {
    try {
      new RegExp(condition.value, 'i')
    } catch (error) {
      return `Invalid regular expression: ${error instanceof Error ? error.message.replace(/^Invalid regular expression: /, '') : 'does not compile'}`
    }
  }
  return undefined
}

/** One-line description, e.g. `Review output contains "LGTM"`. `labelOf` maps a source id to a display name. */
export function describeCondition(condition: Condition, labelOf: (source: string) => string = (s) => s): string {
  const source = condition.source === 'previous' ? 'Previous output' : labelOf(condition.source)
  const op = CONDITION_OPS.find((o) => o.value === condition.op)?.label ?? condition.op
  return condition.op === 'matches' ? `${source} ${op} /${condition.value}/` : `${source} ${op} “${condition.value}”`
}
