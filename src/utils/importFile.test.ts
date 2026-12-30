import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import type { JSONContent } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Superscript from '@tiptap/extension-superscript'
import { TextStyleKit } from '@tiptap/extension-text-style'
import { Highlight } from '@tiptap/extension-highlight'
import { TextAlign } from '@tiptap/extension-text-align'
import { Mathematics } from '@tiptap/extension-mathematics'
import { ChecklistExtensions } from '@/components/tiptap/tiptap-extension/checklist-extension'
import { BlockLayout } from '@/components/tiptap/tiptap-extension/block-layout-extension'
import { ImageWrapExtension } from '@/components/tiptap/tiptap-extension/image-wrap-extension'
import { BorderedTable } from '@/components/tiptap/tiptap-extension/table-border-extension'
import { StyledTableCell, StyledTableHeader, StyledTableRow } from '@/components/tiptap/tiptap-extension/table-cell-style-extension'
import { decodeText, importFile } from './importFile'

// The Node build of mammoth takes a Buffer instead of an ArrayBuffer
vi.mock('mammoth', async (importOriginal) => {
  const { default: mammoth } = await importOriginal<{ default: typeof import('mammoth') }>()

  return {
    convertToHtml: ({ arrayBuffer }: { arrayBuffer: ArrayBuffer }, options: object) =>
      mammoth.convertToHtml({ buffer: Buffer.from(arrayBuffer) }, options)
  }
})

let editor: Editor | null = null

function createEditor (content = ''): Editor {
  editor = new Editor({
    extensions: [
      StarterKit,
      BorderedTable,
      StyledTableRow,
      Superscript,
      StyledTableCell,
      StyledTableHeader,
      TextStyleKit,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Mathematics,
      BlockLayout,
      ...ChecklistExtensions,
      ImageWrapExtension.configure({ allowBase64: true })
    ],
    content
  })
  return editor
}

// jsdom's File has no arrayBuffer()
function fakeFile (name: string, text: string): File {
  const file = new File([text], name)

  file.arrayBuffer = async () => new TextEncoder().encode(text).buffer as ArrayBuffer
  return file
}

async function open (name: string, text: string): Promise<JSONContent[]> {
  const target = createEditor('<p>old</p>')

  await importFile(target, fakeFile(name, text))
  return target.getJSON().content ?? []
}

const types = (content: JSONContent[]) => content.map((node) => node.type)

afterEach(() => {
  editor?.destroy()
  editor = null
})

describe('Markdown', () => {
  it('replaces the document with headings, lists, tables and code', async () => {
    const content = await open('a.md', '# Title\n\none\ntwo\n\n- a\n- b\n\n| x | y |\n|---|---|\n| 1 | 2 |\n\n```js\nlet a\n\nlet b\n```\n')

    expect(types(content).slice(0, 5)).toEqual(['heading', 'paragraph', 'bulletList', 'table', 'codeBlock'])
    expect(content[1].content?.[0].text).toBe('one two')
    expect(content[4].attrs?.language).toBe('js')
    expect(content[4].content?.[0].text).toBe('let a\n\nlet b')
  })

  it.each(['- [x] done\n- [ ] todo', '- [x] done\n\n- [ ] todo'])('reads checklists: %j', async (markdown) => {
    const [list] = await open('a.md', markdown)

    expect(list.type).toBe('taskList')
    expect(list.content?.map((item) => item.attrs?.checked)).toEqual([true, false])
    expect(list.content?.[0].content?.[0].content?.[0].text?.trim()).toBe('done')
  })

  it('reads formulas but not prices', async () => {
    const content = await open('a.md', 'Area $a < b_1$ here\n\n$$\n\\frac{1}{2}\n$$\n\nFrom $5 to $10')

    expect(content[0].content?.[1]).toMatchObject({ type: 'inlineMath', attrs: { latex: 'a < b_1' } })
    expect(content[1]).toMatchObject({ type: 'blockMath', attrs: { latex: '\\frac{1}{2}' } })
    expect(content[2].content?.[0].text).toBe('From $5 to $10')
  })

  it('skips front matter, but keeps a leading divider', async () => {
    expect(types(await open('a.md', '---\r\ntitle: x\r\n---\r\n# Hi'))).toContain('heading')
    expect(editor?.getText()).not.toContain('title')
    editor?.destroy()
    expect((await open('a.md', '---\n\ntext'))[0].type).toBe('horizontalRule')
  })

  it('keeps web images and replaces local ones with their description', async () => {
    await open('a.md', '![web](https://example.com/a.png)\n\n![local](./b.png)')
    expect(editor?.getHTML()).toContain('https://example.com/a.png')
    expect(editor?.getHTML()).not.toContain('b.png')
    expect(editor?.getText()).toContain('local')
  })

  it('is inserted at a position without replacing the document', async () => {
    const target = createEditor('<p>old</p>')

    await importFile(target, fakeFile('a.MD', 'one\ntwo'), 5)
    expect(target.getText()).toContain('old')
    expect(target.getText()).toContain('one two')
  })
})

