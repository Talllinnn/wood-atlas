import { useState } from 'react'
import { BookOpen, ClipboardList, Globe, Ruler, TreePine, UploadCloud } from 'lucide-react'
import { useApp } from '../context/AppContext'
import { PublishModal } from './PublishModal'

export type Tab = 'library' | 'upload' | 'simulator'

const TABS: { id: Tab; label: string; icon: typeof BookOpen; badge?: string }[] = [
  { id: 'library', label: '木材図鑑（データベース）', icon: BookOpen },
  { id: 'upload', label: '木材アップロード（自動登録）', icon: UploadCloud },
  { id: 'simulator', label: '簡易設計シミュレーター', icon: Ruler, badge: 'Phase 2' },
]

export function Header({ tab, onTab }: { tab: Tab; onTab: (t: Tab) => void }) {
  const { designList, woods } = useApp()
  const [showPublish, setShowPublish] = useState(false)

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-amber-900/20 bg-stone-900 text-stone-100 shadow">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2">
          <div className="flex items-center gap-2">
            <TreePine className="h-7 w-7 text-amber-500" />
            <div className="leading-tight">
              <div className="text-base font-bold tracking-wide">Wood Atlas</div>
              <div className="text-[11px] text-stone-400">
                3Dスキャン・写真木材図鑑 ／ {woods.length} 件登録
              </div>
            </div>
          </div>
          <nav className="flex flex-1 flex-wrap gap-1" role="tablist">
            {TABS.map(({ id, label, icon: Icon, badge }) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                onClick={() => onTab(id)}
                className={`flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition ${
                  tab === id
                    ? 'bg-amber-600 text-white shadow-inner'
                    : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
                {badge && (
                  <span className="rounded bg-stone-700 px-1.5 py-0.5 text-[10px] text-amber-300">
                    {badge}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowPublish(true)}
              className="flex items-center gap-1.5 rounded-md border border-stone-700 bg-stone-800 px-3 py-2 text-sm text-stone-200 transition hover:border-amber-500 hover:bg-stone-700"
              title="GitHub Pages 無料公開データの書き出し・手順"
            >
              <Globe className="h-4 w-4 text-amber-400" />
              公開・共有
            </button>

            <button
              onClick={() => onTab('simulator')}
              className="flex items-center gap-2 rounded-md bg-stone-800 px-3 py-2 text-sm text-stone-200 hover:bg-stone-700"
              title="設計リスト"
            >
              <ClipboardList className="h-4 w-4 text-amber-400" />
              設計リスト
              <span className="min-w-5 rounded-full bg-amber-600 px-1.5 text-center text-xs font-bold text-white">
                {designList.length}
              </span>
            </button>
          </div>
        </div>
      </header>

      {showPublish && <PublishModal onClose={() => setShowPublish(false)} />}
    </>
  )
}
