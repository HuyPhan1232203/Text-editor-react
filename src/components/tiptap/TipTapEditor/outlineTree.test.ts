import { describe, expect, it } from 'vitest'
import { buildOutline } from './outlineTree'
import type { OutlineItem, OutlineNode } from './outlineTree'

const item = (text: string, props: Partial<OutlineItem> = {}): OutlineItem =>
  ({ text, level: 1, pos: 0, bold: true, centered: false, ...props })
const shape = (nodes: OutlineNode[]): unknown[] =>
  nodes.map((node) => (node.children.length ? [node.item.text, shape(node.children)] : node.item.text))

describe('buildOutline', () => {
  it('nests headings by level, with a single top heading as the title', () => {
    const { title, nodes } = buildOutline([
      item('Doc'), item('A', { level: 2 }), item('A1', { level: 3 }), item('B', { level: 2 })
    ])

    expect(title?.text).toBe('Doc')
    expect(shape(nodes)).toEqual([['A', ['A1']], 'B'])
  })

  it('groups a contract that uses one level for everything', () => {
    const { title, nodes } = buildOutline([
      item('Độc lập', { centered: true }),
      item('HỢP ĐỒNG', { centered: true }),
      item('Căn cứ pháp lý:'),
      item('Căn cứ Bộ Luật', { bold: false }),
      item('Điều 5: Giá'),
      item('1. Giá hợp đồng'),
      item('Điều 10: Bảo đảm'),
      item('10.1. Bảo đảm thực hiện')
    ])

    expect(title?.text).toBe('HỢP ĐỒNG')
    expect(shape(nodes)).toEqual([
      ['Căn cứ pháp lý:', ['Căn cứ Bộ Luật']],
      ['Điều 5: Giá', ['1. Giá hợp đồng']],
      ['Điều 10: Bảo đảm', ['10.1. Bảo đảm thực hiện']]
    ])
  })

  it('keeps numbered titles at the top when nothing is above them', () => {
    const { title, nodes } = buildOutline([item('1. Intro'), item('1.1 Goal'), item('2. Plan')])

    expect(title).toBeNull()
    expect(shape(nodes)).toEqual([['1. Intro', ['1.1 Goal']], '2. Plan'])
  })

  it('leaves plain headings of one level as a flat list, with distinct keys', () => {
    const { nodes } = buildOutline([item('A', { bold: false }), item('A', { bold: false })])

    expect(shape(nodes)).toEqual(['A', 'A'])
    expect(nodes[0].key).not.toBe(nodes[1].key)
  })
})
