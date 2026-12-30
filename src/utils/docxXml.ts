/** Helpers to read and write the XML of Word files, whatever namespace prefixes they use. */

export function child (element: Element | null | undefined, name: string): Element | null {
  return Array.from(element?.children ?? []).find((node) => node.localName === name) ?? null
}

export function attr (element: Element | null | undefined, name: string): string | null {
  return Array.from(element?.attributes ?? []).find((attribute) => attribute.localName === name)?.value ?? null
}

export function val (parent: Element | null | undefined, name: string): string | null {
  return attr(child(parent, name), 'val')
}

export function descendants (root: Document | Element, name: string): Element[] {
  return Array.from(root.getElementsByTagNameNS('*', name))
}

export function closest (element: Element, name: string): Element | null {
  let current = element.parentElement

  while (current && current.localName !== name) current = current.parentElement
  return current
}

// Children of a row or table, looking through content controls
export function parts (parent: Element, name: string): Element[] {
  return Array.from(parent.children).flatMap((node) => {
    if (node.localName === name) return [node]
    if (node.localName === 'sdt') {
      const content = child(node, 'sdtContent')

      return content ? parts(content, name) : []
    }
    return []
  })
}

export function create (parent: Element, name: string, value?: string): Element {
  const prefix = parent.prefix ? `${parent.prefix}:` : ''
  const element = parent.ownerDocument.createElementNS(parent.namespaceURI, prefix + name)

  if (value !== undefined) element.setAttributeNS(parent.namespaceURI, `${prefix}val`, value)
  return element
}
