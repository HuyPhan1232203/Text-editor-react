/**
 * Formatting of a Word file that mammoth leaves out: fonts, sizes, colors, highlights, alignment,
 * line spacing, indents, spacing between paragraphs, list numbers, drawn lines, image sizes, page
 * margins, and for tables the shading, borders, column widths, row heights and position.
 *
 * mammoth still builds the HTML. Before it runs, `annotateDocx` works out the effective formatting
 * (defaults, table style, paragraph style, character style, then direct formatting) and leaves
 * markers in the file that mammoth carries over: a character style per kind of run, a bookmark per
 * paragraph and table cell, and a prefix in image descriptions. `applyFormatting` then replaces
 * the markers with inline styles the editor understands.
 */
import JSZip from 'jszip'
import { Numbering } from './docxNumbering'
import type { ListLabel } from './docxNumbering'
import { attr, child, closest, create, descendants, parts, val } from './docxXml'
import { unwrapImages } from './htmlFormatting'

const RUN = 'importR'
const PARAGRAPH = 'importP'
const CELL = 'importC'
const IMAGE = 'importI'
const LINE = 'importL'

const TWIPS_PER_PX = 15
const TWIPS_PER_CM = 567
const EMU_PER_PX = 9525
const EMU_PER_CM = 360_000
// Left and right padding of a cell in the editor, plus its borders
const CELL_PADDING = 16
// Word's "single" spacing is the natural height of the font, about 1.15 times its size
const SINGLE_LINE = 1.15

// null: set back to "none" (overrides an inherited value); undefined: not specified
interface RunProps {
  font?: string
  size?: number
  color?: string | null
  highlight?: string | null
  shade?: string | null
  bold?: boolean
  italic?: boolean
  strike?: boolean
  underline?: boolean
  caps?: boolean
  vertAlign?: string
}

interface ParagraphProps {
  align?: string
  line?: number | null
  shade?: string | null
  /** Indents and spacing in twips; a hanging indent is a negative first line. */
  left?: number
  right?: number
  firstLine?: number
  before?: number
  after?: number
  /** No spacing between paragraphs of the same style. */
  contextual?: boolean
}

interface CellProps {
  fill?: string | null
  vAlign?: string
}

/** CSS border per side (top, right, bottom, left, insideH, insideV). */
type Borders = Record<string, string>

interface StyleProps {
  run: RunProps
  paragraph: ParagraphProps
  cell: CellProps
  /** Borders of the table, or of the cells for a part of a table style (header row, bands…). */
  borders: Borders
  conditions: Map<string, StyleProps>
}

interface CellFormat {
  fill: string | null
  vAlign?: string
  colwidth: number[]
  /** Value of the cell's `borders` attribute, when they are not the default ones. */
  borders: string | null
  rowHeight: number | null
  table: TableFormat
}

interface TableFormat { borderless: boolean, indent: number }

interface ParagraphFormat {
  align?: string
  /** Lengths in cm, by name of the editor attribute. */
  layout: Record<string, number>
  /** Number of the item, when it is part of an ordered list. */
  number: number | null
}

interface LineFormat { width: number, align: 'left' | 'center' | 'right' }

export interface PageFormat {
  /** Margins in mm. */
  topMargin: number
  bottomMargin: number
  leftMargin: number
  rightMargin: number
  orientation: 'landscape' | 'portrait'
}

interface ImageFormat { width: number, height: number, alt: string }

export interface DocxFormatting {
  /** The file with markers, for mammoth. */
  arrayBuffer: ArrayBuffer
  /** Style map entries that carry the run markers over. */
  styleMap: string[]
  runs: string[]
  highlights: Array<string | null>
  paragraphs: ParagraphFormat[]
  lines: LineFormat[]
  cells: CellFormat[]
  images: ImageFormat[]
  page: PageFormat | null
}

const HIGHLIGHTS: Record<string, string> = {
  yellow: '#ffff00',
  green: '#00ff00',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  blue: '#0000ff',
  red: '#ff0000',
  darkBlue: '#000080',
  darkCyan: '#008080',
  darkGreen: '#008000',
  darkMagenta: '#800080',
  darkRed: '#800000',
  darkYellow: '#808000',
  darkGray: '#808080',
  lightGray: '#c0c0c0',
  black: '#000000',
  white: '#ffffff'
}

const ALIGNMENTS: Record<string, string> = {
  left: 'left',
  start: 'left',
  center: 'center',
  right: 'right',
  end: 'right',
  both: 'justify',
  distribute: 'justify'
}

// Same values as the font picker, so that it recognizes them
const GENERIC_FONTS: Record<string, string> = {
  'Times New Roman': 'serif',
  Georgia: 'serif',
  Cambria: 'serif',
  Garamond: 'serif',
  'Courier New': 'monospace',
  Consolas: 'monospace',
  'Comic Sans MS': 'cursive',
  Impact: 'fantasy'
}

