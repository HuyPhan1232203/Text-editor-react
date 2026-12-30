/** Numbers and bullets of Word lists, worked out as Word shows them ("1.", "a)", "10.2."). */
import { attr, child, val } from './docxXml'

export interface ListLabel {
  text: string
  /** Position in the list, for the start of an ordered list. */
  number: number
  /** What separates the label from the text. */
  suffix: string
  /** Whether the editor's own lists draw this same label. */
  isNative: boolean
  /** Level properties: indents and text formatting. */
  level: Element
}

interface Num { abstractId: string, overrides: Map<number, { start?: number, level?: Element }> }

// Bullets the editor draws as its own; others, such as "-" or "+", are written as text
const ROUND_BULLETS = /^[\u2022\u25cf\u25cb\u25e6\u25aa\u25a0o\uf0b7\uf0a7\uf06f\u00b7]$/

function letters (number: number): string {
  // Word goes a…z, aa, bb, cc…
  return String.fromCharCode(97 + (number - 1) % 26).repeat(Math.floor((number - 1) / 26) + 1)
}

function roman (number: number): string {
  const symbols: Array<[number, string]> = [
    [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
    [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']
  ]
  let rest = number

  return symbols.map(([value, symbol]) => {
    const count = Math.floor(rest / value)

    rest %= value
    return symbol.repeat(count)
  }).join('')
}

function formatNumber (number: number, format: string): string {
  if (format === 'none') return ''
  if (number < 1) return String(number)
  switch (format) {
    case 'lowerLetter': return letters(number)
    case 'upperLetter': return letters(number).toUpperCase()
    case 'lowerRoman': return roman(number)
    case 'upperRoman': return roman(number).toUpperCase()
    case 'decimalZero': return String(number).padStart(2, '0')
    default: return String(number)
  }
}

export class Numbering {
  private abstracts = new Map<string, Element>()
  private nums = new Map<string, Num>()
  private counters = new Map<string, number[]>()
  private restarted = new Set<string>()

  constructor (xml: Document | null) {
    for (const element of Array.from(xml?.documentElement.children ?? [])) {
      if (element.localName === 'abstractNum') this.abstracts.set(attr(element, 'abstractNumId') ?? '', element)
      if (element.localName !== 'num') continue

      const overrides: Num['overrides'] = new Map()

      for (const override of Array.from(element.children)) {
        if (override.localName !== 'lvlOverride') continue

        const start = val(override, 'startOverride')

        overrides.set(Number(attr(override, 'ilvl')), {
          start: start === null ? undefined : Number(start),
          level: child(override, 'lvl') ?? undefined
        })
      }
      this.nums.set(attr(element, 'numId') ?? '', { abstractId: val(element, 'abstractNumId') ?? '', overrides })
    }
  }

  /** Counts the next item of this list. Call it once per paragraph, in document order. */
  next (numId: string, depth: number): ListLabel | null {
    const num = this.nums.get(numId)
    const level = num && this.level(num, depth)

    if (!num || !level) return null

    const counters = this.counters.get(num.abstractId) ?? []
    const override = num.overrides.get(depth)?.start
    const key = `${numId}:${depth}`

    this.counters.set(num.abstractId, counters)
    if (override !== undefined && !this.restarted.has(key)) {
      this.restarted.add(key)
      counters[depth] = override
    } else {
      counters[depth] = counters[depth] === undefined ? this.start(level) : counters[depth] + 1
    }
    counters.length = depth + 1

    const format = val(level, 'numFmt') ?? 'decimal'
    const pattern = val(level, 'lvlText') ?? ''
    const isBullet = format === 'bullet'
    const text = isBullet
      ? pattern
      : pattern.replace(/%(\d)/g, (_, digit: string) => {
        const index = Number(digit) - 1
        const source = this.level(num, index)

        counters[index] ??= source ? this.start(source) : 1
        return formatNumber(counters[index], child(level, 'isLgl') ? 'decimal' : val(source, 'numFmt') ?? 'decimal')
      })
    const suffix = val(level, 'suff') ?? 'tab'

    return {
      // Symbol fonts use private characters
      text: isBullet && /[\ue000-\uf8ff]/.test(text) ? '•' : text,
      number: counters[depth],
      suffix: { tab: '\t', space: ' ' }[suffix] ?? '',
      isNative: isBullet
        ? ROUND_BULLETS.test(text)
        : pattern === `%${depth + 1}.` && format === (['decimal', 'lowerLetter', 'lowerRoman'][depth] ?? ''),
      level
    }
  }

  private start (level: Element): number {
    return Number(val(level, 'start') ?? 1)
  }

  private level (num: Num, depth: number): Element | null {
    const abstract = this.abstracts.get(num.abstractId)

    return num.overrides.get(depth)?.level
      ?? Array.from(abstract?.children ?? [])
        .find((element) => element.localName === 'lvl' && Number(attr(element, 'ilvl')) === depth) ?? null
  }
}
