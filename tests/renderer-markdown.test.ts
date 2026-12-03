import { describe, expect, it } from 'vitest'
import { parseInline, parseMarkdown } from '../src/renderer/src/lib/markdown'

describe('parseMarkdown', () => {
  it('parses headings, paragraphs and rules', () => {
    expect(parseMarkdown('# Title\n\nSome *text*\n\n---')).toMatchObject([
      { type: 'heading', level: 1 },
      { type: 'paragraph' },
      { type: 'hr' }
    ])
  })

  it('captures the language and file of a fenced block', () => {
    const [block] = parseMarkdown('```ts file=src/example.ts\nconst a = 1\n```')
    expect(block).toEqual({ type: 'code', lang: 'ts', file: 'src/example.ts', text: 'const a = 1', closed: true })
  })

  it('keeps an unfinished fence open while streaming', () => {
    const [block] = parseMarkdown('```js\nconsole.log(1)')
    expect(block).toMatchObject({ type: 'code', closed: false, text: 'console.log(1)' })
  })

  it('does not treat markup inside code as formatting', () => {
    const [block] = parseMarkdown('```\n**bold** <b>x</b>\n```')
    expect(block).toMatchObject({ type: 'code', text: '**bold** <b>x</b>' })
  })

  it('nests lists by indentation', () => {
    const [list] = parseMarkdown('- one\n  - inner\n- two')
    expect(list).toMatchObject({ type: 'list', ordered: false })
    if (list?.type !== 'list') throw new Error('expected list')
    expect(list.items).toHaveLength(2)
    expect(list.items[0]?.children[0]).toMatchObject({ type: 'list' })
  })

  it('parses tables', () => {
    const [table] = parseMarkdown('| a | b |\n| - | - |\n| 1 | 2 |')
    expect(table).toMatchObject({ type: 'table' })
    if (table?.type !== 'table') throw new Error('expected table')
    expect(table.header).toHaveLength(2)
    expect(table.rows).toHaveLength(1)
  })
})

describe('parseInline', () => {
  it('handles code, strong, emphasis and links as text nodes', () => {
    expect(parseInline('a `b` **c** *d* [e](https://x.test)')).toEqual([
      { type: 'text', text: 'a ' },
      { type: 'code', text: 'b' },
      { type: 'text', text: ' ' },
      { type: 'strong', children: [{ type: 'text', text: 'c' }] },
      { type: 'text', text: ' ' },
      { type: 'em', children: [{ type: 'text', text: 'd' }] },
      { type: 'text', text: ' ' },
      { type: 'link', href: 'https://x.test', children: [{ type: 'text', text: 'e' }] }
    ])
  })

  it('leaves snake_case identifiers and raw HTML untouched as plain text', () => {
    expect(parseInline('snake_case_name <script>x</script>')).toEqual([{ type: 'text', text: 'snake_case_name <script>x</script>' }])
  })
})