describe('HTML', () => {
  it('reads the body only', async () => {
    await open('a.html', '<html><head><title>T</title><style>p{}</style></head><body><script>x()</script><h2>Hi</h2></body></html>')
    expect(editor?.getText().trim()).toBe('Hi')
  })
})

it('keeps the formatting of <style> rules and paragraphs in HTML', async () => {
  const content = await open('a.html', '<style>p { color: #111111 } '
    + '.a { color: #ff0000; font-size: 14pt; text-align: center } .h { background-color: #ffff00 }</style>'
    + '<p class="a">red <span class="h">marked</span></p>')

  expect(content[0].attrs?.textAlign).toBe('center')
  expect(content[0].content?.[0].marks?.[0].attrs).toMatchObject({ color: 'rgb(255, 0, 0)', fontSize: '14pt' })
  expect(content[0].content?.[1].marks?.map((mark) => mark.type)).toContain('highlight')
})

interface FoundText {
  style: Record<string, unknown>
  marks: string[]
  block: Record<string, unknown>
  highlight: unknown
}

// Every text of the document with its text style, other marks and parent block
async function openFixture (name = 'formatting') {
  const target = createEditor()
  const file = new File([], 'a.docx')
  const bytes = readFileSync(`src/utils/__fixtures__/${name}.docx`)

  file.arrayBuffer = async () => new Uint8Array(bytes).buffer
  const page = await importFile(target, file)

  const find = (text: string) => {
    let found: FoundText | null = null

    target.state.doc.descendants((node, _pos, parent) => {
      if (!node.isText || !node.text?.includes(text)) return
      found = {
        style: node.marks.find((mark) => mark.type.name === 'textStyle')?.attrs ?? {},
        marks: node.marks.map((mark) => mark.type.name),
        block: parent?.attrs ?? {},
        highlight: node.marks.find((mark) => mark.type.name === 'highlight')?.attrs.color
      }
    })
    if (!found) throw new Error(`${text} not found`)
    return found as FoundText
  }

  return { target, find, page }
}

describe('HTML page formatting', () => {
  const styleOf = (block: JSONContent) => block.content?.[0].marks?.find((mark) => mark.type === 'textStyle')?.attrs

  it.each([
    '<body style="color: #ff0000; font-size: 18pt"><h1>T</h1><p>a</p></body>',
    '<style>body { color: #ff0000; font-size: 18pt }</style><body><h1>T</h1><p>a</p></body>'
  ])('applies the text style of the body: %s', async (html) => {
    const [heading, paragraph] = await open('a.html', html)

    expect(styleOf(paragraph)).toMatchObject({ color: 'rgb(255, 0, 0)', fontSize: '18pt' })
    // Headings have a size of their own
    expect(styleOf(heading)?.color).toBe('rgb(255, 0, 0)')
    expect(styleOf(heading)?.fontSize).toBeFalsy()
  })

  it('leaves out the text color of a dark page, but not of a white one', async () => {
    const [dark] = await open('a.html', '<body style="background-color: #000000; color: #ffffff"><p>a</p></body>')

    expect(styleOf(dark)?.color).toBeFalsy()
    editor?.destroy()

    const [white] = await open('a.html', '<body style="background-color: #ffffff; color: #333333"><p>a</p></body>')

    expect(styleOf(white)?.color).toBe('rgb(51, 51, 51)')
  })
})

