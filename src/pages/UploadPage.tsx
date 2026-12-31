import { useCallback, useRef, useState } from 'react'
import { Camera, Download, FileSpreadsheet, FileUp, Loader2, Save } from 'lucide-react'
import { PresetLists, UploadForm, validateDraft } from '../components/UploadForm'
import { useApp } from '../context/AppContext'
import { analyzeModel, classifyColor, computeWeightKg, fitApproxShape } from '../lib/analyze'
import { verifyWoodPassword } from '../lib/catalog'
import { CSV_TEMPLATE, csvToPatches, parseCsv, readCsvFile } from '../lib/csv'
import {
  disposeObject3D,
  formatFromFileName,
  idFromFileName,
  loadModel,
  prepareForDisplay,
} from '../lib/modelLoader'
import { createPhotoId, processPhotoFile } from '../lib/photo'
import { renderThumbnail } from '../lib/thumbnail'
import {
  DEFAULT_WOOD_COLOR,
  SPECIES,
  SPECIES_DEFAULT_DENSITY,
  type Species,
  type WoodRecord,
} from '../types/wood'
import type { Draft, DraftPhoto } from '../types/draft'

let keyCounter = 0

async function buildModelDraft(file: File): Promise<Draft> {
  const format = formatFromFileName(file.name)
  if (!format) throw new Error('対応形式は .glb / .obj または画像ファイル (.jpg / .png / .webp) です')
  const obj = await loadModel(file, format)
  try {
    const a = analyzeModel(obj)
    prepareForDisplay(obj, a.colorHex)
    const thumbnail = renderThumbnail(obj)
    return {
      key: `d${++keyCounter}`,
      fileName: file.name,
      format,
      blob: file,
      hasModel: true,
      status: 'ready',
      id: idFromFileName(file.name),
      species: '',
      densityKgM3: '',
      rawSize: a.rawSize,
      unitScale: a.unitScale,
      lengthMm: String(a.lengthMm),
      widthMm: String(a.widthMm),
      thicknessMm: String(a.thicknessMm),
      actualVolumeM3: a.actualVolumeM3,
      approxShape: a.approxShapeInfo.shape,
      approxVolumeM3: a.approxShapeInfo.volumeM3,
      approxDimensionsText: a.approxShapeInfo.dimensionsText,
      cachedPoly: a.serializedPoly,
      colorHex: a.colorHex,
      colorFound: a.colorFound,
      weight: '',
      young: '',
      origin: '',
      acquiredYear: String(new Date().getFullYear()),
      structuralSoundness: '',
      moistureContent: '',
      conditionNote: '',
      storage: '',
      storageMap: '',
      supplier: '',
      thumbnail,
      photos: [],
      password: '',
    }
  } finally {
    disposeObject3D(obj)
  }
}

/** 写真ファイル群から1件の「写真のみ登録（3Dモデル未スキャン）」ドラフトを生成 */
async function buildPhotoOnlyDraft(files: File[]): Promise<Draft> {
  const firstFile = files[0]
  const baseId = idFromFileName(firstFile.name).replace(/[_-]\d+$/, '')
  const photos = []
  let thumb = ''
  let dominantHex = DEFAULT_WOOD_COLOR

  for (let i = 0; i < files.length; i++) {
    const proc = await processPhotoFile(files[i])
    if (i === 0) {
      thumb = proc.thumbnailDataUrl
      dominantHex = proc.dominantHex
    }
    photos.push({
      id: createPhotoId(baseId || 'photo'),
      blob: proc.blob,
      previewUrl: proc.previewDataUrl,
      caption: '',
      name: files[i].name,
    })
  }

  const defL = 1800
  const defW = 105
  const defH = 105
  const volM3 = (defL * defW * defH) / 1e9
  const approx = fitApproxShape(defL, defW, defH, volM3)

  return {
    key: `d${++keyCounter}`,
    fileName: firstFile.name,
    format: 'none',
    blob: null,
    hasModel: false,
    status: 'ready',
    id: baseId,
    species: '',
    densityKgM3: '',
    rawSize: [defL, defW, defH],
    unitScale: 1,
    lengthMm: String(defL),
    widthMm: String(defW),
    thicknessMm: String(defH),
    actualVolumeM3: volM3,
    approxShape: approx.shape,
    approxVolumeM3: approx.volumeM3,
    approxDimensionsText: approx.dimensionsText,
    colorHex: dominantHex,
    colorFound: true,
    weight: '',
    young: '',
    origin: '',
    acquiredYear: String(new Date().getFullYear()),
    structuralSoundness: '',
    moistureContent: '',
    conditionNote: '',
    storage: '',
    storageMap: '',
    supplier: '',
    thumbnail: thumb,
    photos,
    password: '',
  }
}

