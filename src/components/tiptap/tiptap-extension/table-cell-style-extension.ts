import { TableCell, TableHeader, TableRow } from '@tiptap/extension-table'

/**
 * Cell background color and vertical alignment, stored on the cell node as inline styles
 * (so they are kept when pasting tables from Google Docs / Word and in exported HTML).
 * Set them with `setCellAttribute('backgroundColor' | 'verticalAlign', value)`.
 */
export type CellVerticalAlign = 'top' | 'middle' | 'bottom'

// "top|right|bottom|left", each "none" or a CSS border such as "1px solid #000000"
const BORDER = '(?:none|\\d+px (?:solid|dashed|dotted|double) #[0-9a-f]{6})'
const BORDERS_PATTERN = new RegExp(`^${BORDER}(?:\\|${BORDER}){3}$`)

const cellStyleAttributes = {
  // Borders that differ from the default ones, from an imported file
  borders: {
    default: null,
    parseHTML: (element: HTMLElement) => {
      const value = element.getAttribute('data-borders') ?? ''

      return BORDERS_PATTERN.test(value) ? value : null
    },
    renderHTML: (attributes: Record<string, unknown>) => {
      if (typeof attributes.borders !== 'string' || !BORDERS_PATTERN.test(attributes.borders)) return {}

      const [top, right, bottom, left] = attributes.borders.split('|')

      return {
        'data-borders': attributes.borders,
        style: `border-top: ${top}; border-right: ${right}; border-bottom: ${bottom}; border-left: ${left}`
      }
    }
  },
  backgroundColor: {
    default: null,
    parseHTML: (element: HTMLElement) => element.style.backgroundColor || null,
    renderHTML: (attributes: Record<string, unknown>) =>
      attributes.backgroundColor ? { style: `background-color: ${attributes.backgroundColor}` } : {}
  },
  verticalAlign: {
    default: null,
    parseHTML: (element: HTMLElement) => {
      const value = element.style.verticalAlign

      return value === 'top' || value === 'middle' || value === 'bottom' ? value : null
    },
    renderHTML: (attributes: Record<string, unknown>) =>
      attributes.verticalAlign ? { style: `vertical-align: ${attributes.verticalAlign}` } : {}
  }
}

export const StyledTableCell = TableCell.extend({
  addAttributes () {
    return { ...this.parent?.(), ...cellStyleAttributes }
  }
})

export const StyledTableHeader = TableHeader.extend({
  addAttributes () {
    return { ...this.parent?.(), ...cellStyleAttributes }
  }
})

/** Row with a minimum height in px, from an imported file. */
export const StyledTableRow = TableRow.extend({
  addAttributes () {
    return {
      ...this.parent?.(),
      height: {
        default: null,
        parseHTML: (element) => Number(element.getAttribute('data-height')) || null,
        renderHTML: (attributes) => (Number(attributes.height) > 0
          ? { 'data-height': attributes.height, style: `height: ${Number(attributes.height)}px` }
          : {})
      }
    }
  }
})