describe('HTML table borders', () => {
  const borders = (table: JSONContent) => table.content?.[0].content?.map((cell) => cell.attrs?.borders)

  // Only the width: jsdom drops "none" from border styles, so "border: none" needs a real browser
  it('hides them for cells with an explicit zero border', async () => {
    const [table] = await open('a.html', '<style>td { border-top-width: 0px }</style><table><tr><td>a</td></tr></table>')

    expect(table.attrs?.hideBorders).toBe(true)
  })

  it.each(['border="0"', 'style="border-top-width: 0px"'])('hides them for <table %s>', async (attribute) => {
    const [table] = await open('a.html', `<table ${attribute}><tr><td>a</td></tr></table>`)

    expect(table.attrs?.hideBorders).toBe(true)
  })

  it('keeps those of <table border="1"> around cells with their own', async () => {
    const [table] = await open('a.html', '<table border="1"><tr><td style="border-top-width: 0px">a</td>'
      + '<td style="border: 2px solid #ff0000">b</td><td>c</td></tr></table>')
    const line = '1px solid #000000'

    expect(table.attrs?.hideBorders).toBe(false)
    expect(borders(table)).toEqual([
      ['none', line, line, line].join('|'),
      Array(4).fill('2px solid #ff0000').join('|'),
      Array(4).fill(line).join('|')
    ])
  })

  it('uses the default ones when the file says nothing', async () => {
    const [table] = await open('a.html', '<table><tr><td>a</td></tr></table>')

    expect(table.attrs?.hideBorders).toBe(false)
    expect(borders(table)).toEqual([null])
  })

  it.each(['red', '#f00', '#FF0000', 'rgb(255, 0, 0)'])('keeps the color %s', async (color) => {
    const [table] = await open('a.html', `<table><tr><td style="border: 2px solid ${color}">a</td></tr></table>`)

    expect(borders(table)).toEqual([Array(4).fill('2px solid #ff0000').join('|')])
  })
})

describe('Word', () => {
  it('keeps direct and inherited text formatting', async () => {
    const { find } = await openFixture()

    expect(find('CENTERRED')).toMatchObject({
      style: { color: '#c00000', fontSize: '16pt' },
      block: { textAlign: 'center' }
    })
    expect(find('CENTERRED').marks).toContain('bold')
    expect(find('INHERITED')).toMatchObject({
      style: { fontFamily: 'Times New Roman, serif', fontSize: '13pt', lineHeight: '1.73' },
      block: { textAlign: 'justify' }
    })
    expect(find('HILITE').highlight).toBe('#ffff00')
    expect(find('ARIAL').style.fontFamily).toBe('Arial, sans-serif')
    expect(find('ALIGNEDITEM').block.textAlign).toBe('right')
    expect(find('ALLCAPS')).toBeTruthy()
    expect(find('x2').marks).toContain('superscript')
  })

  it('keeps the structure', async () => {
    const { target } = await openFixture()

    expect(types(target.getJSON().content ?? []).slice(0, 7))
      .toEqual(['paragraph', 'heading', 'paragraph', 'bulletList', 'orderedList', 'table', 'image'])
    expect(target.getHTML()).not.toMatch(/import[RPCI]\d/)
  })

  it('keeps table shading, borders and widths, and the image size', async () => {
    const { target, find } = await openFixture()
    const content: JSONContent[] = target.getJSON().content ?? []
    const tables = content.filter((node) => node.type === 'table')
    const cell = (table: number, row: number) => tables[table].content?.[row].content?.[0].attrs
    const image = content.find((node) => node.type === 'image')

    expect(cell(0, 0)?.backgroundColor).toBe('rgb(221, 235, 247)')
    expect(cell(0, 0)?.colwidth).toEqual([277])
    expect(cell(0, 1)).toMatchObject({ colspan: 2, colwidth: [277, 277] })
    expect(tables.map((table) => table.attrs?.hideBorders)).toEqual([false, true, false])
    // From the table style: colored header row with white text
    expect(cell(2, 0)?.backgroundColor).toBe('rgb(79, 129, 189)')
    expect(find('S0').style.color).toBe('#ffffff')
    expect(Number(image?.attrs?.width)).toBe(151)
  })
})

describe('Word layout', () => {
  async function openLayout () {
    const { target, page } = await openFixture('layout')
    const blocks = target.getJSON().content as JSONContent[]
    const text = (block: JSONContent): string => block.text ?? (block.content ?? []).map(text).join('')

    const block = (start: string) => blocks.find((node) => text(node).startsWith(start))

    return { target, page, blocks, texts: blocks.map(text), block }
  }

  it('keeps indents, spacing, and the page margins', async () => {
    const { page, block } = await openLayout()

    expect(block('INDENTED')?.attrs).toMatchObject({ firstLineIndent: 1.27, marginLeft: 0.5, marginTop: 0.21 })
    // No spacing in Word replaces the margins headings have in the editor
    expect(block('HEAD')?.attrs).toMatchObject({ marginTop: 0, marginBottom: 0 })
    expect(page).toMatchObject({ leftMargin: 30, rightMargin: 20, topMargin: 20, orientation: 'portrait' })
  })

  it('keeps repeated spaces and tabs', async () => {
    const { texts } = await openLayout()

    expect(texts).toContain('SPACES     wide\ttab')
  })

  it('turns a drawn line into a horizontal rule', async () => {
    const { blocks } = await openLayout()

    expect(blocks.find((block) => block.type === 'horizontalRule')?.attrs).toMatchObject({ width: 6, align: 'center' })
  })

  it('keeps the numbers of lists', async () => {
    const { blocks, texts } = await openLayout()

    // Interrupted lists go on, with the numbers of the editor
    expect(blocks.filter((block) => block.type === 'orderedList').map((list) => list.attrs?.start)).toEqual([3, 4])
    // Labels the editor cannot draw are written as text
    expect(texts).toEqual(expect.arrayContaining(['4.1. fourone', 'a) letter a', 'b) letter b']))
  })

  it('puts the cursor at the start', async () => {
    const { target } = await openLayout()

    expect(target.state.selection.from).toBe(1)
  })
})