/* ---------- Reading properties ---------- */

// <w:b/> is on, <w:b w:val="0"/> is off
function toggle (parent: Element, name: string): boolean | undefined {
  const element = child(parent, name)

  if (!element) return undefined
  return !['0', 'false', 'off', 'none'].includes(attr(element, 'val') ?? '1')
}

function hexColor (value: string | null): string | null | undefined {
  if (value === null) return undefined
  return /^[0-9a-f]{6}$/i.test(value) ? `#${value.toLowerCase()}` : null
}

function readShade (parent: Element | null): string | null | undefined {
  const shade = child(parent, 'shd')

  if (!shade) return undefined
  return (attr(shade, 'val') === 'solid' ? hexColor(attr(shade, 'color')) : hexColor(attr(shade, 'fill'))) ?? null
}

// Drops the unset keys, so that spreading a style over another only changes what it specifies
function defined<T extends object> (props: T): T {
  return Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined)) as T
}

function readRun (rPr: Element | null, themeFonts: Record<string, string>): RunProps {
  if (!rPr) return {}

  const fonts = child(rPr, 'rFonts')
  const theme = attr(fonts, 'asciiTheme') ?? attr(fonts, 'hAnsiTheme')
  const size = Number(val(rPr, 'sz'))
  const highlight = val(rPr, 'highlight')
  const strike = toggle(rPr, 'strike')

  return defined<RunProps>({
    font: (theme && themeFonts[theme.slice(0, 5)]) || (attr(fonts, 'ascii') ?? attr(fonts, 'hAnsi') ?? undefined),
    size: size > 0 ? size / 2 : undefined,
    color: hexColor(val(rPr, 'color')),
    highlight: highlight === null ? undefined : HIGHLIGHTS[highlight] ?? null,
    shade: readShade(rPr),
    bold: toggle(rPr, 'b'),
    italic: toggle(rPr, 'i'),
    strike: strike ?? toggle(rPr, 'dstrike'),
    underline: toggle(rPr, 'u'),
    caps: toggle(rPr, 'caps'),
    vertAlign: val(rPr, 'vertAlign') ?? undefined
  })
}

// 14pt, the spacing Word gives to paragraphs of web pages
const AUTO_SPACING = 280

function number (value: string | null): number | undefined {
  return value !== null && Number.isFinite(Number(value)) ? Number(value) : undefined
}

function isOn (value: string | null): boolean {
  return value !== null && ['1', 'true', 'on'].includes(value)
}

function readParagraph (pPr: Element | null): ParagraphProps {
  if (!pPr) return {}

  const spacing = child(pPr, 'spacing')
  const line = Number(attr(spacing, 'line'))
  const exact = ['exact', 'atLeast'].includes(attr(spacing, 'lineRule') ?? '')
  const ind = child(pPr, 'ind')
  const hanging = number(attr(ind, 'hanging'))

  return defined<ParagraphProps>({
    align: ALIGNMENTS[val(pPr, 'jc') ?? ''],
    line: line > 0 ? (exact ? null : line / 240) : undefined,
    shade: readShade(pPr),
    left: number(attr(ind, 'left') ?? attr(ind, 'start')),
    right: number(attr(ind, 'right') ?? attr(ind, 'end')),
    firstLine: hanging === undefined ? number(attr(ind, 'firstLine')) : -hanging,
    before: isOn(attr(spacing, 'beforeAutospacing')) ? AUTO_SPACING : number(attr(spacing, 'before')),
    after: isOn(attr(spacing, 'afterAutospacing')) ? AUTO_SPACING : number(attr(spacing, 'after')),
    contextual: toggle(pPr, 'contextualSpacing')
  })
}

const NO_BORDER = 'none'
const DEFAULT_BORDER = '1px solid #000000'

function borderCss (side: Element): string {
  const type = attr(side, 'val') ?? 'nil'

  if (type === 'nil' || type === 'none') return NO_BORDER

  // Sizes are in eighths of a point
  const width = Math.max(1, Math.round((Number(attr(side, 'sz')) || 4) / 8 * 96 / 72))
  const color = hexColor(attr(side, 'color')) ?? '#000000'

  if (type === 'double') return `${Math.max(3, width)}px double ${color}`
  if (type === 'dotted') return `${width}px dotted ${color}`
  return `${width}px ${/dash/i.test(type) ? 'dashed' : 'solid'} ${color}`
}

function readBorders (borders: Element | null): Borders {
  const names: Record<string, string> = { start: 'left', end: 'right' }

  return Object.fromEntries(Array.from(borders?.children ?? [])
    .map((side) => [names[side.localName] ?? side.localName, borderCss(side)]))
}

function readCell (tcPr: Element | null): CellProps {
  const vAlign = val(tcPr, 'vAlign')

  return defined<CellProps>({
    fill: readShade(tcPr),
    vAlign: vAlign ? { top: 'top', center: 'middle', bottom: 'bottom' }[vAlign] : undefined
  })
}

