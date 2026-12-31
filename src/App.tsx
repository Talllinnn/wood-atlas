import { useState } from 'react'
import { Header, type Tab } from './components/Header'
import { LibraryPage } from './pages/LibraryPage'
import { UploadPage } from './pages/UploadPage'
import { SimulatorPage } from './pages/SimulatorPage'
import { useApp } from './context/AppContext'

export default function App() {
  const [tab, setTab] = useState<Tab>('library')
  const { ready, initError } = useApp()

  return (
    <div className="flex min-h-full flex-col">
      <Header tab={tab} onTab={setTab} />
      <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-4">
        {!ready ? (
          <div className="flex h-96 flex-col items-center justify-center gap-3 text-stone-600">
            <div className="h-10 w-10 animate-spin rounded-full border-4 border-amber-600 border-t-transparent" />
            <p>初期データ（ダミー木材の3Dモデル）を生成しています…</p>
          </div>
        ) : initError ? (
          <div className="rounded-lg border border-red-300 bg-red-50 p-6 text-red-800">
            初期化に失敗しました: {initError}
          </div>
        ) : (
          <>
            {tab === 'library' && <LibraryPage />}
            {tab === 'upload' && <UploadPage />}
            {tab === 'simulator' && <SimulatorPage />}
          </>
        )}
      </main>
    </div>
  )
}