function toRecord(d: Draft, createdAt: number): WoodRecord {
  const num = (s: string) => (s.trim() === '' ? null : Number(s))
  const intOrNull = (s: string) => (s.trim() === '' ? null : Math.round(Number(s)))
  const density =
    Number(d.densityKgM3) || (d.species ? SPECIES_DEFAULT_DENSITY[d.species] : 450) || 450
  return {
    id: d.id.trim(),
    species: d.species as Species,
    densityKgM3: density,
    lengthMm: Number(d.lengthMm),
    widthMm: Number(d.widthMm),
    thicknessMm: Number(d.thicknessMm),
    actualVolumeM3: d.actualVolumeM3,
    approxShape: d.approxShape,
    approxVolumeM3: d.approxVolumeM3,
    approxDimensionsText: d.approxDimensionsText,
    cachedPoly: d.cachedPoly,
    weightKg: num(d.weight),
    youngGPa: num(d.young),
    origin: d.origin.trim(),
    acquiredYear: intOrNull(d.acquiredYear),
    structuralSoundness: num(d.structuralSoundness),
    moistureContent: num(d.moistureContent),
    conditionNote: d.conditionNote.trim(),
    storage: d.storage.trim(),
    storageMap: d.storageMap.trim(),
    supplier: d.supplier.trim(),
    colorHex: d.colorHex,
    colorFamily: classifyColor(d.colorHex),
    format: d.hasModel && d.format !== 'none' ? d.format : 'none',
    hasModel: d.hasModel,
    photoCount: d.photos.length,
    unitScale: d.unitScale,
    thumbnail: d.thumbnail,
    password: d.password.trim(),
    originalFileName: d.fileName,
    createdAt,
    updatedAt: Date.now(),
  }
}