/* ---------- Styles ---------- */

const NO_STYLE: StyleProps = { run: {}, paragraph: {}, cell: {}, borders: {}, conditions: new Map() }

function mergeStyles (base: StyleProps, over: StyleProps): StyleProps {
  const conditions = new Map(base.conditions)

  over.conditions.forEach((props, type) => {
    conditions.set(type, mergeStyles(conditions.get(type) ?? NO_STYLE, props))
  })
  return {
    run: { ...base.run, ...over.run },
    paragraph: { ...base.paragraph, ...over.paragraph },
    cell: { ...base.cell, ...over.cell },
    borders: { ...base.borders, ...over.borders },
    conditions
  }
}

class Styles {
  readonly defaults: StyleProps
  private elements = new Map<string, Element>()
  private defaultIds = new Map<string, string>()
  private resolved = new Map<string, StyleProps>()
  private themeFonts: Record<string, string>

  constructor (xml: Document | null, themeFonts: Record<string, string>) {
    this.themeFonts = themeFonts

    const docDefaults = child(xml?.documentElement, 'docDefaults')

    this.defaults = {
      ...NO_STYLE,
      run: this.readRun(child(child(docDefaults, 'rPrDefault'), 'rPr')),
      paragraph: readParagraph(child(child(docDefaults, 'pPrDefault'), 'pPr'))
    }
    for (const style of Array.from(xml?.documentElement.children ?? [])) {
      const id = attr(style, 'styleId')
      const type = attr(style, 'type')

      if (style.localName !== 'style' || !id || !type) continue
      this.elements.set(id, style)
      if (['1', 'true', 'on'].includes(attr(style, 'default') ?? '')) this.defaultIds.set(type, id)
    }
  }

  readRun (rPr: Element | null): RunProps {
    return readRun(rPr, this.themeFonts)
  }

  /** The style with everything it is based on; the default style of that type without an id. */
  get (id: string | null, type: string): StyleProps {
    return this.resolve(id && this.elements.has(id) ? id : this.defaultIds.get(type), new Set())
  }

  /** The list a paragraph style belongs to, if any. */
  numPr (id: string | null): Element | null {
    const seen = new Set<string>()

    for (let next = id; next && !seen.has(next); next = val(this.elements.get(next), 'basedOn')) {
      seen.add(next)

      const numPr = child(child(this.elements.get(next), 'pPr'), 'numPr')

      if (numPr) return numPr
    }
    return null
  }

  isHeading (id: string | null): boolean {
    return /^heading/i.test(val(this.elements.get(id ?? ''), 'name') ?? '')
  }

  private resolve (id: string | undefined, seen: Set<string>): StyleProps {
    const element = id ? this.elements.get(id) : undefined

    if (!id || !element || seen.has(id)) return NO_STYLE

    const known = this.resolved.get(id)

    if (known) return known
    seen.add(id)

    const merged = mergeStyles(this.resolve(val(element, 'basedOn') ?? undefined, seen), this.read(element))

    this.resolved.set(id, merged)
    return merged
  }

  private read (element: Element): StyleProps {
    const conditions = Array.from(element.children)
      .filter((node) => node.localName === 'tblStylePr')
      .map((node): [string, StyleProps] => [attr(node, 'type') ?? '', this.read(node)])

    return {
      run: this.readRun(child(element, 'rPr')),
      paragraph: readParagraph(child(element, 'pPr')),
      cell: readCell(child(element, 'tcPr')),
      borders: {
        ...readBorders(child(child(element, 'tblPr'), 'tblBorders')),
        ...readBorders(child(child(element, 'tcPr'), 'tcBorders'))
      },
      conditions: new Map(conditions)
    }
  }
}

/* ---------- Tables ---------- */

const LOOK_BITS = { firstRow: 0x20, lastRow: 0x40, firstColumn: 0x80, lastColumn: 0x100, noHBand: 0x200 }

type Sides = Record<'top' | 'right' | 'bottom' | 'left', string>

interface CellPlace { firstRow: boolean, lastRow: boolean, firstCol: boolean, lastCol: boolean }

// Borders of an area (table, header row, first column…) that fall on one of its cells: the outer
// ones at the edges of the area, the inside ones elsewhere
function bordersAt (borders: Borders, edges: CellPlace): Partial<Sides> {
  return defined<Partial<Sides>>({
    top: borders[edges.firstRow ? 'top' : 'insideH'],
    bottom: borders[edges.lastRow ? 'bottom' : 'insideH'],
    left: borders[edges.firstCol ? 'left' : 'insideV'],
    right: borders[edges.lastCol ? 'right' : 'insideV']
  })
}

