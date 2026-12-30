import { EditorContext } from '@tiptap/react'
import { useEditorConfig } from './hooks/useEditorConfig'
import { usePageSettings } from './hooks/usePageSettings'
import { EditorToolbar } from './components/EditorToolbar'
import { EditorContentArea } from './components/EditorContentArea'
import { EditorFooter } from './components/EditorFooter'
import { DocumentOutline } from './components/DocumentOutline'
import { PageThumbnails } from './components/PageThumbnails'
import { SidePanel } from './components/SidePanel'
import { SearchBar } from './components/SearchBar'
import { RoomNotice } from './components/RoomNotice'
import { useRoomStatus } from './hooks/useRoomStatus'
import { useHistoryShortcuts } from './hooks/useHistoryShortcuts'
import { useZoom } from './hooks/useZoom'
import { useState } from 'react'
import { t } from '@/i18n'
import 'katex/dist/katex.min.css'
import 'tiptap-a4-pagination/styles.css'

export default function TiptapEditor () {
  const { editor, ydoc, provider } = useEditorConfig()
  const room = useRoomStatus(provider)

  useHistoryShortcuts(editor)

  const { pageSettings, setPageSettings } = usePageSettings()
  const { zoom, setZoom } = useZoom()
  const [scale, setScale] = useState(1)

  return (
    <EditorContext.Provider value={{ editor }}>
      <div className='flex h-screen flex-col bg-[#ECEEF1]'>
        <EditorToolbar
          editor={editor} pageSettings={pageSettings} ydoc={ydoc}
          provider={provider}
          room={room}
          onSettingsChange={setPageSettings}
        />
        <main className='flex min-h-0 flex-1'>
          <SidePanel id='pages' side='left' title={t('sidebar.pages')} width='w-48'>
            <PageThumbnails editor={editor} pageSettings={pageSettings} />
          </SidePanel>
          <div className='relative flex min-w-0 flex-1'>
            <EditorContentArea
              editor={editor}
              ydoc={ydoc}
              pageSettings={pageSettings}
              zoom={zoom}
              onZoomChange={setZoom}
              onScaleChange={setScale}
            />
            <SearchBar editor={editor} />
            <RoomNotice editor={editor} room={room} />
          </div>
          {/* Both panels and a full-size page need about 1280px */}
          <SidePanel id='outline' side='right' title={t('sidebar.outline')} width='w-60' openFrom={1280}>
            <DocumentOutline editor={editor} />
          </SidePanel>
        </main>
        <EditorFooter
          editor={editor}
          pageSettings={pageSettings}
          onSettingsChange={setPageSettings}
          zoom={zoom}
          scale={scale}
          onZoomChange={setZoom}
        />

      </div>
    </EditorContext.Provider>
  )
}
