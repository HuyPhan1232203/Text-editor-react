/**
 * File import: Word (.docx), Markdown, HTML and plain text. Each file becomes HTML that the editor
 * parses like a paste, so anything the document cannot hold (scripts, page layout…) is left out.
 * The Word and Markdown converters are loaded on demand.
 */
import { Extension } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { ySyncPluginKey, yUndoPluginKey } from '@tiptap/y-tiptap'
import { t } from '@/i18n'
import { chromeMap, editorYdoc } from '@/lib/page-chrome'
import type { PageFormat } from './docxFormatting'
import { inlineFormatting, unwrapImages } from './htmlFormatting'

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

type FileKind = 'docx' | 'markdown' | 'html' | 'text'

const EXTENSIONS: Record<string, FileKind> = {
  docx: 'docx',
  md: 'markdown',
  markdown: 'markdown',
  html: 'html',
  htm: 'html',
  txt: 'text'
}

/** `accept` value for the file picker. */
export const IMPORT_ACCEPT = [...Object.keys(EXTENSIONS).map((extension) => `.${extension}`), DOCX_MIME].join(',')

// Recognized by extension first, since some systems give these files an empty or generic MIME type
function importKind (file: File): FileKind | undefined {
  const extension = /\.([^.]+)$/.exec(file.name)?.[1].toLowerCase() ?? ''

  return EXTENSIONS[extension] ?? (file.type === DOCX_MIME ? 'docx' : undefined)
}

// Word styles mammoth does not map by default
const STYLE_MAP = [
  'u => u',
  'strike => s',
  "p[style-name='Title'] => h1:fresh",
  "p[style-name='Subtitle'] => h2:fresh",
  "p[style-name='Quote'] => blockquote > p:fresh",
  "p[style-name='Intense Quote'] => blockquote > p:fresh"
]

interface Converted {
  html: string
  /** Page margins and orientation, for the files that have them. */
  page?: PageFormat | null
}

async function docxToHtml (file: File, maxWidth?: number): Promise<Converted> {
  const [mammoth, { annotateDocx, applyFormatting }, buffer] = await Promise.all([
    import('mammoth'),
    import('./docxFormatting'),
    file.arrayBuffer()
  ])
  const formatting = await annotateDocx(buffer, maxWidth)
  const result = await mammoth.convertToHtml(
    { arrayBuffer: formatting.arrayBuffer },
    { styleMap: [...STYLE_MAP, ...formatting.styleMap] }
  )

  return { html: applyFormatting(result.value, formatting), page: formatting.page }
}

/** Text of a file: UTF-8, UTF-16 with a byte order mark (Windows Notepad), else Windows-1252. */
export function decodeText (buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)

  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/** One paragraph per line, as Word does with a text file. */
export function textToHtml (text: string): string {
  const container = document.createElement('div')

  for (const line of text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n')) {
    const paragraph = document.createElement('p')

    paragraph.textContent = line
    container.append(paragraph)
  }
  return container.innerHTML
}

/** Adapts the HTML of a web page or a converted Markdown file to what the editor understands. */
export function cleanHtml (html: string, maxWidth: number): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')

  inlineFormatting(doc, maxWidth)
  doc.querySelectorAll('script, style, noscript, template').forEach((element) => element.remove())

  // "- [x] task" items become checklist items
  doc.querySelectorAll<HTMLInputElement>('li > input[type="checkbox"], li > p:first-child > input[type="checkbox"]')
    .forEach((input) => {
      input.closest('li')?.setAttribute('aria-checked', String(input.hasAttribute('checked')))
      input.remove()
    })

  // The line break that ends a code block is not an empty last line
  doc.querySelectorAll('pre > code').forEach((code) => {
    const last = code.lastChild

    if (last instanceof Text) last.data = last.data.replace(/\n$/, '')
  })

  // Images stored next to the file cannot be read from here: keep their description instead
  doc.querySelectorAll('img').forEach((img) => {
    if (!/^(?:https?:|data:image\/|\/\/)/i.test(img.getAttribute('src') ?? '')) img.replaceWith(img.alt)
  })
  unwrapImages(doc)

  return doc.body.innerHTML
}

