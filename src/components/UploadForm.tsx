import { useRef } from 'react'
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ImagePlus,
  Lock,
  Save,
  Scale,
  Shapes,
  Star,
  Trash2,
  Wand2,
  X,
} from 'lucide-react'
import type { Draft, DraftPhoto } from '../types/draft'
import {
  ORIGIN_PRESETS,
  SPECIES,
  SPECIES_DEFAULT_DENSITY,
  STORAGE_PRESETS,
  SUPPLIER_PRESETS,
  type Species,
} from '../types/wood'
import { classifyColor, computeWeightKg, fitApproxShape } from '../lib/analyze'
import { createPhotoId, processPhotoFile } from '../lib/photo'

interface Props {
  draft: Draft
  exists: boolean
  onChange: (patch: Partial<Draft>) => void
  onSave: () => void
  onRemove: () => void
}

const input =
  'w-full rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-sm focus:border-amber-600 focus:outline-none focus:ring-1 focus:ring-amber-600 disabled:bg-stone-100'

function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: React.ReactNode
}) {
  return (
    <label className="block">
      <span className="mb-1 flex items-center gap-1.5 text-xs font-medium text-stone-700">
        {label}
        {hint && (
          <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-normal text-amber-800">
            <Wand2 className="h-3 w-3" />
            {hint}
          </span>
        )}
      </span>
      {children}
    </label>
  )
}

export function validateDraft(d: Draft): string | null {
  if (!d.id.trim()) return '部材名を入力してください'
  if (!d.species) return '樹種を選択してください'
  if (!d.hasModel && d.photos.length === 0) {
    return '3Dモデルが無い場合は写真を1枚以上追加してください'
  }
  for (const v of [d.lengthMm, d.widthMm, d.thicknessMm]) {
    if (!(Number(v) > 0)) return '寸法は正の数値で入力してください'
  }
  if (d.densityKgM3.trim() !== '' && !(Number(d.densityKgM3) > 0)) {
    return '密度は正の数値で入力してください'
  }
  for (const v of [d.weight, d.young]) {
    if (v.trim() !== '' && !(Number(v) >= 0)) return '重さ・ヤング係数は数値で入力してください'
  }
  if (d.acquiredYear.trim() !== '') {
    const yr = Number(d.acquiredYear)
    if (!Number.isInteger(yr) || yr < 1500 || yr > 2100) {
      return '入手年は西暦4桁（例: 2025）で入力してください'
    }
  }
  if (d.structuralSoundness.trim() !== '') {
    const snd = Number(d.structuralSoundness)
    if (!Number.isFinite(snd) || snd < 0 || snd > 100) {
      return '構造健全率は 0〜100 [%] の範囲で入力してください'
    }
  }
  if (d.moistureContent.trim() !== '') {
    const mc = Number(d.moistureContent)
    if (!Number.isFinite(mc) || mc < 0 || mc > 300) {
      return '含水率は 0〜300 [%] の範囲で入力してください'
    }
  }
  return null
}

