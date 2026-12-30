import { Extension } from '@tiptap/core'
import type { Attribute } from '@tiptap/core'

const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)

/**
 * A number in centimetres kept in a data attribute, so it survives copy and paste exactly and the
 * margins of pasted web pages are not taken for layout. `property` is the CSS property drawing it.
 */
function lengthAttribute (name: string, property?: string): Partial<Attribute> {
  const data = `data-${kebab(name)}`

  return {
    default: null,
    parseHTML: (element: HTMLElement) => {
      const value = parseFloat(element.getAttribute(data) ?? '')

      return Number.isFinite(value) ? value : null
    },
    renderHTML: (attributes: Record<string, unknown>) => (typeof attributes[name] === 'number'
      ? { [data]: attributes[name], ...(property && { style: `${property}: ${attributes[name]}cm` }) }
      : {})
  }
}

/**
 * Layout of imported documents: indents and spacing of paragraphs and headings, and the width and
 * alignment of horizontal lines. Without these attributes, blocks look as they always did.
 */
export const BlockLayout = Extension.create({
  name: 'blockLayout',

  addGlobalAttributes () {
    return [
      {
        types: ['paragraph', 'heading'],
        attributes: {
          firstLineIndent: lengthAttribute('firstLineIndent', 'text-indent'),
          marginLeft: lengthAttribute('marginLeft', 'margin-left'),
          marginRight: lengthAttribute('marginRight', 'margin-right')
        }
      },
      {
        types: ['paragraph', 'heading', 'horizontalRule'],
        attributes: {
          marginTop: lengthAttribute('marginTop', 'margin-top'),
          marginBottom: lengthAttribute('marginBottom', 'margin-bottom')
        }
      },
      {
        types: ['horizontalRule'],
        attributes: {
          width: lengthAttribute('width', 'width'),
          align: {
            default: null,
            parseHTML: (element) => {
              const align = element.getAttribute('data-align')

              return align === 'center' || align === 'right' ? align : null
            },
            renderHTML: ({ align }) => (align === 'center' || align === 'right'
              ? { 'data-align': align, style: `margin-left: auto; margin-right: ${align === 'center' ? 'auto' : '0'}` }
              : {})
          }
        }
      }
    ]
  }
})
