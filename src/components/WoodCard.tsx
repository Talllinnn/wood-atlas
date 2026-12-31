import { Calendar, Camera, Check, Globe2, MapPin, Plus, ShieldCheck } from 'lucide-react'
import { crossSectionAreaCm2, type WoodRecord } from '../types/wood'
import { resolveCatalogUrl } from '../db/db'
import { useApp } from '../context/AppContext'

function soundnessBadgeStyle(val: number): string {
  if (val >= 80) return 'border-emerald-200 bg-emerald-50 text-emerald-800'
  if (val >= 50) return 'border-amber-200 bg-amber-50 text-amber-800'
  return 'border-red-200 bg-red-50 text-red-800'
}

export function WoodCard({ wood, onOpen }: { wood: WoodRecord; onOpen: () => void }) {
  const { designList, addToDesign, removeFromDesign } = useApp()
  const inList = designList.includes(wood.id)
  const thumbSrc = resolveCatalogUrl(wood.thumbnail)

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onOpen()}
      className={`group cursor-pointer overflow-hidden rounded-xl border bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg focus:outline-none focus:ring-2 ${
        inList
          ? 'border-emerald-500 ring-2 ring-emerald-500/30'
          : 'border-stone-200 hover:border-amber-500 focus:ring-amber-500'
      }`}
    >
      <div className="relative aspect-[4/3] bg-stone-100">
        <img src={thumbSrc} alt={`木材 ${wood.id}`} className="h-full w-full object-cover" />
        <span className="absolute left-2 top-2 rounded-md bg-stone-900/85 px-2 py-0.5 text-sm font-bold text-white">
          {wood.id}
        </span>
        <span className="absolute right-2 top-2 rounded-md bg-white/90 px-2 py-0.5 text-xs font-medium text-stone-800">
          {wood.species}
        </span>
        <div className="absolute bottom-2 left-2 flex flex-wrap items-center gap-1">
          {wood.approxShape && (
            <span className="rounded-md bg-amber-900/80 px-2 py-0.5 text-[11px] font-medium text-amber-100 backdrop-blur-sm">
              {wood.approxShape}
            </span>
          )}
          {!wood.hasModel && (
            <span className="inline-flex items-center gap-0.5 rounded-md bg-stone-900/80 px-1.5 py-0.5 text-[10px] font-medium text-amber-200 backdrop-blur-sm">
              <Camera className="h-3 w-3" /> 写真のみ
            </span>
          )}
          {wood.photoCount > 0 && (
            <span className="inline-flex items-center gap-0.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
              <Camera className="h-3 w-3" /> {wood.photoCount}
            </span>
          )}
        </div>
        <button
          onClick={(e) => {
            e.stopPropagation()
            if (inList) removeFromDesign(wood.id)
            else addToDesign(wood.id)
          }}
          title={inList ? '設計リストから外す' : '設計リストに追加'}
          className={`absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-full shadow transition ${
            inList
              ? 'bg-emerald-600 text-white'
              : 'bg-white/90 text-stone-700 hover:bg-amber-600 hover:text-white'
          }`}
        >
          {inList ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
        </button>
      </div>
      <div className="space-y-1.5 p-3 text-sm">
        <div className="flex items-baseline justify-between gap-1">
          <div className="font-semibold text-stone-800">
            {wood.lengthMm} × {wood.widthMm} × {wood.thicknessMm}
            <span className="ml-1 text-xs font-normal text-stone-500">mm</span>
          </div>
          <span className="text-[11px] text-stone-400" title="外形短手方向の断面積 (W×H)">
            断面 {crossSectionAreaCm2(wood)} cm²
          </span>
        </div>

        {(wood.structuralSoundness !== null || wood.origin || wood.acquiredYear !== null) && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
            {wood.structuralSoundness !== null && (
              <span
                className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 font-semibold ${soundnessBadgeStyle(wood.structuralSoundness)}`}
              >
                <ShieldCheck className="h-3 w-3" />
                健全率 {wood.structuralSoundness}%
              </span>
            )}
            {wood.origin && (
              <span className="inline-flex items-center gap-0.5 rounded bg-stone-100 px-1.5 py-0.5 text-stone-700">
                <Globe2 className="h-3 w-3 text-stone-500" />
                {wood.origin}
              </span>
            )}
            {wood.acquiredYear !== null && (
              <span className="inline-flex items-center gap-0.5 rounded bg-stone-100 px-1.5 py-0.5 text-stone-600">
                <Calendar className="h-3 w-3 text-stone-500" />
                {wood.acquiredYear}年
              </span>
            )}
          </div>
        )}

        <div className="flex items-center gap-3 text-xs text-stone-600">
          <span>{wood.weightKg !== null ? `${wood.weightKg} kg` : '重さ未設定'}</span>
          <span>{wood.youngGPa !== null ? `E ${wood.youngGPa} GPa` : 'E 未設定'}</span>
          {wood.moistureContent !== null && <span>MC {wood.moistureContent}%</span>}
        </div>
        <div className="flex items-center gap-2 text-xs text-stone-600">
          <span
            className="inline-block h-3.5 w-3.5 rounded-full border border-stone-300"
            style={{ background: wood.colorHex }}
          />
          {wood.colorFamily}
          <span className="text-stone-400">{wood.colorHex}</span>
        </div>
        <div className="flex items-center gap-1 truncate text-xs text-stone-500">
          <MapPin className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{wood.storage || '保管場所未設定'}</span>
        </div>
      </div>
    </div>
  )
}
