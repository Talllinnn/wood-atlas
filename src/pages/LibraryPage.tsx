import { useMemo, useState } from 'react'
import { ArrowDownWideNarrow, ArrowUpNarrowWide, FilterX, SearchX } from 'lucide-react'
import { FilterPanel } from '../components/FilterPanel'
import { WoodCard } from '../components/WoodCard'
import { WoodViewerModal } from '../components/WoodViewerModal'
import { useApp } from '../context/AppContext'
import {
  DEFAULT_SORT_DIRECTION,
  SORT_OPTIONS,
  applyFilters,
  dataBounds,
  emptyFilters,
  sortWoods,
  type SortDirection,
  type SortKey,
} from '../lib/filter'

export function LibraryPage() {
  const { woods } = useApp()
  const [filters, setFilters] = useState(emptyFilters)
  const [sort, setSort] = useState<SortKey>('id')
  const [sortDir, setSortDir] = useState<SortDirection>('asc')
  const [openId, setOpenId] = useState<string | null>(null)

  const bounds = useMemo(() => dataBounds(woods), [woods])
  const list = useMemo(
    () => sortWoods(applyFilters(woods, filters), sort, sortDir),
    [woods, filters, sort, sortDir],
  )
  const opened = woods.find((w) => w.id === openId) ?? null

  const groups = useMemo(() => {
    const map = new Map<string, typeof SORT_OPTIONS>()
    for (const opt of SORT_OPTIONS) {
      const arr = map.get(opt.group) ?? []
      arr.push(opt)
      map.set(opt.group, arr)
    }
    return Array.from(map.entries())
  }, [])

  const handleSortChange = (nextKey: SortKey) => {
    setSort(nextKey)
    setSortDir(DEFAULT_SORT_DIRECTION[nextKey])
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
      <div className="lg:sticky lg:top-[72px] lg:self-start">
        <FilterPanel filters={filters} bounds={bounds} woods={woods} onChange={setFilters} />
      </div>

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-bold text-stone-800">
            木材図鑑
            <span className="ml-2 text-sm font-normal text-stone-500">
              {list.length} / {woods.length} 件
            </span>
          </h1>
          <div className="flex flex-wrap items-center gap-1.5 text-sm text-stone-600">
            <label className="flex items-center gap-2">
              並び順
              <select
                data-testid="sort-select"
                value={sort}
                onChange={(e) => handleSortChange(e.target.value as SortKey)}
                className="rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-sm text-stone-800 focus:border-amber-600 focus:outline-none focus:ring-1 focus:ring-amber-600"
              >
                {groups.map(([groupName, opts]) => (
                  <optgroup key={groupName} label={groupName}>
                    {opts.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <button
              type="button"
              data-testid="sort-dir-button"
              onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
              title={sortDir === 'desc' ? '現在: 大きい順（降順）— クリックで昇順へ' : '現在: 小さい順（昇順）— クリックで降順へ'}
              className="inline-flex items-center gap-1 rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 transition hover:bg-stone-50"
            >
              {sortDir === 'desc' ? (
                <>
                  <ArrowDownWideNarrow className="h-3.5 w-3.5 text-amber-700" />
                  降順
                </>
              ) : (
                <>
                  <ArrowUpNarrowWide className="h-3.5 w-3.5 text-amber-700" />
                  昇順
                </>
              )}
            </button>
          </div>
        </div>

        {list.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-stone-300 bg-white py-20 text-stone-500">
            {woods.length === 0 ? <SearchX className="h-10 w-10" /> : <FilterX className="h-10 w-10" />}
            <p>
              {woods.length === 0
                ? '木材が登録されていません。「木材アップロード」から追加してください。'
                : '条件に一致する木材がありません。'}
            </p>
            {woods.length > 0 && (
              <button
                onClick={() => setFilters(emptyFilters())}
                className="rounded-md bg-amber-600 px-4 py-1.5 text-sm text-white hover:bg-amber-700"
              >
                条件をクリア
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {list.map((w) => (
              <WoodCard key={w.id} wood={w} onOpen={() => setOpenId(w.id)} />
            ))}
          </div>
        )}
      </section>

      {opened && (
        <WoodViewerModal
          wood={opened}
          woods={list}
          onSelectWood={(w) => setOpenId(w.id)}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  )
}
