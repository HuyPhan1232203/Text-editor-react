/** Builds the tree shown in the outline from the headings of the document. */

export interface OutlineItem {
  level: number
  text: string
  pos: number
  bold: boolean
  centered: boolean
}

export interface OutlineNode {
  item: OutlineItem
  /** Stays the same while the document is edited elsewhere, unlike the position. */
  key: string
  children: OutlineNode[]
}

export interface OutlineTree {
  /** Heading that names the document, shown above the others. */
  title: OutlineItem | null
  nodes: OutlineNode[]
}

const ARTICLE = /^(?:điều|chương|phần|mục|article|chapter|section|part)\s+[\divxlc]+/i
// "1.", "10.1", "a)", "-"
const NUMBERED = /^(?:\d+[.)]|\p{L}\)|[-+*•])/u
const SUBNUMBER = /^(?:\d+\.\d|\p{L}\)|[-+*•])/u

// Imported documents often use a single level for everything: bold text and numbers then tell the
// titles from what is under them
function depthsOf (items: OutlineItem[]): number[] {
  const levels = items.map((item) => item.level)

  if (new Set(levels).size > 1 || !items.some((item) => item.bold)) return levels

  const child = items.some((item) => ARTICLE.test(item.text)) ? NUMBERED : SUBNUMBER

  return items.map((item) => (item.bold && !child.test(item.text) ? 1 : 2))
}

// Centered headings at the top (the last one names the document), or a first heading that is the
// only one of its level
function titleLength (items: OutlineItem[]): number {
  const centered = items.findIndex((item) => !item.centered)

  if (centered > 0) return centered
  return items.length > 1 && items.slice(1).every((item) => item.level > items[0].level) ? 1 : 0
}

export function buildOutline (items: OutlineItem[]): OutlineTree {
  const count = titleLength(items)
  const rest = items.slice(count)
  const depths = depthsOf(rest)
  const nodes: OutlineNode[] = []
  const parents: Array<{ depth: number, node: OutlineNode }> = []
  const seen = new Map<string, number>()

  rest.forEach((item, index) => {
    const repeated = seen.get(item.text) ?? 0
    const node: OutlineNode = { item, key: `${item.text}#${repeated}`, children: [] }

    seen.set(item.text, repeated + 1)
    while (parents.length && parents[parents.length - 1].depth >= depths[index]) parents.pop()
    ;(parents.at(-1)?.node.children ?? nodes).push(node)
    parents.push({ depth: depths[index], node })
  })

  return { title: count ? items[count - 1] : null, nodes }
}

export function containsPosition (node: OutlineNode, pos: number): boolean {
  return node.item.pos === pos || node.children.some((child) => containsPosition(child, pos))
}