export function UploadForm({ draft: d, exists, onChange, onSave, onRemove }: Props) {
  const saved = d.status === 'saved'
  const dis = saved
  const problem = validateDraft(d)
  const photoInputRef = useRef<HTMLInputElement>(null)

  // 樹種変更時に密度と重量を連動
  const handleSpeciesChange = (species: Species) => {
    const defaultDensity = SPECIES_DEFAULT_DENSITY[species] ?? 450
    const nextDensityStr = String(defaultDensity)
    const nextWeight = computeWeightKg(d.actualVolumeM3, defaultDensity)
    onChange({
      species,
      densityKgM3: nextDensityStr,
      weight: String(nextWeight),
    })
  }

  // 密度変更時に重量をリアルタイム連動
  const handleDensityChange = (val: string) => {
    const dens = Number(val)
    const patch: Partial<Draft> = { densityKgM3: val }
    if (dens > 0 && d.actualVolumeM3 > 0) {
      patch.weight = String(computeWeightKg(d.actualVolumeM3, dens))
    }
    onChange(patch)
  }

  // 寸法変更時に最適概形（および写真のみ登録時は推定体積・重量）を再計算
  const handleDimChange = (key: 'lengthMm' | 'widthMm' | 'thicknessMm', val: string) => {
    const l = key === 'lengthMm' ? Number(val) : Number(d.lengthMm)
    const w = key === 'widthMm' ? Number(val) : Number(d.widthMm)
    const t = key === 'thicknessMm' ? Number(val) : Number(d.thicknessMm)
    const patch: Partial<Draft> = { [key]: val }
    if (l > 0 && w > 0 && t > 0) {
      const nextActualVol = d.hasModel ? d.actualVolumeM3 : (l * w * t) / 1e9
      patch.actualVolumeM3 = nextActualVol
      const approx = fitApproxShape(l, w, t, nextActualVol)
      patch.approxShape = approx.shape
      patch.approxVolumeM3 = approx.volumeM3
      patch.approxDimensionsText = approx.dimensionsText
      if (!d.hasModel) {
        const dens = Number(d.densityKgM3) || (d.species ? SPECIES_DEFAULT_DENSITY[d.species] : 0)
        if (dens > 0) {
          patch.weight = String(computeWeightKg(nextActualVol, dens))
        }
      }
    }
    onChange(patch)
  }

  const estimate = () => {
    const dens =
      Number(d.densityKgM3) || (d.species ? SPECIES_DEFAULT_DENSITY[d.species] : 450) || 450
    const w = computeWeightKg(d.actualVolumeM3, dens)
    onChange({ weight: String(w) })
  }

  const handleAddPhotos = async (files: FileList | File[]) => {
    const list = Array.from(files).filter((f) => f.type.startsWith('image/'))
    if (!list.length) return
    const added: DraftPhoto[] = []
    let firstThumb = ''
    let firstHex = ''
    for (const f of list) {
      try {
        const proc = await processPhotoFile(f)
        if (!firstThumb) {
          firstThumb = proc.thumbnailDataUrl
          firstHex = proc.dominantHex
        }
        added.push({
          id: createPhotoId(d.id || 'wood'),
          blob: proc.blob,
          previewUrl: proc.previewDataUrl,
          caption: '',
          name: f.name,
        })
      } catch {
        // ignore invalid image
      }
    }
    if (!added.length) return
    const nextPhotos = [...d.photos, ...added]
    const patch: Partial<Draft> = { photos: nextPhotos }
    if (!d.hasModel && d.photos.length === 0 && firstThumb) {
      patch.thumbnail = firstThumb
      if (!d.colorFound && firstHex) {
        patch.colorHex = firstHex
        patch.colorFound = true
      }
    }
    onChange(patch)
  }

  const handleRemovePhoto = (photoId: string) => {
    const next = d.photos.filter((p) => p.id !== photoId)
    onChange({ photos: next })
  }

  const handlePhotoCaption = (photoId: string, caption: string) => {
    onChange({
      photos: d.photos.map((p) => (p.id === photoId ? { ...p, caption } : p)),
    })
  }

  const soundnessNum =
    d.structuralSoundness.trim() !== '' && Number.isFinite(Number(d.structuralSoundness))
      ? Math.max(0, Math.min(100, Number(d.structuralSoundness)))
      : null

  return (
    <div
      className={`overflow-hidden rounded-xl border bg-white shadow-sm ${
        saved ? 'border-emerald-300' : 'border-stone-200'
      }`}
    >
      <div className="flex flex-col gap-4 p-4 md:flex-row">
        {/* 左側サムネイル & 3D解析サマリー & 写真添付 */}
        <div className="w-full shrink-0 space-y-2.5 md:w-60">
          <div className="relative">
            <img
              src={d.thumbnail}
              alt={d.fileName}
              className="aspect-[4/3] w-full rounded-lg bg-stone-100 object-cover"
            />
            {!d.hasModel && (
              <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded bg-stone-900/80 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                <Camera className="h-3 w-3" /> 写真のみ登録
              </span>
            )}
            {d.photos.length > 0 && (
              <span className="absolute bottom-2 right-2 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-medium text-white">
                写真 {d.photos.length} 枚
              </span>
            )}
          </div>
          <div className="truncate text-xs text-stone-500" title={d.fileName}>
            {d.hasModel && d.blob
              ? `${d.fileName} ・ ${(d.blob.size / 1024).toFixed(0)} KB`
              : `写真登録 (${d.photos.length} 枚)`}
          </div>

          {/* 実体積と最適概形バッジ */}
          <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 text-xs text-stone-700">
            <div className="flex items-center justify-between font-bold text-amber-900">
              <span className="flex items-center gap-1">
                <Shapes className="h-3.5 w-3.5 text-amber-700" />
                最適概形
              </span>
              <span className="rounded bg-amber-600 px-1.5 py-0.5 text-[11px] font-medium text-white">
                {d.approxShape}
              </span>
            </div>
            <div className="text-[11px] text-stone-600">
              概形寸法: <span className="font-semibold text-stone-800">{d.approxDimensionsText}</span>
            </div>
            <div className="text-[11px] text-stone-600">
              {d.hasModel ? '実体積' : '推定体積'}:{' '}
              <span className="font-bold text-amber-900">{d.actualVolumeM3.toFixed(4)} m³</span>
            </div>
          </div>

          {/* 写真追加・一覧エリア */}
          <div className="space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-2.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1 text-xs font-bold text-stone-700">
                <Camera className="h-3.5 w-3.5 text-amber-600" />
                実物写真 ({d.photos.length})
              </span>
              {!dis && (
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded bg-amber-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-amber-700"
                >
                  <ImagePlus className="h-3 w-3" />
                  写真を追加
                </button>
              )}
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                data-testid="draft-photo-input"
                onChange={(e) => {
                  if (e.target.files) void handleAddPhotos(e.target.files)
                  e.target.value = ''
                }}
              />
            </div>

            {d.photos.length === 0 ? (
              <p className="text-[11px] text-stone-500">
                全体・木目・木口・割れ等の写真を複数枚添付できます
              </p>
            ) : (
              <div className="max-h-44 space-y-1.5 overflow-y-auto pr-0.5">
                {d.photos.map((p, idx) => (
                  <div
                    key={p.id}
                    className="flex items-center gap-1.5 rounded border border-stone-200 bg-white p-1"
                  >
                    <img
                      src={p.previewUrl}
                      alt={p.name}
                      className="h-10 w-12 shrink-0 rounded object-cover"
                    />
                    <input
                      type="text"
                      value={p.caption}
                      disabled={dis}
                      placeholder={`写真${idx + 1}メモ(木口等)`}
                      onChange={(e) => handlePhotoCaption(p.id, e.target.value)}
                      className="min-w-0 flex-1 rounded border border-stone-200 px-1.5 py-0.5 text-[11px] focus:border-amber-600 focus:outline-none"
                    />
                    {!dis && (
                      <>
                        <button
                          type="button"
                          title="この写真をカード表紙サムネイルにする"
                          onClick={() => onChange({ thumbnail: p.previewUrl })}
                          className="rounded p-1 text-stone-400 hover:bg-amber-50 hover:text-amber-600"
                        >
                          <Star className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title="写真を削除"
                          onClick={() => handleRemovePhoto(p.id)}
                          className="rounded p-1 text-stone-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {saved && (
            <div className="flex items-center gap-1 text-sm font-medium text-emerald-700">
              <CheckCircle2 className="h-4 w-4" /> 保存済み
            </div>
          )}
        </div>

        {/* 入力フィールド（既存のDOM順序を維持しつつ新規項目を統合） */}
        <div className="grid flex-1 grid-cols-2 gap-x-3 gap-y-3 lg:grid-cols-4">
          <Field label="部材名 *" hint={d.hasModel ? 'ファイル名' : '必須'}>
            <input
              className={input}
              value={d.id}
              disabled={dis}
              placeholder="部材名を入力"
              onChange={(e) => onChange({ id: e.target.value })}
            />
          </Field>

          <Field label="樹種 *">
            <select
              className={input}
              value={d.species}
              disabled={dis}
              onChange={(e) => handleSpeciesChange(e.target.value as Species)}
            >
              <option value="">選択してください</option>
              {SPECIES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>

          <Field label="密度 [kg/m³]" hint="樹種連動">
            <input
              className={input}
              type="number"
              min={100}
              max={1500}
              placeholder="例: 380"
              value={d.densityKgM3}
              disabled={dis}
              onChange={(e) => handleDensityChange(e.target.value)}
            />
          </Field>

          <Field label="色味" hint={d.colorFound ? '自動抽出' : 'デフォルト'}>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={d.colorHex}
                disabled={dis}
                onChange={(e) => onChange({ colorHex: e.target.value.toUpperCase() })}
                className="h-8 w-10 cursor-pointer rounded border border-stone-300 bg-white p-0.5"
              />
              <span className="text-xs text-stone-600">
                {d.colorHex}
                <br />
                {classifyColor(d.colorHex)}
              </span>
            </div>
          </Field>

          {/* 寸法 (mm単位で完全統一) */}
          <Field label="長さ L [mm]" hint={d.hasModel ? '自動算出' : '手入力'}>
            <input
              className={input}
              type="number"
              min={0}
              value={d.lengthMm}
              disabled={dis}
              onChange={(e) => handleDimChange('lengthMm', e.target.value)}
            />
          </Field>
          <Field label="幅 W [mm]" hint={d.hasModel ? '自動算出' : '手入力'}>
            <input
              className={input}
              type="number"
              min={0}
              value={d.widthMm}
              disabled={dis}
              onChange={(e) => handleDimChange('widthMm', e.target.value)}
            />
          </Field>
          <Field label="厚み H [mm]" hint={d.hasModel ? '自動算出' : '手入力'}>
            <input
              className={input}
              type="number"
              min={0}
              value={d.thicknessMm}
              disabled={dis}
              onChange={(e) => handleDimChange('thicknessMm', e.target.value)}
            />
          </Field>

          <Field label="編集用パスワード" hint="再編集ロック">
            <div className="relative">
              <input
                className={`${input} pr-7`}
                type="password"
                placeholder="パスワード（任意）"
                value={d.password}
                disabled={dis}
                onChange={(e) => onChange({ password: e.target.value })}
              />
              <Lock className="pointer-events-none absolute right-2.5 top-2.5 h-3.5 w-3.5 text-stone-400" />
            </div>
          </Field>

          {/* 重さ・ヤング係数・保管場所・位置情報 */}
          <Field label="重さ [kg]" hint="実体積×密度">
            <div className="flex gap-1.5">
              <input
                className={input}
                type="number"
                min={0}
                step="any"
                value={d.weight}
                disabled={dis}
                onChange={(e) => onChange({ weight: e.target.value })}
              />
              <button
                type="button"
                onClick={estimate}
                disabled={dis}
                title="体積 × 密度で再推計"
                className="flex shrink-0 items-center gap-1 rounded-md border border-amber-600 px-2 text-xs font-medium text-amber-800 hover:bg-amber-50 disabled:opacity-40"
              >
                <Scale className="h-3.5 w-3.5" />
                推計
              </button>
            </div>
          </Field>

          <Field label="ヤング係数 [GPa]">
            <input
              className={input}
              type="number"
              min={0}
              step="any"
              value={d.young}
              disabled={dis}
              onChange={(e) => onChange({ young: e.target.value })}
            />
          </Field>

          <Field label="保管場所">
            <input
              className={input}
              list="storage-presets"
              placeholder="選択 または 入力"
              value={d.storage}
              disabled={dis}
              onChange={(e) => onChange({ storage: e.target.value })}
            />
          </Field>

          <Field label="位置情報（マップピン座標メモ）">
            <input
              className={input}
              placeholder="例: 35.6895,139.6917 / 奥から2列目"
              value={d.storageMap}
              disabled={dis}
              onChange={(e) => onChange({ storageMap: e.target.value })}
            />
          </Field>

          {/* 新規追加属性: 産地・入手年・構造健全率・含水率 */}
          <Field label="産地">
            <input
              type="text"
              className={input}
              list="origin-presets"
              placeholder="例: 奈良県吉野 / 秋田県"
              value={d.origin}
              disabled={dis}
              onChange={(e) => onChange({ origin: e.target.value })}
            />
          </Field>

          <Field label="入手年 [西暦]">
            <input
              className={input}
              type="number"
              min={1800}
              max={2100}
              step={1}
              placeholder="例: 2025"
              value={d.acquiredYear}
              disabled={dis}
              onChange={(e) => onChange({ acquiredYear: e.target.value })}
            />
          </Field>

          <Field label="構造健全率 [%]">
            <div className="space-y-1">
              <input
                className={input}
                type="number"
                min={0}
                max={100}
                step={1}
                placeholder="0〜100 (例: 90)"
                value={d.structuralSoundness}
                disabled={dis}
                onChange={(e) => onChange({ structuralSoundness: e.target.value })}
              />
              {soundnessNum !== null && (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-200">
                  <div
                    className={`h-full transition-all ${
                      soundnessNum >= 80
                        ? 'bg-emerald-500'
                        : soundnessNum >= 50
                          ? 'bg-amber-500'
                          : 'bg-red-500'
                    }`}
                    style={{ width: `${soundnessNum}%` }}
                  />
                </div>
              )}
            </div>
          </Field>

          <Field label="含水率 [%]">
            <input
              className={input}
              type="number"
              min={0}
              max={200}
              step="any"
              placeholder="例: 14.5"
              value={d.moistureContent}
              disabled={dis}
              onChange={(e) => onChange({ moistureContent: e.target.value })}
            />
          </Field>

          <div className="col-span-2">
            <Field label="状態・備考メモ（割れ・反り・仕口跡・前用途など）">
              <input
                type="text"
                className={input}
                placeholder="例: 片面にほぞ穴あり・乾燥良好"
                value={d.conditionNote}
                disabled={dis}
                onChange={(e) => onChange({ conditionNote: e.target.value })}
              />
            </Field>
          </div>

          <div className="col-span-2">
            <Field label="入手先・問い合わせ先（メール / 電話 / URL で連絡ボタン有効）">
              <input
                type="text"
                className={input}
                list="supplier-presets"
                placeholder="プリセット選択 または 入力"
                value={d.supplier}
                disabled={dis}
                onChange={(e) => onChange({ supplier: e.target.value })}
              />
            </Field>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 bg-stone-50 px-4 py-2">
        <div className="text-xs">
          {!saved && exists && (
            <span className="flex items-center gap-1 text-amber-700">
              <AlertTriangle className="h-3.5 w-3.5" />
              部材名「{d.id}」は登録済みです。保存すると上書きされます
            </span>
          )}
          {!saved && !exists && problem && <span className="text-stone-500">{problem}</span>}
        </div>
        <div className="flex gap-2">
          <button
            onClick={onRemove}
            className="flex items-center gap-1 rounded-md px-3 py-1.5 text-sm text-stone-600 hover:bg-stone-200"
          >
            <Trash2 className="h-4 w-4" />
            {saved ? '一覧から消す' : '破棄'}
          </button>
          {!saved && (
            <button
              onClick={onSave}
              disabled={!!problem}
              className="flex items-center gap-1.5 rounded-md bg-amber-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-amber-700 disabled:opacity-40"
            >
              <Save className="h-4 w-4" />
              保存
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export function PresetLists() {
  return (
    <>
      <datalist id="origin-presets">
        {ORIGIN_PRESETS.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <datalist id="storage-presets">
        {STORAGE_PRESETS.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <datalist id="supplier-presets">
        {SUPPLIER_PRESETS.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
    </>
  )
}