function readTable (table: Element, styles: Styles, maxWidth: number) {
  const tblPr = child(table, 'tblPr')
  const style = styles.get(val(tblPr, 'tblStyle'), 'table')
  const look = child(tblPr, 'tblLook')
  const bits = parseInt(attr(look, 'val') ?? '0', 16)
  const flag = (name: keyof typeof LOOK_BITS) => {
    const value = attr(look, name)

    return value === null ? (bits & LOOK_BITS[name]) !== 0 : ['1', 'true', 'on'].includes(value)
  }

  // Column widths. A width in percent is relative to the page; wider tables are scaled down to it
  const grid = parts(child(table, 'tblGrid') ?? table, 'gridCol').map((col) => Number(attr(col, 'w')) / TWIPS_PER_PX)
  const total = grid.reduce((sum, width) => sum + width, 0)
  const hasGrid = grid.length > 0 && grid.every((width) => width > 0)
  const tblW = child(tblPr, 'tblW')
  const percent = attr(tblW, 'type') === 'pct'
    ? parseFloat(attr(tblW, 'w') ?? '') / (attr(tblW, 'w')?.endsWith('%') ? 100 : 5000)
    : 0
  const width = Math.min(maxWidth, percent > 0 ? percent * maxWidth : total)
  const widths = grid.map((column) => Math.floor(column * width / total))

  // Position: centered, right aligned or indented tables all get a left indent
  const tblInd = child(tblPr, 'tblInd')
  const free = maxWidth - width
  const position = ALIGNMENTS[val(tblPr, 'jc') ?? '']
  const indentation = attr(tblInd, 'type') === 'dxa' ? Number(attr(tblInd, 'w')) / TWIPS_PER_PX : 0
  const indent = position === 'center' ? free / 2 : position === 'right' ? free : Math.min(indentation, free)

  const tableBorders = { ...style.borders, ...readBorders(child(tblPr, 'tblBorders')) }
  const rows = parts(table, 'tr')
  const merged = new Map<number, Sides>()

  const cells = rows.flatMap((row, rowIndex) => {
    const trPr = child(row, 'trPr')
    const rowHeight = Math.round(Number(val(trPr, 'trHeight')) / TWIPS_PER_PX) || null
    let column = Number(val(trPr, 'gridBefore')) || 0
    const rowCells = parts(row, 'tc')

    return rowCells.map((cell, index) => {
      const tcPr = child(cell, 'tcPr')
      const span = Number(val(tcPr, 'gridSpan')) || 1
      const start = column

      column += span

      const place = {
        firstRow: rowIndex === 0,
        lastRow: rowIndex === rows.length - 1,
        firstCol: index === 0,
        lastCol: index === rowCells.length - 1
      }
      const wholeRow = { ...place, firstRow: true, lastRow: true }
      const wholeColumn = { ...place, firstCol: true, lastCol: true }
      const band = rowIndex - (flag('firstRow') ? 1 : 0)

      // Parts of the table style that cover this cell; later ones win, as in Word
      const areas: Array<[boolean, string, CellPlace]> = [
        [true, 'wholeTable', place],
        [!flag('noHBand') && band >= 0, band % 2 === 0 ? 'band1Horz' : 'band2Horz', wholeRow],
        [flag('lastColumn') && place.lastCol, 'lastCol', wholeColumn],
        [flag('firstColumn') && place.firstCol, 'firstCol', wholeColumn],
        [flag('lastRow') && place.lastRow, 'lastRow', wholeRow],
        [flag('firstRow') && place.firstRow, 'firstRow', wholeRow]
      ]
      const sides: Sides = {
        top: NO_BORDER, right: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, ...bordersAt(tableBorders, place)
      }
      let props = style

      for (const [applies, type, edges] of areas) {
        const area = applies ? style.conditions.get(type) : undefined

        if (!area) continue
        props = mergeStyles(props, area)
        Object.assign(sides, bordersAt(area.borders, edges))
      }

      const own = readBorders(child(tcPr, 'tcBorders'))

      for (const side of ['top', 'right', 'bottom', 'left'] as const) sides[side] = own[side] ?? sides[side]

      // A vertically merged cell ends with the bottom border of its last part
      const vMerge = child(tcPr, 'vMerge')

      if (vMerge && attr(vMerge, 'val') !== 'restart') {
        const first = merged.get(start)

        if (first) first.bottom = sides.bottom
      } else if (vMerge) {
        merged.set(start, sides)
      }

      return {
        element: cell,
        style: props,
        props: { ...props.cell, ...readCell(tcPr) },
        sides,
        rowHeight,
        colwidth: hasGrid ? widths.slice(start, start + span) : []
      }
    })
  })
  const all = cells.flatMap((cell) => Object.values(cell.sides))
  const format: TableFormat = {
    borderless: all.every((side) => side === NO_BORDER),
    indent: indent >= 2 ? Math.round(indent) : 0
  }

  return { cells, format, isDefault: format.borderless || all.every((side) => side === DEFAULT_BORDER) }
}

/* ---------- Lists, lines and page ---------- */

/**
 * Writes the label of a list item as text, for the lists the editor cannot draw: "a)", "1.1.", "-",
 * numbered headings, or labels in an indented first line.
 */