export function UploadPage() {
  const { woods, saveWood, updateWoods, toast } = useApp()
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [busy, setBusy] = useState(0)
  const [errors, setErrors] = useState<string[]>([])
  const [dragging, setDragging] = useState(false)
  const [csvReport, setCsvReport] = useState<{ updated: number; messages: string[] } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const photoOnlyInput = useRef<HTMLInputElement>(null)
  const csvInput = useRef<HTMLInputElement>(null)

  const handleFiles = useCallback(async (files: FileList | File[]) => {
    const list = Array.from(files)
    if (!list.length) return

    const modelFiles: File[] = []
    const imageFiles: File[] = []
    const errs: string[] = []

    for (const f of list) {
      if (formatFromFileName(f.name)) {
        modelFiles.push(f)
      } else if (f.type.startsWith('image/') || /\.(jpe?g|png|webp|bmp)$/i.test(f.name)) {
        imageFiles.push(f)
      } else {
        errs.push(`${f.name}: 対応形式は .glb / .obj または画像 (.jpg / .png / .webp) です`)
      }
    }

    const totalTasks = modelFiles.length + (imageFiles.length > 0 ? 1 : 0)
    if (totalTasks > 0) setBusy((n) => n + totalTasks)

    const createdModelDrafts: Draft[] = []
    for (const f of modelFiles) {
      try {
        const d = await buildModelDraft(f)
        createdModelDrafts.push(d)
        setDrafts((prev) => [...prev, d])
      } catch (e) {
        errs.push(`${f.name}: ${e instanceof Error ? e.message : String(e)}`)
      }
      setBusy((n) => n - 1)
    }

    // 3Dモデルと一緒に同名の写真がドロップされた場合は該当モデルに自動添付、それ以外は写真のみ登録ドラフトを作成
    if (imageFiles.length > 0) {
      try {
        if (createdModelDrafts.length === 1) {
          const target = createdModelDrafts[0]
          const attachedPhotos: DraftPhoto[] = []
          for (const img of imageFiles) {
            const proc = await processPhotoFile(img)
            attachedPhotos.push({
              id: createPhotoId(target.id),
              blob: proc.blob,
              previewUrl: proc.previewDataUrl,
              caption: '',
              name: img.name,
            })
          }
          setDrafts((prev) =>
            prev.map((d) =>
              d.key === target.key ? { ...d, photos: [...d.photos, ...attachedPhotos] } : d,
            ),
          )
        } else {
          const pd = await buildPhotoOnlyDraft(imageFiles)
          setDrafts((prev) => [...prev, pd])
        }
      } catch (e) {
        errs.push(`写真読み込みエラー: ${e instanceof Error ? e.message : String(e)}`)
      }
      setBusy((n) => n - 1)
    }

    setErrors(errs)
  }, [])

  const handlePhotoOnlyCreate = useCallback(async (files: FileList | File[]) => {
    const list = Array.from(files).filter(
      (f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|bmp)$/i.test(f.name),
    )
    if (!list.length) return
    setBusy((n) => n + 1)
    try {
      const pd = await buildPhotoOnlyDraft(list)
      setDrafts((prev) => [...prev, pd])
    } catch (e) {
      setErrors([e instanceof Error ? e.message : String(e)])
    } finally {
      setBusy((n) => n - 1)
    }
  }, [])

  const patch = (key: string, p: Partial<Draft>) =>
    setDrafts((prev) => prev.map((d) => (d.key === key ? { ...d, ...p } : d)))

  const save = async (d: Draft) => {
    const existing = woods.find((w) => w.id === d.id.trim())
    if (existing?.password && existing.password.trim() !== '') {
      const entered = window.prompt(
        `部材「${existing.id}」はパスワード保護されています。上書きするには編集パスワードを入力してください:`,
      )
      if (entered === null || !(await verifyWoodPassword(entered, existing.password))) {
        toast('パスワードが一致しないため上書き保存を中止しました')
        return
      }
    }
    const rec = toRecord(d, existing?.createdAt ?? Date.now())
    const modelArg =
      d.hasModel && d.blob && d.format !== 'none'
        ? { blob: d.blob, format: d.format }
        : null
    const photoArgs = d.photos.map((p) => ({
      id: p.id,
      blob: p.blob,
      caption: p.caption,
      name: p.name,
    }))
    await saveWood(rec, modelArg, photoArgs)
    patch(d.key, { status: 'saved' })
    toast(`部材「${rec.id}」を保存しました`)
  }

  const savable = drafts.filter((d) => d.status === 'ready' && !validateDraft(d))
  const saveAll = async () => {
    for (const d of savable) await save(d)
  }

  const onCsv = async (file: File | undefined) => {
    if (!file) return
    try {
      const rows = parseCsv(await readCsvFile(file))
      const { patches, warnings } = csvToPatches(rows)
      const lower = new Map(woods.map((w) => [w.id.toLowerCase(), w.id]))
      const matched = patches.flatMap((p) => {
        const real = lower.get(p.id.toLowerCase())
        return real ? [{ id: real, patch: p.patch }] : []
      })
      const missing = patches.filter((p) => !lower.has(p.id.toLowerCase())).map((p) => p.id)
      const updated = await updateWoods(matched)
      setCsvReport({
        updated,
        messages: [
          ...(missing.length ? [`未登録の部材名のためスキップ: ${missing.join(', ')}`] : []),
          ...warnings,
        ],
      })
      toast(`CSVから ${updated} 件の木材情報を更新しました`)
    } catch (e) {
      setCsvReport({ updated: 0, messages: [e instanceof Error ? e.message : String(e)] })
    }
  }

  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob([CSV_TEMPLATE], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'wood_import_template.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-6">
      <PresetLists />
      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="mb-1 text-lg font-bold text-stone-800">木材アップロード（3Dモデル・写真登録）</h1>
            <p className="text-sm text-stone-600">
              3Dモデル（.glb / .obj）からは寸法・実体積・最適概形・色味を自動算出します。各部材には実物写真（複数枚可）、産地、入手年、構造健全率なども登録できます。
            </p>
          </div>
          <button
            type="button"
            onClick={() => photoOnlyInput.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-600 bg-amber-50 px-3.5 py-2 text-sm font-medium text-amber-900 shadow-sm transition hover:bg-amber-100"
          >
            <Camera className="h-4 w-4 text-amber-700" />
            写真のみで新規登録（3Dモデルなし）
          </button>
          <input
            ref={photoOnlyInput}
            type="file"
            multiple
            accept="image/*"
            className="hidden"
            data-testid="photo-only-input"
            onChange={(e) => {
              if (e.target.files) void handlePhotoOnlyCreate(e.target.files)
              e.target.value = ''
            }}
          />
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            void handleFiles(e.dataTransfer.files)
          }}
          onClick={() => fileInput.current?.click()}
          className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed py-11 transition ${
            dragging
              ? 'border-amber-600 bg-amber-50'
              : 'border-stone-300 bg-white hover:border-amber-500'
          }`}
        >
          <FileUp className="h-10 w-10 text-amber-600" />
          <p className="font-medium text-stone-700">
            ここに 3Dモデル（.glb / .obj）または写真（.jpg / .png / .webp）をドラッグ＆ドロップ
          </p>
          <p className="text-xs text-stone-500">
            3Dモデル単体・複数一括登録に対応 ／ 登録フォーム内で後から写真を複数枚追加することもできます
          </p>
          <input
            ref={fileInput}
            type="file"
            multiple
            accept=".glb,.obj,image/*"
            className="hidden"
            data-testid="model-input"
            onChange={(e) => {
              if (e.target.files) void handleFiles(e.target.files)
              e.target.value = ''
            }}
          />
        </div>
        {busy > 0 && (
          <div className="mt-3 flex items-center gap-2 text-sm text-stone-600">
            <Loader2 className="h-4 w-4 animate-spin" /> 解析・画像処理中… (残り {busy} 件)
          </div>
        )}
        {errors.length > 0 && (
          <ul className="mt-3 space-y-1 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            {errors.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        )}
      </section>

      {drafts.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold text-stone-800">登録待ち（{drafts.length} 件）</h2>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-sm text-stone-600">
                全件に樹種を適用
                <select
                  className="rounded-md border border-stone-300 bg-white px-2 py-1 text-sm"
                  value=""
                  onChange={(e) => {
                    const sp = e.target.value as Species
                    const dens = SPECIES_DEFAULT_DENSITY[sp] ?? 450
                    setDrafts((prev) =>
                      prev.map((d) =>
                        d.status === 'ready'
                          ? {
                              ...d,
                              species: sp,
                              densityKgM3: String(dens),
                              weight: String(computeWeightKg(d.actualVolumeM3, dens)),
                            }
                          : d,
                      ),
                    )
                  }}
                >
                  <option value="">選択…</option>
                  {SPECIES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              <button
                onClick={saveAll}
                disabled={savable.length === 0}
                className="flex items-center gap-1.5 rounded-md bg-amber-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-amber-700 disabled:opacity-40"
              >
                <Save className="h-4 w-4" />
                入力済みをすべて保存 ({savable.length})
              </button>
            </div>
          </div>
          {drafts.map((d) => (
            <UploadForm
              key={d.key}
              draft={d}
              exists={woods.some((w) => w.id === d.id.trim())}
              onChange={(p) => patch(d.key, p)}
              onSave={() => void save(d)}
              onRemove={() => setDrafts((prev) => prev.filter((x) => x.key !== d.key))}
            />
          ))}
        </section>
      )}

      <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
        <h2 className="mb-1 flex items-center gap-2 font-bold text-stone-800">
          <FileSpreadsheet className="h-5 w-5 text-amber-600" />
          CSV 一括インポート（既存モデルへの属性紐付け）
        </h2>
        <p className="mb-3 text-sm text-stone-600">
          列:{' '}
          <code className="rounded bg-stone-100 px-1">
            部材名, 樹種, 産地, 入手年, 構造健全率, 含水率, 密度, 重さ, ヤング係数, 保管場所, 状態メモ, 問い合わせ先
          </code>
          。登録済みの部材名に一致する行の、空欄でない項目を更新します（UTF-8 / Shift_JIS 対応）。
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => csvInput.current?.click()}
            className="flex items-center gap-1.5 rounded-md bg-stone-800 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700"
          >
            <FileSpreadsheet className="h-4 w-4" />
            CSVファイルを選択
          </button>
          <button
            onClick={downloadTemplate}
            className="flex items-center gap-1.5 rounded-md border border-stone-300 px-4 py-2 text-sm text-stone-700 hover:bg-stone-50"
          >
            <Download className="h-4 w-4" />
            テンプレートCSV
          </button>
          <input
            ref={csvInput}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            data-testid="csv-input"
            onChange={(e) => {
              void onCsv(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </div>
        {csvReport && (
          <div className="mt-3 rounded-lg bg-stone-50 p-3 text-sm">
            <div className="font-medium text-emerald-700">{csvReport.updated} 件を更新しました</div>
            {csvReport.messages.length > 0 && (
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-amber-800">
                {csvReport.messages.map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  )
}
