/**
 * Moves the formatting of an HTML page to where the editor reads it. Pages usually keep it in
 * <style> rules and on paragraphs, while the editor only keeps inline styles, and text formatting
 * only on <span>.
 */

const SIDES = ['top', 'right', 'bottom', 'left'] as const

const KEPT = [
  'color', 'background-color', 'font-family', 'font-size', 'line-height', 'font-weight', 'font-style',
  'text-decoration', 'text-decoration-line', 'text-align', 'vertical-align', 'margin-left', 'width',
  ...SIDES.flatMap((side) => ['width', 'style', 'color'].map((part) => `border-${side}-${part}`))
]
const TEXT_PROPERTIES = ['color', 'font-family', 'font-size', 'line-height']

function readRules (css: string): CSSStyleRule[] {
  // Only a connected <style> is parsed; `media` keeps it from applying to the app
  const style = document.createElement('style')

  style.media = 'not all'
  style.textContent = css.replace(/@import[^;]*;?/gi, '')
  document.head.append(style)

  const rules = Array.from(style.sheet?.cssRules ?? [])

  style.remove()
  return rules.filter((rule): rule is CSSStyleRule => 'selectorText' in rule)
}

// Good enough to order rules: ids, then classes / attributes, then tags
function specificity (selector: string): number {
  const count = (pattern: RegExp) => selector.match(pattern)?.length ?? 0

  return count(/#[\w-]+/g) * 10_000 + count(/\.[\w-]+|\[|:(?!:)/g) * 100 + count(/(?:^|[\s>+~])[a-z]/gi)
}

function inlineRules (doc: Document) {
  const css = Array.from(doc.querySelectorAll('style'), (style) => style.textContent).join('\n')

  if (!css.trim()) return

  const matches = readRules(css)
    .flatMap((rule) => rule.selectorText.split(',').map((selector) => ({ selector: selector.trim(), style: rule.style })))
    .sort((a, b) => specificity(a.selector) - specificity(b.selector))
  const styles = new Map<HTMLElement, Map<string, string>>()

  for (const { selector, style } of matches) {
    let elements: HTMLElement[]

    try {
      elements = Array.from(doc.querySelectorAll<HTMLElement>(selector))
    } catch {
      continue
    }

    const values = KEPT.map((name) => [name, style.getPropertyValue(name)]).filter(([, value]) => value)

    for (const element of values.length ? elements : []) {
      const known = styles.get(element) ?? new Map<string, string>()

      values.forEach(([name, value]) => known.set(name, value))
      styles.set(element, known)
    }
  }

  // The element's own style attribute wins over the rules
  styles.forEach((values, element) => {
    values.forEach((value, name) => {
      if (!element.style.getPropertyValue(name)) element.style.setProperty(name, value)
    })
  })
}

// Relative sizes and variables only make sense within the page they come from
function isPortable (name: string, value: string): boolean {
  if (!value || /var\(|inherit|initial|unset|currentcolor/i.test(value)) return false
  return name !== 'font-size' || /^[\d.]+(?:pt|px)$/.test(value)
}

function wrapText (doc: Document) {
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []

  while (walker.nextNode()) texts.push(walker.currentNode as Text)

  for (const text of texts) {
    if (!text.data.trim() || text.parentElement?.closest('pre, code')) continue

    const found = new Map<string, string>()
    let onBackground = false
    let inHeading = false
    let highlight = ''

    for (let element = text.parentElement; element; element = element.parentElement) {
      const { style } = element
      const background = isPortable('background-color', style.backgroundColor)
        && style.backgroundColor !== 'transparent' && toHex(style.backgroundColor) !== '#ffffff'

      for (const name of TEXT_PROPERTIES) {
        const value = style.getPropertyValue(name)

        // Light text on a dark box would be unreadable, since the box itself is not kept
        if (name === 'color' && onBackground) continue
        // Headings have a size of their own instead of the one around them
        if (name === 'font-size' && inHeading) continue
        if (!found.has(name) && isPortable(name, value)) found.set(name, value)
      }
      if (background && element.tagName === 'SPAN' && !highlight) highlight = style.backgroundColor
      else if (background && !element.matches('td, th, mark')) {
        onBackground = true
        if (!highlight) found.delete('color')
      }
      if (/^H[1-6]$/.test(element.tagName)) inHeading = true
    }
    if (!found.size && !highlight) continue

    const span = doc.createElement('span')

    found.forEach((value, name) => span.style.setProperty(name, value))
    text.replaceWith(span)
    if (highlight) {
      const mark = doc.createElement('mark')

      mark.dataset.color = highlight
      mark.append(text)
      span.append(mark)
    } else {
      span.append(text)
    }
  }
}

function toPx (value: string): number {
  const number = parseFloat(value)

  if (/^[\d.]+pt$/.test(value)) return number * 96 / 72
  return /^[\d.]+(?:px)?$/.test(value) ? number : 0
}

const hexColors = new Map<string, string>()

// Any CSS color (name, short hex, hsl…): the browser resolves it to rgb()
function toHex (color: string): string {
  const known = hexColors.get(color)

  if (known) return known

  const probe = document.createElement('span')

  probe.style.color = color
  document.body.append(probe)

  const channels = /^rgba?\((\d+), ?(\d+), ?(\d+)/.exec(getComputedStyle(probe).color)?.slice(1)

  probe.remove()

  const hex = channels
    ? `#${channels.map((value) => Number(value).toString(16).padStart(2, '0')).join('')}`
    : '#000000'

  hexColors.set(color, hex)
  return hex
}

// "border: none" as opposed to no mention of borders
function hidesBorder (element: HTMLElement): boolean {
  return SIDES.some((side) => /^(?:none|hidden)$/.test(element.style.getPropertyValue(`border-${side}-style`))
    || /^0(?:px|pt)?$/.test(element.style.getPropertyValue(`border-${side}-width`)))
}

// `fallback` is what a side without any border of its own shows
function borderOf (element: HTMLElement, side: typeof SIDES[number], fallback = 'none'): string {
  const read = (part: string) => element.style.getPropertyValue(`border-${side}-${part}`)
  const type = read('style')

  if (!type && !read('width')) return fallback
  if (!type || type === 'none' || type === 'hidden' || /^0(?:px|pt)?$/.test(read('width'))) return 'none'

  const width = Math.max(1, Math.round(toPx(read('width')) || 1))

  return `${width}px ${['dashed', 'dotted', 'double'].includes(type) ? type : 'solid'} ${toHex(read('color'))}`
}

// Cell borders and column widths, in the form the table extensions read
function readTables (doc: Document, maxWidth: number) {
  doc.querySelectorAll('table').forEach((table) => {
    const rows = Array.from(table.rows)
    const cells = rows.flatMap((row) => Array.from(row.cells))

    // A table that says nothing about borders gets the default ones
    // <table border="1"> gives every cell borders, which its cells can change one by one
    const hasBorders = table.hasAttribute('border') && table.getAttribute('border') !== '0'
    const isStyled = cells.some((cell) => SIDES.some((side) => borderOf(cell, side) !== 'none'))

    if (isStyled || (hasBorders && cells.some(hidesBorder))) {
      const fallback = hasBorders ? '1px solid #000000' : 'none'

      cells.forEach((cell) => {
        cell.dataset.borders = SIDES.map((side) => borderOf(cell, side, fallback)).join('|')
      })
    } else if (table.getAttribute('border') === '0' || hidesBorder(table) || cells.some(hidesBorder)) {
      table.classList.add('no-border')
    }

    // With merged cells, the position in the row is not the column
    if (!rows.length || cells.some((cell) => cell.colSpan > 1 || cell.rowSpan > 1)) return

    const cols = Array.from(table.querySelectorAll<HTMLElement>(':scope > colgroup > col'))
    const sources = cols.length ? cols : Array.from(rows[0].cells)
    const widths = sources.map((source) => Math.round(toPx(source.style.width || source.getAttribute('width') || '')))

    if (!widths.every((width) => width > 0)) return

    const scale = Math.min(1, maxWidth / widths.reduce((sum, width) => sum + width, 0))

    rows.forEach((row) => Array.from(row.cells).forEach((cell, index) => {
      if (widths[index]) cell.setAttribute('colwidth', String(Math.floor(widths[index] * scale)))
    }))
  })
}

export function inlineFormatting (doc: Document, maxWidth: number) {
  inlineRules(doc)
  readTables(doc, maxWidth)
  wrapText(doc)
}

/** Images are blocks in the editor: a paragraph around one would leave an empty line before it. */
export function unwrapImages (doc: Document) {
  doc.querySelectorAll('p').forEach((paragraph) => {
    const images = paragraph.querySelectorAll('img')

    if (images.length && !paragraph.textContent?.trim()) paragraph.replaceWith(...images)
  })
}