function writeLabel (paragraph: Element, label: ListLabel, keepStyle: boolean) {
  const pPr = child(paragraph, 'pPr')
  const run = create(paragraph, 'r')
  const rPr = create(run, 'rPr')

  // The label looks like the end of the paragraph, plus the formatting of the list level
  for (const source of [child(pPr, 'rPr'), child(label.level, 'rPr')]) {
    for (const property of Array.from(source?.children ?? [])) {
      // Bullets of symbol fonts are replaced with a plain character
      if (property.localName === 'rFonts' && val(label.level, 'numFmt') === 'bullet') continue
      child(rPr, property.localName)?.remove()
      rPr.append(paragraph.ownerDocument.importNode(property, true))
    }
  }
  run.append(rPr)

  const text = create(run, 't')

  text.textContent = label.text
  run.append(text)
  if (label.suffix === '\t') run.append(create(run, 'tab'))
  else text.textContent += label.suffix

  if (pPr) pPr.after(run)
  else paragraph.prepend(run)

  // From here on it is an ordinary paragraph
  child(pPr, 'numPr')?.remove()
  if (!keepStyle) child(pPr, 'pStyle')?.remove()
}

// Horizontal lines drawn as shapes, such as the one under a title
function readLines (paragraph: Element, textWidth: number): LineFormat[] {
  const found: Array<{ x: number, width: number }> = []

  for (const drawing of [...descendants(paragraph, 'anchor'), ...descendants(paragraph, 'inline')]) {
    const extent = child(drawing, 'extent')
    const isLine = descendants(drawing, 'prstGeom')
      .some((shape) => ['line', 'straightConnector1'].includes(attr(shape, 'prst') ?? ''))

    if (!isLine || Number(attr(extent, 'cy')) > EMU_PER_CM / 10) continue

    const offset = descendants(drawing, 'positionH').flatMap((position) => descendants(position, 'posOffset'))[0]

    found.push({ x: Number(offset?.textContent ?? 0) / EMU_PER_CM, width: Number(attr(extent, 'cx')) / EMU_PER_CM })
  }
  for (const line of descendants(paragraph, 'line')) {
    // A copy of the drawing above, for older versions of Word
    if (closest(line, 'Fallback')) continue

    const [x1, y1, x2, y2] = [attr(line, 'from'), attr(line, 'to')]
      .flatMap((point) => (point ?? '').split(',').map((value) => (/pt$/.test(value) ? parseFloat(value) / 72 * 2.54 : 0)))

    if (Math.abs(y2 - y1) < 0.1) found.push({ x: Math.min(x1, x2), width: Math.abs(x2 - x1) })
  }

  return found.filter(({ width }) => width > 0.5).map(({ x, width }) => {
    const center = x + width / 2
    const align = Math.abs(center - textWidth / 2) < 0.5 ? 'center' : center > textWidth * 0.6 ? 'right' : 'left'

    return { width: round(Math.min(width, textWidth)), align }
  })
}

const round = (value: number) => Math.round(value * 100) / 100

// Page of the first section
function readPage (xml: Document): PageFormat | null {
  const section = descendants(xml, 'sectPr')[0]
  const margins = child(section, 'pgMar')

  if (!margins) return null

  const mm = (name: string) => {
    const value = Math.abs(Number(attr(margins, name))) / TWIPS_PER_CM * 10

    return Math.round((Number.isFinite(value) ? value : 25.4) * 10) / 10
  }

  return {
    topMargin: mm('top'),
    bottomMargin: mm('bottom'),
    leftMargin: mm('left'),
    rightMargin: mm('right'),
    orientation: attr(child(section, 'pgSz'), 'orient') === 'landscape' ? 'landscape' : 'portrait'
  }
}

/** Width between the margins of an A4 page, in px. */
function pageTextWidth (page: PageFormat): number {
  const width = page.orientation === 'landscape' ? 297 : 210

  return (width - page.leftMargin - page.rightMargin) / 25.4 * 96
}

/* ---------- Before mammoth ---------- */

