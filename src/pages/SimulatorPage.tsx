import { useMemo, useState } from 'react'
import {
  Box,
  ClipboardList,
  Eye,
  Hammer,
  Layers,
  ShieldCheck,
  Trash2,
  TreePine,
  Weight,
} from 'lucide-react'
import { useApp } from '../context/AppContext'
import { resolveCatalogUrl } from '../db/db'
import { SimulatorCanvas } from '../components/SimulatorCanvas'
import { WoodViewerModal } from '../components/WoodViewerModal'
import { SPECIES_DEFAULT_DENSITY, type WoodRecord } from '../types/wood'

export function SimulatorPage() {
  const { designList, woods, removeFromDesign } = useApp()
  const [selectedWood, setSelectedWood] = useState<WoodRecord | null>(null)

  const items = useMemo(
    () =>
      designList
        .map((id) => woods.find((w) => w.id === id))
        .filter((w): w is NonNullable<typeof w> => !!w),
    [designList, woods],
  )

  // 統計集計
  const stats = useMemo(() => {
    let totalVolume = 0
    let totalWeight = 0
    let youngSum = 0
    let youngCount = 0
    let soundSum = 0
    let soundCount = 0
    const speciesMap = new Map<string, number>()

    for (const item of items) {
      const v =
        item.actualVolumeM3 && item.actualVolumeM3 > 0
          ? item.actualVolumeM3
          : (item.lengthMm * item.widthMm * item.thicknessMm) / 1e9
      totalVolume += v
      const fallbackDensity =
        item.densityKgM3 ?? SPECIES_DEFAULT_DENSITY[item.species] ?? 450
      totalWeight += item.weightKg ?? v * fallbackDensity
      if (item.youngGPa !== null) {
        youngSum += item.youngGPa
        youngCount++
      }
      if (item.structuralSoundness !== null) {
        soundSum += item.structuralSoundness
        soundCount++
      }
      speciesMap.set(item.species, (speciesMap.get(item.species) ?? 0) + 1)
    }

    return {
      count: items.length,
      volumeM3: totalVolume,
      weightKg: totalWeight,
      avgYoung: youngCount > 0 ? (youngSum / youngCount).toFixed(1) : null,
      avgSoundness: soundCount > 0 ? Math.round(soundSum / soundCount) : null,
      speciesList: Array.from(speciesMap.entries()),
    }
  }, [items])

  return (
    <div className="space-y-6">
      {/* イントロバナー */}
      <div className="flex flex-col items-center justify-between gap-4 rounded-2xl border border-amber-300 bg-gradient-to-r from-amber-50 via-orange-50 to-amber-100/60 p-6 shadow-sm md:flex-row">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-amber-600 text-white shadow-md">
            <Hammer className="h-7 w-7" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-stone-900">簡易設計シミュレーター</h1>
              <span className="rounded-full bg-amber-600 px-2 py-0.5 text-xs font-bold text-white">
                Phase 2 プレビュー
              </span>
            </div>
            <p className="mt-1 text-sm text-stone-600">
              木材図鑑で「設計リストに追加」した木材の総量・平均構造健全率の集計と、実寸水平整列での3D空間同時プレビューが可能です。
            </p>
          </div>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-stone-300 bg-white py-20 text-center">
          <ClipboardList className="h-12 w-12 text-stone-400" />
          <h2 className="text-base font-bold text-stone-700">設計リストに木材がありません</h2>
          <p className="max-w-md text-sm text-stone-500">
            「木材図鑑」タブで木材カードの「＋」ボタンをクリックして、シミュレーション対象の木材を追加してください。
          </p>
        </div>
      ) : (
        <>
          {/* 集計サマリーカード */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2 text-xs font-medium text-stone-500">
                <Layers className="h-4 w-4 text-amber-600" />
                選択木材数
              </div>
              <div className="mt-1 text-2xl font-bold text-stone-900">
                {stats.count} <span className="text-sm font-normal text-stone-500">本</span>
              </div>
            </div>

            <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2 text-xs font-medium text-stone-500">
                <Box className="h-4 w-4 text-amber-600" />
                総体積
              </div>
              <div className="mt-1 text-2xl font-bold text-stone-900">
                {stats.volumeM3.toFixed(3)}{' '}
                <span className="text-sm font-normal text-stone-500">m³</span>
              </div>
            </div>

            <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2 text-xs font-medium text-stone-500">
                <Weight className="h-4 w-4 text-amber-600" />
                総重量（推定含）
              </div>
              <div className="mt-1 text-2xl font-bold text-stone-900">
                {stats.weightKg.toFixed(1)}{' '}
                <span className="text-sm font-normal text-stone-500">kg</span>
              </div>
            </div>

            <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2 text-xs font-medium text-stone-500">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                平均構造健全率
              </div>
              <div className="mt-1 text-2xl font-bold text-stone-900">
                {stats.avgSoundness !== null ? (
                  <>
                    {stats.avgSoundness}{' '}
                    <span className="text-sm font-normal text-stone-500">%</span>
                  </>
                ) : (
                  <span className="text-base font-normal text-stone-400">未設定</span>
                )}
              </div>
            </div>

            <div className="col-span-2 rounded-xl border border-stone-200 bg-white p-4 shadow-sm sm:col-span-1">
              <div className="flex items-center gap-2 text-xs font-medium text-stone-500">
                <TreePine className="h-4 w-4 text-amber-600" />
                樹種内訳
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {stats.speciesList.map(([sp, cnt]) => (
                  <span
                    key={sp}
                    className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-900"
                  >
                    {sp}: {cnt}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* 3D 俯瞰プレビューキャンバス */}
          <section className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-stone-100 bg-stone-50/70 px-4 py-3">
              <div className="flex items-center gap-2">
                <Eye className="h-4 w-4 text-amber-600" />
                <h2 className="font-bold text-stone-800">
                  設計リスト木材 3D実寸水平整列プレビュー
                </h2>
              </div>
              <span className="text-xs text-stone-500">
                ドラッグで回転 ／ クリックで詳細を開く
              </span>
            </div>
            <div className="relative h-[420px] w-full bg-stone-100">
              <SimulatorCanvas
                woods={items}
                onSelectWood={(w) => setSelectedWood(w)}
              />
            </div>
          </section>

          {/* 選択木材一覧 */}
          <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-bold text-stone-800">
                <ClipboardList className="h-5 w-5 text-amber-600" />
                選択木材リスト ({items.length})
              </h2>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((w) => (
                <div
                  key={w.id}
                  className="group flex items-center gap-3 rounded-xl border border-stone-200 p-2.5 transition hover:border-amber-500 hover:shadow-md"
                >
                  <img
                    src={resolveCatalogUrl(w.thumbnail)}
                    alt={w.id}
                    className="h-16 w-20 shrink-0 cursor-pointer rounded-lg bg-stone-100 object-cover"
                    onClick={() => setSelectedWood(w)}
                  />
                  <div className="min-w-0 flex-1">
                    <div
                      className="flex cursor-pointer items-center gap-1.5 font-bold text-stone-900 hover:text-amber-700"
                      onClick={() => setSelectedWood(w)}
                    >
                      {w.id}
                      <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[11px] font-normal text-stone-600">
                        {w.species}
                      </span>
                      {w.structuralSoundness !== null && (
                        <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                          {w.structuralSoundness}%
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-stone-500">
                      {w.lengthMm} × {w.widthMm} × {w.thicknessMm} mm
                      {w.origin && ` ・ ${w.origin}`}
                    </div>
                    <div className="text-[11px] text-stone-400">
                      {w.weightKg !== null ? `${w.weightKg} kg` : '重さ未設定'}
                      {w.youngGPa !== null && ` / E ${w.youngGPa} GPa`}
                    </div>
                  </div>
                  <button
                    onClick={() => removeFromDesign(w.id)}
                    title="設計リストから削除"
                    className="rounded-lg p-2 text-stone-400 transition hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {selectedWood && (
        <WoodViewerModal
          wood={selectedWood}
          woods={items}
          onSelectWood={setSelectedWood}
          onClose={() => setSelectedWood(null)}
        />
      )}
    </div>
  )
}
