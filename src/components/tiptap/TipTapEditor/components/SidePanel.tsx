import { useState } from 'react'
import type { ReactNode } from 'react'
import { PanelLeft, PanelRight } from 'lucide-react'
import { t } from '@/i18n'

interface SidePanelProps {
  /** Remembers in this browser whether the panel is open. */
  id: string
  side: 'left' | 'right'
  title: string
  /** Width class of the open panel. */
  width: string
  /** Narrowest window where the panel starts open, in px. */
  openFrom?: number
  children: ReactNode
}

const storageKey = (id: string) => `text-editor-react:panel-${id}`

function startsOpen (id: string, openFrom: number): boolean {
  try {
    const saved = localStorage.getItem(storageKey(id))

    if (saved) return saved === 'open'
  } catch {}
  return window.innerWidth >= openFrom
}

/** Panel beside the page, with a title and a button that folds it to a narrow strip. */
export function SidePanel ({ id, side, title, width, openFrom = 0, children }: SidePanelProps) {
  const [open, setOpen] = useState(() => startsOpen(id, openFrom))
  const Icon = side === 'left' ? PanelLeft : PanelRight
  const label = t(open ? 'panel.hide' : 'panel.show', { name: title })

  const toggle = () => {
    setOpen(!open)
    try {
      localStorage.setItem(storageKey(id), open ? 'closed' : 'open')
    } catch {}
  }

  return (
    <aside
      aria-label={title}
      className={`hidden shrink-0 flex-col border-[#E3E5E8] bg-[#F7F8F9] lg:flex ${
        side === 'left' ? 'border-r' : 'border-l'
      } ${open ? width : 'w-11'}`}
    >
      <div
        className={`flex h-11 flex-none items-center ${
          open ? 'justify-between border-b border-[#E3E5E8] pl-4 pr-2' : 'justify-center'
        }`}
      >
        {open && <h2 className='text-[13px] font-semibold text-[#1B1D21]'>{title}</h2>}
        <button
          type='button'
          onClick={toggle}
          aria-expanded={open}
          aria-label={label}
          title={label}
          className='flex h-7 w-7 items-center justify-center rounded-md text-[#5F6670] outline-none hover:bg-[#E3E6EA] hover:text-[#1B1D21] focus-visible:ring-2 focus-visible:ring-[#2F5BEA]'
        >
          <Icon size={16} strokeWidth={1.75} aria-hidden='true' />
        </button>
      </div>
      {open && children}
    </aside>
  )
}
