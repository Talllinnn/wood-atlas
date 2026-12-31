import { useMemo } from 'react'
import { RotateCcw, Search } from 'lucide-react'
import { RangeSlider } from './RangeSlider'
import {
  activeFilterCount,
  emptyFilters,
  type Bounds,
  type Filters,
  type MediaFilter,
  type Range,
} from '../lib/filter'
import { COLOR_FAMILIES, COLOR_FAMILY_SWATCH, type ColorFamily, type WoodRecord } from '../types/wood'

interface Props {
  filters: Filters
  bounds: Bounds
  woods?: WoodRecord[]
  onChange: (f: Filters) => void
}

function NumberRange({
  label,
  unit,
  value,
  max,
  onChange,
}: {
  label: string
  unit: string
  value: Range
  max?: number
  onChange: (r: Range) => void
}) {
  const parse = (s: string) => (s.trim() === '' || Number.isNaN(Number(s)) ? null : Number(s))
  const cls =
    'w-full rounded-md border border-stone-300 bg-white px-2 py-1 text-sm tabular-nums focus:border-amber-600 focus:outline-none focus:ring-1 focus:ring-amber-600'
  return (
    <div>
      <div className="mb-1 text-xs font-medium text-stone-700">
        {label} <span className="font-normal text-stone-500">[{unit}]</span>
      </div>
      <div className="flex items-center gap-2">
        <input
          type="number"
          min={0}
          max={max}
          step="any"
          placeholder="最小"
          className={cls}
          value={value.min ?? ''}
          onChange={(e) => onChange({ ...value, min: parse(e.target.value) })}
        />
        <span className="text-stone-400">〜</span>
        <input
          type="number"
          min={0}
          max={max}
          step="any"
          placeholder="最大"
          className={cls}
          value={value.max ?? ''}
          onChange={(e) => onChange({ ...value, max: parse(e.target.value) })}
        />
      </div>
    </div>
  )
}

const MEDIA_OPTIONS: { value: MediaFilter; label: string }[] = [
  { value: 'all', label: 'すべて' },
  { value: 'hasPhotos', label: '写真あり' },
  { value: 'has3d', label: '3Dあり' },
  { value: 'photoOnly', label: '写真のみ' },
]

export function FilterPanel({ filters, bounds, woods = [], onChange }: Props) {
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => onChange({ ...filters, [k]: v })
  const toggleFamily = (f: ColorFamily) =>
    set(
      'families',
      filters.families.includes(f) ? filters.families.filter((x) => x !== f) : [...filters.families, f],
    )
  const count = activeFilterCount(filters)

  const origins = useMemo(() => {
    const setOrig = new Set<string>()
    for (const w of woods) {
      if (w.origin && w.origin.trim()) setOrig.add(w.origin.trim())
    }
    return Array.from(setOrig).sort((a, b) => a.localeCompare(b, 'ja'))
  }, [woods])

  return (
    <aside className="space-y-5 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between">
        <h2 className="font-bold text-stone-800">検索・絞り込み</h2>
        <button
          onClick={() => onChange(emptyFilters())}
          disabled={count === 0}
          className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-stone-600 hover:bg-stone-100 disabled:opacity-40"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          クリア{count > 0 && ` (${count})`}
        </button>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-stone-400" />
        <input
          type="search"
          placeholder="部材名・樹種・産地・保管場所・備考"
          value={filters.keyword}
          onChange={(e) => set('keyword', e.target.value)}
          className="w-full rounded-md border border-stone-300 py-2 pl-8 pr-2 text-sm focus:border-amber-600 focus:outline-none focus:ring-1 focus:ring-amber-600"
        />
      </div>

      <section className="space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wide text-amber-800">寸法</h3>
        <RangeSlider
          label="長さ L"
          unit="mm"
          bounds={bounds.length}
          value={filters.length}
          onChange={(r) => set('length', r)}
        />
        <RangeSlider
          label="幅 W"
          unit="mm"
          bounds={bounds.width}
          value={filters.width}
          onChange={(r) => set('width', r)}
        />
        <RangeSlider
          label="厚み H"
          unit="mm"
          bounds={bounds.thickness}
          value={filters.thickness}
          onChange={(r) => set('thickness', r)}
        />
      </section>

      <section className="space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wide text-amber-800">物性</h3>
        <NumberRange
          label="重さ"
          unit="kg"
          value={filters.weight}
          onChange={(r) => set('weight', r)}
        />
        <NumberRange
          label="ヤング係数"
          unit="GPa"
          value={filters.young}
          onChange={(r) => set('young', r)}
        />
      </section>

      <section className="space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wide text-amber-800">
          産地・品質・履歴
        </h3>
        <div>
          <div className="mb-1 text-xs font-medium text-stone-700">産地</div>
          <select
            value={filters.origin}
            onChange={(e) => set('origin', e.target.value)}
            className="w-full rounded-md border border-stone-300 bg-white px-2 py-1.5 text-sm focus:border-amber-600 focus:outline-none focus:ring-1 focus:ring-amber-600"
          >
            <option value="">すべての産地</option>
            {origins.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </div>
        <NumberRange
          label="構造健全率"
          unit="%"
          max={100}
          value={filters.soundness}
          onChange={(r) => set('soundness', r)}
        />
        <NumberRange
          label="入手年"
          unit="西暦"
          value={filters.acquiredYear}
          onChange={(r) => set('acquiredYear', r)}
        />
        <NumberRange
          label="含水率"
          unit="%"
          value={filters.moisture}
          onChange={(r) => set('moisture', r)}
        />
      </section>

      <section className="space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wide text-amber-800">データ種別</h3>
        <div className="grid grid-cols-2 gap-1.5">
          {MEDIA_OPTIONS.map((opt) => {
            const on = filters.media === opt.value
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => set('media', opt.value)}
                aria-pressed={on}
                className={`rounded-md border px-2 py-1 text-xs transition ${
                  on
                    ? 'border-amber-600 bg-amber-50 font-semibold text-amber-900'
                    : 'border-stone-300 text-stone-600 hover:bg-stone-50'
                }`}
              >
                {opt.label}
              </button>
            )
          })}
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wide text-amber-800">色味の系統</h3>
        <div className="flex flex-wrap gap-1.5">
          {COLOR_FAMILIES.map((f) => {
            const on = filters.families.includes(f)
            return (
              <button
                key={f}
                onClick={() => toggleFamily(f)}
                aria-pressed={on}
                className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition ${
                  on
                    ? 'border-amber-600 bg-amber-50 font-semibold text-amber-900'
                    : 'border-stone-300 text-stone-600 hover:bg-stone-50'
                }`}
              >
                <span
                  className="h-3 w-3 rounded-full border border-stone-300"
                  style={{ background: COLOR_FAMILY_SWATCH[f] }}
                />
                {f}
              </button>
            )
          })}
        </div>
      </section>
    </aside>
  )
}