async function convertFile (file: File, kind: FileKind, editor: Editor, isInserted: boolean): Promise<Converted> {
  const maxWidth = textWidth(editor)

  // An opened Word document comes with its page margins; an inserted one goes between the current ones
  if (kind === 'docx') return docxToHtml(file, isInserted ? maxWidth : undefined)

  const text = decodeText(await file.arrayBuffer())

  if (kind === 'text') return { html: textToHtml(text) }
  if (kind === 'html') return { html: cleanHtml(text, maxWidth) }

  const { markdownToHtml } = await import('./markdownToHtml')

  return { html: cleanHtml(markdownToHtml(text), maxWidth) }
}

// Another document's header and footer do not belong to the opened one. They are cleared as a
// change the undo manager tracks, so the same Ctrl+Z that restores the content restores them too.
function clearChrome (editor: Editor) {
  const ydoc = editorYdoc(editor)
  const undoManager = yUndoPluginKey.getState(editor.state)?.undoManager

  if (!ydoc) return

  const map = chromeMap(ydoc)

  if (!map.size) return
  undoManager?.addToScope(map)
  ydoc.transact(() => map.clear(), ySyncPluginKey)
}

// Width between the page margins, in px; wider tables and images are scaled down to it
function textWidth (editor: Editor): number {
  return editor.view.dom.clientWidth || 600
}

/**
 * Replaces the document with the file (one undo step), or inserts it at `position`.
 * Returns the page format of the file when it replaced the document and has one.
 */
export async function importFile (editor: Editor, file: File, position?: number): Promise<PageFormat | null> {
  const kind = importKind(file)

  if (!kind) throw new Error(t('import.unsupported'))

  const { html, page } = await convertFile(file, kind, editor, position !== undefined)

  if (editor.isDestroyed) return null

  // Spaces and tabs matter in Word and text files; in Markdown and HTML they are collapsed
  const parseOptions = { preserveWhitespace: kind === 'docx' || (kind === 'text' ? 'full' as const : false) }

  // A step of its own in the undo history, apart from what is typed right before or after
  const undoManager = yUndoPluginKey.getState(editor.state)?.undoManager

  undoManager?.stopCapturing()
  if (position === undefined) {
    editor.commands.setContent(html, { emitUpdate: true, parseOptions })
    // On its own: in a chain, focus compares with the selection before the change and does nothing
    editor.commands.focus('start')
    clearChrome(editor)
    undoManager?.stopCapturing()
    return page ?? null
  }
  editor.chain().focus().insertContentAt(position, html, { parseOptions }).run()
  undoManager?.stopCapturing()
  return null
}

/** Imports the file and tells the user when it cannot be opened. */
export async function importFileOrAlert (editor: Editor, file: File, position?: number): Promise<PageFormat | null> {
  try {
    return await importFile(editor, file, position)
  } catch (error) {
    window.alert(t('import.failed', { error: error instanceof Error ? error.message : 'Unknown error' }))
    return null
  }
}

/** Dropping a supported file onto the page inserts it where it lands. */
export const FileDrop = Extension.create({
  name: 'fileDrop',

  addProseMirrorPlugins () {
    const editor = this.editor

    return [
      new Plugin({
        key: new PluginKey('fileDrop'),
        props: {
          handleDrop: (view, event) => {
            const file = Array.from(event.dataTransfer?.files ?? []).find(importKind)

            if (!file) return false
            event.preventDefault()

            const dropped = view.posAtCoords({ left: event.clientX, top: event.clientY })

            importFileOrAlert(editor, file, dropped?.pos ?? editor.state.selection.from)
            return true
          }
        }
      })
    ]
  }
})