describe('Word tables', () => {
  // The table whose first cell starts with `text`, with its cells by row
  async function openTable (text: string) {
    const { target } = await openFixture('tables')
    let table: JSONContent | null = null

    target.state.doc.descendants((node) => {
      if (node.type.name === 'table' && node.textContent.startsWith(text)) table = node.toJSON() as JSONContent
    })
    if (!table) throw new Error(`${text} not found`)

    const found = table as JSONContent
    const rows = found.content ?? []

    return { table: found, rows, cell: (row: number, index: number) => rows[row].content?.[index].attrs ?? {} }
  }

  const BLACK = '1px solid #000000'

  it('keeps the borders of each cell', async () => {
    const { table, cell } = await openTable('BORDERS')

    expect(table.attrs?.hideBorders).toBe(false)
    expect(cell(0, 0).borders).toBe('none|none|2px solid #ff0000|none')
    expect(cell(0, 1).borders).toBe('none|none|none|none')
    expect(cell(1, 0).borders).toBe('3px double #0000ff|none|none|none')
  })

  it('leaves default borders to the editor', async () => {
    const { cell } = await openTable('MERGED')

    expect(cell(0, 0).borders).toBeNull()
  })

  it('keeps merged cells, column widths and row heights', async () => {
    const { rows, cell } = await openTable('MERGED')

    expect(cell(0, 0)).toMatchObject({ rowspan: 2, colwidth: [75], verticalAlign: 'middle' })
    expect(cell(0, 1)).toMatchObject({ colspan: 2, colwidth: [151, 302] })
    expect(cell(1, 0).colwidth).toEqual([151])
    expect(rows[2].attrs?.height).toBe(76)
  })

  it('keeps the position and the percentage width', async () => {
    const { table, cell } = await openTable('CENTER')

    expect(cell(0, 0).colwidth).toEqual([160])
    expect(table.attrs?.indent).toBe('161px')
  })

  it('keeps nested tables within their cell', async () => {
    const outer = await openTable('OUTER')
    const inner = await openTable('INNER')

    expect(JSON.stringify(outer.table)).toContain('INNER')
    expect(inner.cell(0, 0).colwidth[0] + inner.cell(0, 1).colwidth[0]).toBeLessThan(outer.cell(0, 0).colwidth[0])
  })

  it('reads borders inside and around the table separately', async () => {
    const { cell } = await openTable('FRAME')

    expect(cell(0, 0).borders).toBe(`${BLACK}|none|none|${BLACK}`)
    expect(cell(1, 1).borders).toBe(`none|${BLACK}|${BLACK}|none`)
  })
})

describe('plain text', () => {
  it('keeps lines, spaces and markup characters as they are', async () => {
    const content = await open('a.txt', 'a  <b>\r\n\r\n\tc\r\n')

    expect(content.slice(0, 3).map((node) => node.content?.[0].text)).toEqual(['a  <b>', undefined, '\tc'])
  })

  it('decodes UTF-8, UTF-16 and Windows-1252', () => {
    expect(decodeText(new TextEncoder().encode('Việt').buffer as ArrayBuffer)).toBe('Việt')
    expect(decodeText(new Uint8Array([0xFF, 0xFE, 0x41, 0x00]).buffer)).toBe('A')
    expect(decodeText(new Uint8Array([0x63, 0xE9]).buffer)).toBe('cé')
  })
})

it('rejects other files and leaves the document alone', async () => {
  const target = createEditor('<p>old</p>')

  await expect(importFile(target, fakeFile('a.pdf', 'x'))).rejects.toThrow()
  expect(target.getText()).toBe('old')
})
