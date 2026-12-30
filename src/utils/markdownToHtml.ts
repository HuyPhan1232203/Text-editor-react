/**
 * Markdown (GitHub flavored) to HTML for the file import, with $inline$ and $$block$$ formulas.
 * Loaded on demand, so marked stays out of the main bundle.
 */
import { Marked } from 'marked'
import type { TokenizerAndRendererExtension } from 'marked'

function escapeAttribute (text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const blockMath: TokenizerAndRendererExtension = {
  name: 'blockMath',
  level: 'block',
  start: (src) => src.match(/^\$\$/m)?.index,
  tokenizer (src) {
    const match = /^\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(src)

    if (!match?.[1].trim()) return undefined
    return { type: 'blockMath', raw: match[0], latex: match[1].trim() }
  },
  renderer: (token) => `<div data-type="block-math" data-latex="${escapeAttribute(token.latex as string)}"></div>\n`
}

const inlineMath: TokenizerAndRendererExtension = {
  name: 'inlineMath',
  level: 'inline',
  start: (src) => src.indexOf('$'),
  tokenizer (src) {
    // Same rule as Pandoc, so that prices such as "$5 and $10" stay text
    const match = /^\$(?![\s$])((?:\\.|[^\\$\n])*?)(?<!\s)\$(?![\d$])/.exec(src)

    if (!match?.[1]) return undefined
    return { type: 'inlineMath', raw: match[0], latex: match[1] }
  },
  renderer: (token) => `<span data-type="inline-math" data-latex="${escapeAttribute(token.latex as string)}"></span>`
}

const marked = new Marked({ gfm: true, async: false, extensions: [blockMath, inlineMath] })

// YAML metadata at the top of the file (Obsidian, Jekyll, Hugo…) is not part of the text
const FRONT_MATTER = /^---[ \t]*\n(?=[\w-]+[ \t]*:)[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/

export function markdownToHtml (markdown: string): string {
  const source = markdown.replace(/\r\n?/g, '\n').replace(FRONT_MATTER, '')

  return marked.parse(source) as string
}
