import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import type { Editor } from '@tiptap/react'
import { yUndoPluginKey } from '@tiptap/y-tiptap'
import { Upload } from 'lucide-react'
import { IMPORT_ACCEPT, importFileOrAlert } from '@/utils/importFile'
import type { PageFormat } from '@/utils/docxFormatting'
import { t } from '@/i18n'

// Page format to go back to, kept with the import in the undo history
const PAGE_KEY = 'import-page'

interface ImportButtonProps {
  editor: Editor
  pageSettings: PageFormat
  /** Called with the page margins and orientation of a Word document. */
  onPageFormat: (page: PageFormat) => void
}

/** Opens a Word, Markdown, HTML or text file in place of the current document. */
export function ImportButton ({ editor, pageSettings, onPageFormat }: ImportButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)
  const pageRef = useRef(pageSettings)

  useEffect(() => { pageRef.current = pageSettings }, [pageSettings])

  // Page margins are not part of the document: undoing or redoing an import switches them along
  useEffect(() => {
    const undoManager = yUndoPluginKey.getState(editor.state)?.undoManager

    if (!undoManager) return

    const onPopped = ({ stackItem, type }: { stackItem: { meta: Map<unknown, unknown> }, type: 'undo' | 'redo' }) => {
      const page = stackItem.meta.get(PAGE_KEY) as PageFormat | undefined

      if (!page) return
      // The opposite step was just added to the other stack
      const opposite = type === 'undo' ? undoManager.redoStack : undoManager.undoStack

      opposite.at(-1)?.meta.set(PAGE_KEY, pageRef.current)
      onPageFormat(page)
    }

    undoManager.on('stack-item-popped', onPopped)
    return () => undoManager.off('stack-item-popped', onPopped)
  }, [editor, onPageFormat])

  const handleChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target
    const file = input.files?.[0]

    if (!file) return
    setImporting(true)

    const page = await importFileOrAlert(editor, file)

    if (page) {
      yUndoPluginKey.getState(editor.state)?.undoManager.undoStack.at(-1)?.meta.set(PAGE_KEY, pageRef.current)
      onPageFormat(page)
    }
    setImporting(false)
    // Lets the same file be picked again
    input.value = ''
  }

  return (
    <>
      <input ref={inputRef} type='file' accept={IMPORT_ACCEPT} className='hidden' onChange={handleChange} />
      <button
        type='button'
        onClick={() => inputRef.current?.click()}
        disabled={importing}
        title={t('import.title')}
        className='flex h-9 items-center gap-2 rounded-lg border border-[#E3E5E8] bg-white px-3 text-[13px] font-medium text-[#1B1D21] hover:bg-[#F7F8F9] disabled:opacity-60'
      >
        <Upload size={16} strokeWidth={1.75} aria-hidden='true' />
        {t('import.button')}
      </button>
    </>
  )
}
