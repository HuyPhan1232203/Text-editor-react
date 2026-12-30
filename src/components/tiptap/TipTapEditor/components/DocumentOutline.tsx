import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/react'
import { useEditorState } from '@tiptap/react'
import { ChevronRight, FileText } from 'lucide-react'
import { t } from '@/i18n'
import { buildOutline, containsPosition } from '../outlineTree'
import type { OutlineItem, OutlineNode } from '../outlineTree'

interface DocumentOutlineProps {
  editor: Editor
}

// Items shown under a heading before "… (N more)"
const VISIBLE_CHILDREN = 3

const ROW = 'min-w-0 flex-1 rounded-md py-1.5 text-left text-[13px] leading-[19px] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#2F5BEA]'
const ACTIVE = 'bg-[#E1E8FD] font-medium text-[#1F3FB0]'

/**
 * Headings of the document as a tree. The section with the cursor is open and highlighted; a click
 * on a heading jumps to it, the arrow opens or closes its section.
 */
export const DocumentOutline = memo(function DocumentOutline ({ editor }: DocumentOutlineProps) {
  const listRef = useRef<HTMLElement>(null)
  // Sections opened or closed by hand; the others follow the cursor
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  const { items, active } = useEditorState({
    editor,
    selector: ({ editor }) => {
      const items: OutlineItem[] = []
      const cursor = editor.state.selection.from
      let active = -1

      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'heading') {
          const text = node.textContent.trim()

          if (text) {
            let bold = false

            node.forEach((child) => { bold ||= child.marks.some((mark) => mark.type.name === 'bold') })
            if (pos <= cursor) active = pos
            items.push({
              level: node.attrs.level as number, text, pos, bold, centered: node.attrs.textAlign === 'center'
            })
          }
          return false
        }
        // Headings can sit inside blockquotes or table cells, but not inside text blocks
        return !node.isTextblock
      })
      return { items, active }
    }
  })
  const { title, nodes } = useMemo(() => buildOutline(items), [items])

  // Keep the current heading in view
  useEffect(() => {
    listRef.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const goTo = (pos: number) => {
    const container = editor.view.dom.closest('.editor-scroll-container')
    const target = editor.view.nodeDOM(pos)

    editor.chain().setTextSelection(pos + 1).focus(undefined, { scrollIntoView: false }).run()
    if (container && target instanceof HTMLElement) {
      const offset = target.getBoundingClientRect().top - container.getBoundingClientRect().top

      container.scrollTo({ top: container.scrollTop + offset - 48, behavior: 'smooth' })
    }
  }

  if (!items.length) {
    return <p className='px-4 py-6 text-[13px] leading-5 text-[#5F6670]'>{t('outline.empty')}</p>
  }

  // The cursor can be in a heading above the title, which has no row of its own
  const isTitleActive = title !== null && active <= title.pos

  const renderNode = (node: OutlineNode, depth: number) => {
    const { item, key, children } = node
    const hasActive = containsPosition(node, active)
    const isOpen = children.length > 0 && (toggled[key] ?? hasActive)
    // A closed section stands for the heading hidden inside it
    const isActive = item.pos === active || (hasActive && !isOpen)
    const hiddenActive = children.findIndex((child) => containsPosition(child, active)) >= VISIBLE_CHILDREN
    // Hiding a single item would take as much room as showing it
    const showAll = expanded[key] || hiddenActive || children.length <= VISIBLE_CHILDREN + 1
    const visible = showAll ? children : children.slice(0, VISIBLE_CHILDREN)

    return (
      <li key={key}>
        <div className='flex items-start gap-0.5'>
          {children.length > 0
            ? (
              <button
                type='button'
                onClick={() => setToggled({ ...toggled, [key]: !isOpen })}
                aria-expanded={isOpen}
                aria-label={t(isOpen ? 'outline.collapse' : 'outline.expand', { heading: item.text })}
                className='mt-[3px] flex h-[25px] w-5 flex-none items-center justify-center rounded text-[#5F6670] outline-none hover:bg-[#E3E6EA] hover:text-[#1B1D21] focus-visible:ring-2 focus-visible:ring-[#2F5BEA]'
              >
                <ChevronRight
                  size={14}
                  strokeWidth={2}
                  className={`transition-transform motion-reduce:transition-none ${isOpen ? 'rotate-90' : ''}`}
                  aria-hidden='true'
                />
              </button>
            )
            : depth === 0 && <span className='w-5 flex-none' />}
          <button
            type='button'
            onClick={() => {
              // Open the section again if it was closed by hand
              setToggled({ ...toggled, [key]: true })
              goTo(item.pos)
            }}
            title={item.text}
            aria-current={isActive ? 'location' : undefined}
            className={`${ROW} px-1.5 ${
              isActive
                ? ACTIVE
                : `hover:bg-[#ECEEF1] ${depth === 0 ? 'font-medium text-[#1B1D21]' : 'text-[#4A515B] hover:text-[#1B1D21]'}`
            }`}
          >
            <span className='line-clamp-2 text-pretty break-words'>{item.text}</span>
          </button>
        </div>
        {isOpen && (
          <ul className='ml-[9px] border-l border-[#DADDE1] pl-3'>
            {visible.map((child) => renderNode(child, depth + 1))}
            {!showAll && (
              <li>
                <button
                  type='button'
                  onClick={() => setExpanded({ ...expanded, [key]: true })}
                  className={`${ROW} w-full px-1.5 text-[#5F6670] hover:bg-[#ECEEF1] hover:text-[#1B1D21]`}
                >
                  {t('outline.more', { n: children.length - visible.length })}
                </button>
              </li>
            )}
          </ul>
        )}
      </li>
    )
  }

  return (
    <nav ref={listRef} aria-label={t('sidebar.outline')} className='sidebar-scroll min-h-0 flex-1 overflow-y-auto px-2 py-3'>
      {title && (
        <button
          type='button'
          onClick={() => goTo(title.pos)}
          title={title.text}
          aria-current={isTitleActive ? 'location' : undefined}
          className={`${ROW} mb-1 flex w-full items-start gap-2 px-2 ${
            isTitleActive ? ACTIVE : 'font-medium text-[#1B1D21] hover:bg-[#ECEEF1]'
          }`}
        >
          <FileText size={15} strokeWidth={1.75} className='mt-0.5 flex-none text-[#2F5BEA]' aria-hidden='true' />
          <span className='line-clamp-2 text-pretty break-words'>{title.text}</span>
        </button>
      )}
      <ul className='flex flex-col gap-0.5'>{nodes.map((node) => renderNode(node, 0))}</ul>
    </nav>
  )
})
