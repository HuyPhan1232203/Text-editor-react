import { useEffect } from 'react'
import type { Editor } from '@tiptap/react'

// Fields with an undo of their own: inputs, and other editable areas such as the page header
function hasOwnUndo (target: EventTarget | null, editor: Editor): boolean {
  if (!(target instanceof HTMLElement) || editor.view.dom.contains(target)) return false
  return target.isContentEditable || target.matches('input, textarea, select')
}

/**
 * Undo and redo from anywhere on the page. The editor only handles them while it has the focus, which
 * it loses on a click in the sidebar or the toolbar, and on a Mac only with Cmd, not with Ctrl.
 */
export function useHistoryShortcuts (editor: Editor | null) {
  useEffect(() => {
    if (!editor) return

    const onKeyDown = (event: KeyboardEvent) => {
      // Already handled by the editor
      if (event.defaultPrevented || event.altKey || !(event.metaKey || event.ctrlKey)) return
      if (editor.isDestroyed || hasOwnUndo(event.target, editor)) return

      const key = event.key.toLowerCase()
      const isRedo = (key === 'z' && event.shiftKey) || (key === 'y' && event.ctrlKey)

      if (key !== 'z' && !isRedo) return
      event.preventDefault()
      if (isRedo) editor.commands.redo()
      else editor.commands.undo()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [editor])
}