function fontFamily (name: string): string {
  const clean = name.replace(/["';{}\\]/g, '')

  // Names with digits or symbols are only valid in quotes
  return `${/^[a-z][a-z -]*$/i.test(clean) ? clean : `"${clean}"`}, ${GENERIC_FONTS[clean] ?? 'sans-serif'}`
}

function runCss (run: RunProps, line: number | null | undefined, isLink: boolean, isHeading: boolean): string {
  const css: string[] = []

  if (run.font) css.push(`font-family: ${fontFamily(run.font)}`)
  if (run.size) css.push(`font-size: ${run.size}pt`)
  // The editor styles links itself, and gives small headings a gray that Word does not have
  if (run.color && !isLink) css.push(`color: ${run.color}`)
  else if (isHeading && !isLink) css.push('color: #000000')
  if (line !== null) css.push(`line-height: ${Math.round((line ?? 1) * SINGLE_LINE * 100) / 100}`)
  return css.join('; ')
}

// Writes the effective formatting on the run, since mammoth does not look at inherited formatting
function writeRun (run: Element, props: RunProps, styleId: string, isLink: boolean) {
  let rPr = child(run, 'rPr')

  if (!rPr) {
    rPr = create(run, 'rPr')
    run.prepend(rPr)
  }
  for (const name of ['rStyle', 'b', 'i', 'strike', 'dstrike', 'u', 'caps', 'vertAlign', 'highlight']) {
    child(rPr, name)?.remove()
  }
  rPr.prepend(create(rPr, 'rStyle', styleId))
  if (props.bold) rPr.append(create(rPr, 'b'))
  if (props.italic) rPr.append(create(rPr, 'i'))
  if (props.strike) rPr.append(create(rPr, 'strike'))
  if (props.underline && !isLink) rPr.append(create(rPr, 'u', 'single'))
  if (props.vertAlign) rPr.append(create(rPr, 'vertAlign', props.vertAlign))
  if (props.caps) {
    for (const text of parts(run, 't')) text.textContent = (text.textContent ?? '').toLocaleUpperCase()
  }
}

function paragraphLayout (props: ParagraphProps, isList: boolean, isHeading: boolean): Record<string, number> {
  const layout: Record<string, number> = {
    marginTop: props.before ?? 0,
    marginBottom: props.after ?? 0
  }

  // Lists have the indent of the editor
  if (!isList) {
    Object.assign(layout, {
      marginLeft: props.left, marginRight: props.right, firstLineIndent: props.firstLine
    })
  }

  return Object.fromEntries(Object.entries(layout)
    .map(([name, twips]) => [name, round((twips ?? 0) / TWIPS_PER_CM)] as const)
    // Headings have margins in the editor, so theirs are always written, even when there are none
    .filter(([name, cm]) => Math.abs(cm) >= 0.03 || (isHeading && /Top|Bottom/.test(name))))
}

function addBookmark (paragraph: Element, name: string) {
  const start = create(paragraph, 'bookmarkStart')
  const pPr = child(paragraph, 'pPr')

  start.setAttributeNS(paragraph.namespaceURI, `${paragraph.prefix ? `${paragraph.prefix}:` : ''}name`, name)
  if (pPr) pPr.after(start)
  else paragraph.prepend(start)
}

async function readXml (zip: JSZip, path: string | undefined): Promise<Document | null> {
  const text = path ? await zip.file(path)?.async('string') : undefined

  return text ? new DOMParser().parseFromString(text, 'application/xml') : null
}

// Parts are found through the relationships: Word online names them document2.xml, styles2.xml…
async function related (zip: JSZip, from: string, type: string): Promise<string | undefined> {
  const slash = from.lastIndexOf('/') + 1
  const rels = await readXml(zip, `${from.slice(0, slash)}_rels/${from.slice(slash)}.rels`)
  const target = rels && descendants(rels, 'Relationship').find((rel) => attr(rel, 'Type')?.endsWith(`/${type}`))
  const path = target ? attr(target, 'Target') : null

  if (!path) return undefined
  return path.startsWith('/') ? path.slice(1) : from.slice(0, slash) + path
}

/**
 * `width` is the width the document goes into, in px. Without it, the document brings its own page
 * margins and gets the width between them.
 */
export async function annotateDocx (buffer: ArrayBuffer, width?: number): Promise<DocxFormatting> {
  const zip = await JSZip.loadAsync(buffer)
  const documentPath = await related(zip, '', 'officeDocument') ?? 'word/document.xml'
  const xml = await readXml(zip, documentPath)

  if (!xml) throw new Error('No document in this file')

  const theme = await readXml(zip, await related(zip, documentPath, 'theme'))
  const themeFonts: Record<string, string> = {}

  for (const name of ['major', 'minor']) {
    const font = theme && attr(child(descendants(theme, `${name}Font`)[0], 'latin'), 'typeface')

    if (font) themeFonts[name] = font
  }

  const styles = new Styles(await readXml(zip, await related(zip, documentPath, 'styles')), themeFonts)
  const result: Omit<DocxFormatting, 'arrayBuffer' | 'styleMap'> = {
    runs: [], highlights: [], paragraphs: [], lines: [], cells: [], images: [], page: readPage(xml)
  }
  const maxWidth = width ?? (result.page ? pageTextWidth(result.page) : 600)
  const numbering = new Numbering(await readXml(zip, await related(zip, documentPath, 'numbering')))

  // Line breaks in the XML are not line breaks of the text, and spaces are kept as they are
  for (const text of descendants(xml, 't')) {
    if (/[\r\n]/.test(text.textContent ?? '')) text.textContent = (text.textContent ?? '').replace(/\s*[\r\n]\s*/g, ' ')
  }

  const cellStyles = new Map<Element, StyleProps>()
  const cellWidths = new Map<Element, number>()

  for (const table of descendants(xml, 'tbl')) {
    // Outer tables come first, so the width of the cell around a nested table is known
    const outer = closest(table, 'tc')
    const available = (outer && cellWidths.get(outer)) || maxWidth
    const { cells, format, isDefault } = readTable(table, styles, available)

    for (const { element, style, props, sides, rowHeight, colwidth } of cells) {
      const paragraph = parts(element, 'p')[0]

      cellStyles.set(element, style)
      if (colwidth.length) cellWidths.set(element, colwidth.reduce((sum, width) => sum + width, 0) - CELL_PADDING)
      if (!paragraph) continue
      addBookmark(paragraph, `${CELL}${result.cells.length}`)
      result.cells.push({
        fill: props.fill ?? null,
        vAlign: props.vAlign,
        colwidth,
        borders: isDefault ? null : [sides.top, sides.right, sides.bottom, sides.left].join('|'),
        rowHeight,
        table: format
      })
    }
  }

  const runIds = new Map<string, number>()
  // Style of the paragraphs already read, since writing a label can remove it
  const styleIds = new Map<Element, string | null>()

  for (const paragraph of descendants(xml, 'p')) {
    // DrawingML text (charts, shapes) also uses <a:p>
    if (paragraph.namespaceURI !== xml.documentElement.namespaceURI) continue

    const pPr = child(paragraph, 'pPr')
    const styleId = val(pPr, 'pStyle')
    const cell = closest(paragraph, 'tc')
    const inherited = [styles.defaults, (cell && cellStyles.get(cell)) || NO_STYLE, styles.get(styleId, 'paragraph')]
      .reduce(mergeStyles)
    const isHeading = styles.isHeading(styleId)

    // The indents of the list level come after those of the style, unless the style sets the list
    const styleNumPr = styles.numPr(styleId)
    const numPr = child(pPr, 'numPr') ?? styleNumPr
    const numId = val(numPr, 'numId') ?? val(styleNumPr, 'numId')
    const label = numId && numId !== '0' ? numbering.next(numId, Number(val(numPr, 'ilvl') ?? 0)) : null
    const levelProps = label ? readParagraph(child(label.level, 'pPr')) : {}
    const paragraphProps: ParagraphProps = {
      ...(numPr === styleNumPr
        ? { ...levelProps, ...inherited.paragraph }
        : { ...inherited.paragraph, ...levelProps }),
      ...readParagraph(pPr)
    }
    const isList = label !== null && label.isNative && !isHeading && (paragraphProps.firstLine ?? 0) <= 0

    if (label && !isList) writeLabel(paragraph, label, isHeading || !styleNumPr)

    if (paragraphProps.contextual) {
      const sameStyle = (sibling: Element | null) =>
        sibling?.localName === 'p' && (styleIds.get(sibling) ?? val(child(sibling, 'pPr'), 'pStyle')) === styleId

      if (sameStyle(paragraph.previousElementSibling)) paragraphProps.before = 0
      if (sameStyle(paragraph.nextElementSibling)) paragraphProps.after = 0
    }
    styleIds.set(paragraph, styleId)

    for (const line of readLines(paragraph, maxWidth / 96 * 2.54)) {
      addBookmark(paragraph, `${LINE}${result.lines.length}`)
      result.lines.push(line)
    }

    addBookmark(paragraph, `${PARAGRAPH}${result.paragraphs.length}`)
    result.paragraphs.push({
      align: paragraphProps.align,
      layout: paragraphLayout(paragraphProps, isList, isHeading),
      number: isList ? label.number : null
    })

    for (const run of descendants(paragraph, 'r')) {
      // Text boxes hold paragraphs of their own
      if (run.namespaceURI !== paragraph.namespaceURI || closest(run, 'p') !== paragraph) continue
      if (Array.from(run.children).some((node) => /Reference$|Ref$/.test(node.localName))) continue

      const rPr = child(run, 'rPr')
      const characterStyle = val(rPr, 'rStyle')
      const props: RunProps = {
        ...inherited.run,
        ...(characterStyle ? styles.get(characterStyle, 'character').run : {}),
        ...styles.readRun(rPr)
      }
      const isLink = closest(run, 'hyperlink') !== null
      const css = runCss(props, paragraphProps.line, isLink, isHeading)
      const highlight = props.highlight ?? props.shade ?? paragraphProps.shade ?? null
      const key = `${css}|${highlight}`
      let id = runIds.get(key)

      if (id === undefined) {
        id = result.runs.length
        runIds.set(key, id)
        result.runs.push(css)
        result.highlights.push(highlight)
      }
      writeRun(run, props, `${RUN}${id}`, isLink)
    }
  }

  for (const drawing of [...descendants(xml, 'inline'), ...descendants(xml, 'anchor')]) {
    const extent = child(drawing, 'extent')
    const docPr = child(drawing, 'docPr')
    const width = Number(attr(extent, 'cx')) / EMU_PER_PX
    const height = Number(attr(extent, 'cy')) / EMU_PER_PX

    if (!docPr || !(width > 0 && height > 0)) continue

    const scale = Math.min(1, maxWidth / width)

    result.images.push({
      width: Math.round(width * scale),
      height: Math.round(height * scale),
      alt: attr(docPr, 'descr') || attr(docPr, 'title') || ''
    })
    docPr.setAttribute('descr', `${IMAGE}${result.images.length - 1}`)
  }

  zip.file(documentPath, new XMLSerializer().serializeToString(xml))

  return {
    ...result,
    arrayBuffer: await zip.generateAsync({ type: 'arraybuffer' }),
    styleMap: result.runs.map((_, id) => `r.${RUN}${id} => span.${RUN}${id}`)
  }
}

/* ---------- After mammoth ---------- */

const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li'

function markerId (value: string, marker: string): number {
  return Number(value.slice(marker.length))
}

// Text directly inside a list item has no element of its own to align
function wrapItemText (item: Element): HTMLElement {
  const paragraph = item.ownerDocument.createElement('p')

  while (item.firstChild && !(item.firstChild instanceof Element && item.firstChild.matches('ul, ol, p, table'))) {
    paragraph.append(item.firstChild)
  }
  item.prepend(paragraph)
  return paragraph
}

/** Turns the markers in mammoth's HTML into inline styles. */
export function applyFormatting (html: string, formatting: DocxFormatting): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')

  doc.querySelectorAll<HTMLElement>(`a[id^="${CELL}"]`).forEach((anchor) => {
    const format = formatting.cells[markerId(anchor.id, CELL)]
    const cell = anchor.closest<HTMLElement>('td, th')

    anchor.remove()
    if (!format || !cell) return
    if (format.fill) cell.style.backgroundColor = format.fill
    if (format.vAlign) cell.style.verticalAlign = format.vAlign
    if (format.colwidth.length) cell.setAttribute('colwidth', format.colwidth.join(','))
    if (format.borders) cell.dataset.borders = format.borders

    const row = cell.closest('tr')
    const table = cell.closest('table')

    if (row && format.rowHeight) row.dataset.height = String(format.rowHeight)
    if (table && format.table.borderless) table.classList.add('no-border')
    if (table && format.table.indent) table.style.marginLeft = `${format.table.indent}px`
  })

  doc.querySelectorAll<HTMLElement>(`a[id^="${LINE}"]`).forEach((anchor) => {
    const line = formatting.lines[markerId(anchor.id, LINE)]
    const block = anchor.closest<HTMLElement>(BLOCKS)

    anchor.remove()
    if (!line || !block || block.tagName === 'LI') return

    const rule = doc.createElement('hr')

    rule.dataset.width = String(line.width)
    rule.dataset.align = line.align
    rule.dataset.marginTop = '0.1'
    rule.dataset.marginBottom = '0'
    // The line is at the top of an empty paragraph, or below the text of its paragraph
    if (block.textContent?.trim()) block.after(rule)
    else block.before(rule)
  })

  doc.querySelectorAll<HTMLElement>(`a[id^="${PARAGRAPH}"]`).forEach((anchor) => {
    const format = formatting.paragraphs[markerId(anchor.id, PARAGRAPH)]
    const block = anchor.closest<HTMLElement>(BLOCKS)

    anchor.remove()
    if (!block || !format) return

    const list = block.parentElement

    if (list instanceof HTMLOListElement && format.number !== null && block === list.firstElementChild) {
      if (format.number !== 1) list.start = format.number
    }

    const align = format.align === 'left' ? undefined : format.align
    const layout = Object.entries(format.layout)

    if (!align && !layout.length) return

    const target = block.tagName === 'LI' ? wrapItemText(block) : block

    if (align) target.style.textAlign = align
    layout.forEach(([name, cm]) => { target.dataset[name] = String(cm) })
  })

  doc.querySelectorAll<HTMLElement>(`span[class^="${RUN}"]`).forEach((span) => {
    const id = markerId(span.className, RUN)
    const highlight = formatting.highlights[id]

    span.removeAttribute('class')
    // As an attribute, so that colors stay in the hex form the color pickers use
    span.setAttribute('style', formatting.runs[id] ?? '')
    if (!highlight) return

    const mark = doc.createElement('mark')

    mark.dataset.color = highlight
    mark.append(...span.childNodes)
    span.append(mark)
  })

  doc.querySelectorAll<HTMLImageElement>(`img[alt^="${IMAGE}"]`).forEach((img) => {
    const image = formatting.images[markerId(img.alt, IMAGE)]

    if (!image) return
    img.alt = image.alt
    img.setAttribute('width', String(image.width))
    img.setAttribute('height', String(image.height))
  })
  unwrapImages(doc)

  return doc.body.innerHTML
}
