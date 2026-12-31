import { useEffect, useRef, useState } from 'react'
import type * as THREE from 'three'
import {
  Box,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardPlus,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileUp,
  Grid3X3,
  ImagePlus,
  Lock,
  Mail,
  Move3d,
  Palette,
  Pause,
  Phone,
  Play,
  RotateCcw,
  Ruler,
  Save,
  Scale,
  Shapes,
  ShieldCheck,
  Star,
  Trash2,
  Unlock,
  X,
} from 'lucide-react'
import { ModelCanvas } from './ModelCanvas'
import { useApp } from '../context/AppContext'
import {
  resolveCatalogUrl,
  resolveModelEntry,
  resolveWoodPhotos,
  type PhotoInput,
} from '../db/db'
import { verifyWoodPassword } from '../lib/catalog'
import {
  disposeObject3D,
  formatFromFileName,
  loadModel,
  prepareForDisplay,
} from '../lib/modelLoader'
import { contactHref, mapLink, parseContact } from '../lib/contact'
import {
  ORIGIN_PRESETS,
  SPECIES,
  SPECIES_DEFAULT_DENSITY,
  STORAGE_PRESETS,
  SUPPLIER_PRESETS,
  crossSectionAreaCm2,
  type Species,
  type WoodRecord,
} from '../types/wood'
import { analyzeModel, classifyColor, computeWeightKg, fitApproxShape } from '../lib/analyze'
import { createPhotoId, processPhotoFile } from '../lib/photo'
import { renderThumbnail } from '../lib/thumbnail'

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 border-b border-stone-100 py-2 text-sm">
      <dt className="w-28 shrink-0 text-stone-500">{label}</dt>
      <dd className="min-w-0 flex-1 break-words font-medium text-stone-800">{children}</dd>
    </div>
  )
}

interface WoodViewerModalProps {
  wood: WoodRecord
  woods?: WoodRecord[]
  onSelectWood?: (w: WoodRecord) => void
  onClose: () => void
}

interface GalleryPhoto {
  id: string
  url: string
  blob?: Blob
  caption: string
  name: string
  isObjectUrl: boolean
}

const BG_THEMES = [
  { label: 'スタジオ', value: '#ece6da', textClass: 'text-stone-800' },
  { label: 'ダーク', value: '#1c1917', textClass: 'text-stone-100' },
  { label: 'ホワイト', value: '#ffffff', textClass: 'text-stone-800' },
] as const

export function WoodViewerModal({
  wood,
  woods = [],
  onSelectWood,
  onClose,
}: WoodViewerModalProps) {
  const { designList, addToDesign, removeFromDesign, removeWood, updateWood, toast } = useApp()
  const [object, setObject] = useState<THREE.Object3D | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [viewMode, setViewMode] = useState<'3d' | 'photo'>(wood.hasModel ? '3d' : 'photo')
  const [photos, setPhotos] = useState<GalleryPhoto[]>([])
  const [activePhotoIdx, setActivePhotoIdx] = useState(0)

  const [showDims, setShowDims] = useState(true)
  const [autoRotate, setAutoRotate] = useState(false)
  const [wireframe, setWireframe] = useState(false)
  const [bgIndex, setBgIndex] = useState(0)
  const [resetKey, setResetKey] = useState(0)

  // 再編集 & パスワード認証ステート
  const [isEditing, setIsEditing] = useState(false)
  const [showPasswordDialog, setShowPasswordDialog] = useState(false)
  const [passwordInput, setPasswordInput] = useState('')
  const [passwordError, setPasswordError] = useState<string | null>(null)

  // 編集用写真・新規3Dモデル添付ステート
  const [editPhotos, setEditPhotos] = useState<GalleryPhoto[]>([])
  const [photosDirty, setPhotosDirty] = useState(false)
  const [newModel, setNewModel] = useState<{
    blob: Blob
    format: 'glb' | 'obj'
    fileName: string
    thumbnail: string
    analysis: ReturnType<typeof analyzeModel>
  } | null>(null)

  const editPhotoInputRef = useRef<HTMLInputElement>(null)
  const editModelInputRef = useRef<HTMLInputElement>(null)

  const buildInitialEditForm = (w: WoodRecord) => ({
    species: w.species,
    densityKgM3: w.densityKgM3 ?? (SPECIES_DEFAULT_DENSITY[w.species] ?? 450),
    lengthMm: String(w.lengthMm),
    widthMm: String(w.widthMm),
    thicknessMm: String(w.thicknessMm),
    colorHex: w.colorHex,
    weightKg: w.weightKg !== null ? String(w.weightKg) : '',
    youngGPa: w.youngGPa !== null ? String(w.youngGPa) : '',
    origin: w.origin ?? '',
    acquiredYear: w.acquiredYear !== null ? String(w.acquiredYear) : '',
    structuralSoundness: w.structuralSoundness !== null ? String(w.structuralSoundness) : '',
    moistureContent: w.moistureContent !== null ? String(w.moistureContent) : '',
    conditionNote: w.conditionNote ?? '',
    storage: w.storage,
    storageMap: w.storageMap,
    supplier: w.supplier,
    thumbnail: w.thumbnail,
    password: w.password?.startsWith('sha256:') ? '' : (w.password ?? ''),
    keepHashedPassword: Boolean(w.password?.startsWith('sha256:')),
  })

  const [editForm, setEditForm] = useState(() => buildInitialEditForm(wood))

  const currentIndex = woods.findIndex((w) => w.id === wood.id)
  const prevWood = currentIndex > 0 ? woods[currentIndex - 1] : null
  const nextWood =
    currentIndex >= 0 && currentIndex < woods.length - 1 ? woods[currentIndex + 1] : null

  // woodが切り替わったら編集状態・表示モードをリセット
  useEffect(() => {
    setIsEditing(false)
    setShowPasswordDialog(false)
    setPasswordInput('')
    setPasswordError(null)
    setNewModel(null)
    setPhotosDirty(false)
    setActivePhotoIdx(0)
    setViewMode(wood.hasModel ? '3d' : 'photo')
    setEditForm(buildInitialEditForm(wood))
  }, [wood])

  // 3Dモデルのロード & アンマウント時のVRAM解放
  useEffect(() => {
    let cancelled = false
    let loadedObj: THREE.Object3D | null = null
    setObject(null)
    setError(null)

    if (!wood.hasModel || wood.format === 'none') {
      return
    }

    ;(async () => {
      try {
        const entry = await resolveModelEntry(wood)
        if (!entry) throw new Error('3Dモデルデータが見つかりません')
        const obj = await loadModel(entry.blob, entry.format)
        if (cancelled) {
          disposeObject3D(obj)
          return
        }
        loadedObj = prepareForDisplay(obj, wood.colorHex)
        setObject(loadedObj)
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      }
    })()

    return () => {
      cancelled = true
      if (loadedObj) disposeObject3D(loadedObj)
    }
  }, [wood])

  // 写真リストのロード & ObjectURL管理
  useEffect(() => {
    let cancelled = false
    let createdUrls: string[] = []
    ;(async () => {
      try {
        const resolved = await resolveWoodPhotos(wood)
        if (cancelled) return
        const items: GalleryPhoto[] = resolved.map((p) => {
          if (p.blob) {
            const u = URL.createObjectURL(p.blob)
            createdUrls.push(u)
            return {
              id: p.id,
              url: u,
              blob: p.blob,
              caption: p.caption,
              name: p.name,
              isObjectUrl: true,
            }
          }
          return {
            id: p.id,
            url: p.remoteUrl ?? resolveCatalogUrl(wood.thumbnail),
            caption: p.caption,
            name: p.name,
            isObjectUrl: false,
          }
        })
        setPhotos(items)
        setEditPhotos(items)
      } catch {
        if (!cancelled) {
          setPhotos([])
          setEditPhotos([])
        }
      }
    })()
    return () => {
      cancelled = true
      for (const u of createdUrls) URL.revokeObjectURL(u)
      createdUrls = []
    }
  }, [wood])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (!isEditing && !showPasswordDialog) {
        if (e.key === 'ArrowLeft' && prevWood && onSelectWood) onSelectWood(prevWood)
        if (e.key === 'ArrowRight' && nextWood && onSelectWood) onSelectWood(nextWood)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, prevWood, nextWood, onSelectWood, isEditing, showPasswordDialog])

  const inList = designList.includes(wood.id)
  const contact = wood.supplier ? parseContact(wood.supplier) : null
  const href = contact ? contactHref(contact, wood.id) : null
  const mapUrl = mapLink(wood.storageMap)
  const volumeM3 =
    newModel?.analysis.actualVolumeM3 ||
    wood.actualVolumeM3 ||
    (Number(editForm.lengthMm || wood.lengthMm) *
      Number(editForm.widthMm || wood.widthMm) *
      Number(editForm.thicknessMm || wood.thicknessMm)) /
      1e9

  // 3Dモデルファイルのダウンロード機能
  const onDownloadModel = async () => {
    try {
      const entry = await resolveModelEntry(wood)
      if (!entry) throw new Error('ダウンロードする3Dファイルが見つかりません')
      const fileName = wood.originalFileName || `${wood.id}.${entry.format}`
      const url = URL.createObjectURL(entry.blob)
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      toast(`3Dモデル「${fileName}」をダウンロードしました`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'ダウンロードに失敗しました')
    }
  }

  const handleStartEdit = () => {
    if (wood.password && wood.password.trim() !== '') {
      setShowPasswordDialog(true)
      setPasswordError(null)
      setPasswordInput('')
    } else {
      setIsEditing(true)
    }
  }

  const verifyPasswordAndOpenEdit = async () => {
    if (await verifyWoodPassword(passwordInput, wood.password)) {
      setShowPasswordDialog(false)
      setIsEditing(true)
      setPasswordError(null)
    } else {
      setPasswordError('パスワードが一致しません')
    }
  }

  const handleEditSpeciesChange = (species: Species) => {
    const dens = SPECIES_DEFAULT_DENSITY[species] ?? 450
    const w = computeWeightKg(volumeM3, dens)
    setEditForm((prev) => ({
      ...prev,
      species,
      densityKgM3: dens,
      weightKg: String(w),
    }))
  }

  const handleEditDensityChange = (densVal: number) => {
    const w = computeWeightKg(volumeM3, densVal)
    setEditForm((prev) => ({
      ...prev,
      densityKgM3: densVal,
      weightKg: String(w),
    }))
  }

  const handleEditAddPhotos = async (files: FileList | File[]) => {
    const list = Array.from(files).filter((f) => f.type.startsWith('image/'))
    if (!list.length) return
    const added: GalleryPhoto[] = []
    for (const f of list) {
      try {
        const proc = await processPhotoFile(f)
        added.push({
          id: createPhotoId(wood.id),
          url: proc.previewDataUrl,
          blob: proc.blob,
          caption: '',
          name: f.name,
          isObjectUrl: false,
        })
      } catch {
        // ignore invalid photo
      }
    }
    if (added.length > 0) {
      setEditPhotos((prev) => [...prev, ...added])
      setPhotosDirty(true)
    }
  }

  const handleAttachModelInEdit = async (file: File | undefined) => {
    if (!file) return
    const fmt = formatFromFileName(file.name)
    if (!fmt) {
      toast('3Dモデルは .glb または .obj を選択してください')
      return
    }
    try {
      const obj = await loadModel(file, fmt)
      try {
        const a = analyzeModel(obj)
        prepareForDisplay(obj, a.colorHex)
        const thumb = renderThumbnail(obj)
        setNewModel({
          blob: file,
          format: fmt,
          fileName: file.name,
          thumbnail: thumb,
          analysis: a,
        })
        setEditForm((prev) => ({
          ...prev,
          lengthMm: String(a.lengthMm),
          widthMm: String(a.widthMm),
          thicknessMm: String(a.thicknessMm),
          thumbnail: thumb,
          weightKg: String(computeWeightKg(a.actualVolumeM3, Number(prev.densityKgM3) || 450)),
        }))
        toast(`3Dモデル「${file.name}」を解析しました。「変更を保存」で反映されます`)
      } finally {
        disposeObject3D(obj)
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : '3Dモデルの解析に失敗しました')
    }
  }

  const handleSaveEdit = async () => {
    const num = (s: string) => (s.trim() === '' ? null : Number(s))
    const intOrNull = (s: string) => (s.trim() === '' ? null : Math.round(Number(s)))
    const l = Math.max(1, Number(editForm.lengthMm) || wood.lengthMm)
    const w = Math.max(1, Number(editForm.widthMm) || wood.widthMm)
    const t = Math.max(1, Number(editForm.thicknessMm) || wood.thicknessMm)

    const has3d = Boolean(newModel) || wood.hasModel
    const nextVol = newModel
      ? newModel.analysis.actualVolumeM3
      : has3d
        ? wood.actualVolumeM3
        : (l * w * t) / 1e9
    const approx = newModel
      ? newModel.analysis.approxShapeInfo
      : l !== wood.lengthMm || w !== wood.widthMm || t !== wood.thicknessMm
        ? fitApproxShape(l, w, t, nextVol)
        : {
            shape: wood.approxShape,
            volumeM3: wood.approxVolumeM3,
            dimensionsText: wood.approxDimensionsText,
            diffM3: 0,
          }

    let photoInputs: PhotoInput[] | undefined
    if (photosDirty) {
      photoInputs = []
      for (const p of editPhotos) {
        let blob = p.blob
        if (!blob && p.url) {
          const r = await fetch(p.url)
          if (r.ok) blob = await r.blob()
        }
        if (blob) {
          photoInputs.push({
            id: p.id,
            blob,
            caption: p.caption,
            name: p.name,
          })
        }
      }
    }

    const nextPassword = editForm.keepHashedPassword
      ? (wood.password ?? '')
      : editForm.password.trim()

    const updated: WoodRecord = {
      ...wood,
      species: editForm.species,
      densityKgM3: Number(editForm.densityKgM3) || 450,
      lengthMm: l,
      widthMm: w,
      thicknessMm: t,
      actualVolumeM3: nextVol,
      approxShape: approx.shape,
      approxVolumeM3: approx.volumeM3,
      approxDimensionsText: approx.dimensionsText,
      cachedPoly: newModel ? newModel.analysis.serializedPoly : wood.cachedPoly,
      colorHex: editForm.colorHex,
      colorFamily: classifyColor(editForm.colorHex),
      weightKg: num(editForm.weightKg),
      youngGPa: num(editForm.youngGPa),
      origin: editForm.origin.trim(),
      acquiredYear: intOrNull(editForm.acquiredYear),
      structuralSoundness: num(editForm.structuralSoundness),
      moistureContent: num(editForm.moistureContent),
      conditionNote: editForm.conditionNote.trim(),
      storage: editForm.storage.trim(),
      storageMap: editForm.storageMap.trim(),
      supplier: editForm.supplier.trim(),
      hasModel: has3d,
      format: newModel ? newModel.format : wood.format,
      unitScale: newModel ? newModel.analysis.unitScale : wood.unitScale,
      originalFileName: newModel ? newModel.fileName : wood.originalFileName,
      thumbnail: editForm.thumbnail || wood.thumbnail,
      photoCount: photoInputs ? photoInputs.length : wood.photoCount,
      password: nextPassword,
      updatedAt: Date.now(),
    }

    await updateWood(
      updated,
      newModel ? { blob: newModel.blob, format: newModel.format } : null,
      photoInputs,
    )
    setIsEditing(false)
    toast(`部材「${wood.id}」の情報を更新しました`)
  }

  const onContact = async () => {
    if (!contact) return toast('問い合わせ先が登録されていません')
    if (href) {
      if (contact.kind === 'url') window.open(href, '_blank', 'noopener')
      else window.location.href = href
    } else {
      await navigator.clipboard?.writeText(contact.value).catch(() => undefined)
      toast('問い合わせ先をコピーしました')
    }
  }

  const onDelete = async () => {
    if (wood.password && wood.password.trim() !== '') {
      const p = window.prompt(
        `部材「${wood.id}」を削除するには編集パスワードを入力してください:`,
      )
      if (p === null || !(await verifyWoodPassword(p, wood.password))) {
        toast('パスワードが正しくないため削除を中止しました')
        return
      }
    } else {
      if (!window.confirm(`部材「${wood.id}」を図鑑から削除します。よろしいですか？`)) return
    }
    await removeWood(wood.id)
    toast(`部材「${wood.id}」を削除しました`)
    onClose()
  }

  const nextBg = () => {
    setBgIndex((i) => (i + 1) % BG_THEMES.length)
  }

  const activePhoto =
    photos[Math.min(activePhotoIdx, Math.max(0, photos.length - 1))] ?? null

  const inputClass =
    'w-full rounded-md border border-stone-300 bg-white px-2.5 py-1 text-sm focus:border-amber-600 focus:outline-none focus:ring-1 focus:ring-amber-600'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`木材 ${wood.id} の詳細`}
        className="flex h-[92vh] w-full max-w-[1360px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl lg:flex-row"
      >
        {/* 左ペイン: 3D ビューワー ⇄ 実物写真ギャラリー */}
        <div className="relative flex min-h-[340px] flex-1 flex-col bg-stone-200">
          {viewMode === '3d' && wood.hasModel ? (
            <div className="relative flex-1">
              {object ? (
                <ModelCanvas
                  object={object}
                  unitScale={wood.unitScale}
                  cachedPoly={wood.cachedPoly}
                  showDimensions={showDims}
                  autoRotate={autoRotate}
                  wireframe={wireframe}
                  bgColor={BG_THEMES[bgIndex].value}
                  resetKey={resetKey}
                />
              ) : (
                <div className="flex h-full items-center justify-center text-stone-500">
                  {error ? (
                    <span className="text-red-700">{error}</span>
                  ) : (
                    '3Dモデルを読み込み中…'
                  )}
                </div>
              )}
            </div>
          ) : (
            /* 実物写真ギャラリー表示 */
            <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden bg-stone-900 p-4">
              {activePhoto ? (
                <>
                  <img
                    src={activePhoto.url}
                    alt={activePhoto.caption || `${wood.id} 写真`}
                    className="max-h-[calc(92vh-140px)] max-w-full rounded-lg object-contain shadow-lg"
                  />
                  {activePhoto.caption && (
                    <div className="mt-2 rounded-full bg-black/70 px-3.5 py-1 text-xs text-stone-100">
                      {activePhoto.caption}
                    </div>
                  )}
                  {photos.length > 1 && (
                    <div className="mt-3 flex max-w-full gap-2 overflow-x-auto rounded-xl bg-black/50 p-2">
                      {photos.map((p, idx) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setActivePhotoIdx(idx)}
                          className={`overflow-hidden rounded-md border-2 transition ${
                            idx === activePhotoIdx
                              ? 'border-amber-500 scale-105'
                              : 'border-transparent opacity-70 hover:opacity-100'
                          }`}
                        >
                          <img
                            src={p.url}
                            alt={p.name}
                            className="h-12 w-16 object-cover"
                          />
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="flex flex-col items-center gap-2 text-stone-300">
                  <img
                    src={resolveCatalogUrl(wood.thumbnail)}
                    alt={`木材 ${wood.id}`}
                    className="max-h-[65vh] max-w-full rounded-lg object-contain shadow"
                  />
                  <span className="text-xs text-stone-400">
                    まだ実物写真が登録されていません（「情報を編集」から写真を追加できます）
                  </span>
                </div>
              )}
            </div>
          )}

          {/* 前後ナビゲーション矢印（部材切替） */}
          {prevWood && onSelectWood && (
            <button
              onClick={() => onSelectWood(prevWood)}
              title={`前へ: ${prevWood.id} (${prevWood.species})`}
              className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-black/40 p-2.5 text-white shadow-md backdrop-blur-sm transition hover:scale-105 hover:bg-black/70"
            >
              <ChevronLeft className="h-6 w-6" />
            </button>
          )}
          {nextWood && onSelectWood && (
            <button
              onClick={() => onSelectWood(nextWood)}
              title={`次へ: ${nextWood.id} (${nextWood.species})`}
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-black/40 p-2.5 text-white shadow-md backdrop-blur-sm transition hover:scale-105 hover:bg-black/70"
            >
              <ChevronRight className="h-6 w-6" />
            </button>
          )}

          {/* 上部コントロールバー（3D ⇄ 写真切替 ＋ 3D操作ツール） */}
          <div className="absolute left-3 right-3 top-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
            <div className="flex flex-wrap gap-2 pointer-events-auto">
              {wood.hasModel && (
                <div className="inline-flex overflow-hidden rounded-lg border border-stone-300 bg-white/95 shadow">
                  <button
                    type="button"
                    onClick={() => setViewMode('3d')}
                    className={`flex items-center gap-1 px-3 py-1.5 text-xs font-semibold transition ${
                      viewMode === '3d'
                        ? 'bg-stone-900 text-white'
                        : 'text-stone-700 hover:bg-stone-100'
                    }`}
                  >
                    <Box className="h-3.5 w-3.5" />
                    3Dモデル
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('photo')}
                    className={`flex items-center gap-1 px-3 py-1.5 text-xs font-semibold transition ${
                      viewMode === 'photo'
                        ? 'bg-stone-900 text-white'
                        : 'text-stone-700 hover:bg-stone-100'
                    }`}
                  >
                    <Camera className="h-3.5 w-3.5" />
                    写真 ({photos.length || wood.photoCount})
                  </button>
                </div>
              )}

              {viewMode === '3d' && wood.hasModel && (
                <>
                  <button
                    onClick={() => setShowDims((v) => !v)}
                    aria-pressed={showDims}
                    className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium shadow transition ${
                      showDims
                        ? 'bg-amber-600 text-white'
                        : 'bg-white/90 text-stone-700 hover:bg-white'
                    }`}
                  >
                    <Ruler className="h-3.5 w-3.5" />
                    寸法線 {showDims ? 'ON' : 'OFF'}
                  </button>

                  <button
                    onClick={() => setAutoRotate((v) => !v)}
                    aria-pressed={autoRotate}
                    className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium shadow transition ${
                      autoRotate
                        ? 'bg-amber-600 text-white'
                        : 'bg-white/90 text-stone-700 hover:bg-white'
                    }`}
                  >
                    {autoRotate ? (
                      <Pause className="h-3.5 w-3.5" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    自動回転
                  </button>

                  <button
                    onClick={() => setWireframe((v) => !v)}
                    aria-pressed={wireframe}
                    className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium shadow transition ${
                      wireframe
                        ? 'bg-amber-600 text-white'
                        : 'bg-white/90 text-stone-700 hover:bg-white'
                    }`}
                  >
                    <Grid3X3 className="h-3.5 w-3.5" />
                    ワイヤー
                  </button>

                  <button
                    onClick={nextBg}
                    title="背景色の切り替え"
                    className="flex items-center gap-1.5 rounded-lg bg-white/90 px-3 py-1.5 text-xs font-medium text-stone-700 shadow hover:bg-white"
                  >
                    <Palette className="h-3.5 w-3.5" />
                    {BG_THEMES[bgIndex].label}
                  </button>

                  <button
                    onClick={onDownloadModel}
                    title="元の3Dモデルファイルをダウンロード"
                    className="flex items-center gap-1.5 rounded-lg border border-amber-200 bg-white/90 px-3 py-1.5 text-xs font-medium text-amber-800 shadow hover:bg-amber-50"
                  >
                    <Download className="h-3.5 w-3.5 text-amber-600" />
                    3Dファイルをダウンロード
                  </button>

                  <button
                    onClick={() => setResetKey((k) => k + 1)}
                    className="flex items-center gap-1.5 rounded-lg bg-white/90 px-3 py-1.5 text-xs font-medium text-stone-700 shadow hover:bg-white"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    視点リセット
                  </button>
                </>
              )}
            </div>
          </div>

          {viewMode === '3d' && wood.hasModel && (
            <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-1.5 rounded-md bg-black/60 px-2.5 py-1 text-xs text-white backdrop-blur-sm">
              <Move3d className="h-3.5 w-3.5" />
              ドラッグ: 回転 ／ ホイール: 拡大縮小 ／ 右ドラッグ: 移動{' '}
              {woods.length > 1 && '／ [←][→]キー: 部材切替'}
            </div>
          )}
        </div>

        {/* 右ペイン: 詳細パネル / 編集パネル */}
        <div className="flex w-full flex-col lg:w-[450px]">
          <div className="flex items-start justify-between border-b border-stone-200 p-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-stone-500">部材名</span>
                {woods.length > 1 && (
                  <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-600">
                    {currentIndex + 1} / {woods.length}
                  </span>
                )}
                {wood.password && (
                  <span className="flex items-center gap-0.5 rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-600">
                    <Lock className="h-3 w-3 text-amber-700" /> 保護中
                  </span>
                )}
              </div>
              <h2 className="text-3xl font-bold text-stone-900">{wood.id}</h2>
            </div>
            <button
              onClick={onClose}
              aria-label="閉じる"
              className="rounded-full p-2 text-stone-500 hover:bg-stone-100"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {showPasswordDialog ? (
            <div className="flex flex-1 flex-col items-center justify-center space-y-4 p-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                <Lock className="h-6 w-6" />
              </div>
              <h3 className="text-base font-bold text-stone-800">
                編集用パスワードを入力してください
              </h3>
              <p className="max-w-xs text-xs text-stone-500">
                部材「{wood.id}」はパスワード保護されています。登録時のパスワードを入力してロックを解除してください。
              </p>
              <div className="w-full max-w-xs space-y-2">
                <input
                  type="password"
                  placeholder="パスワードを入力"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void verifyPasswordAndOpenEdit()}
                  className={inputClass}
                  autoFocus
                />
                {passwordError && (
                  <div className="text-xs font-medium text-red-600">{passwordError}</div>
                )}
                <div className="flex gap-2 pt-2">
                  <button
                    onClick={() => setShowPasswordDialog(false)}
                    className="flex-1 rounded-md border border-stone-300 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-50"
                  >
                    キャンセル
                  </button>
                  <button
                    onClick={() => void verifyPasswordAndOpenEdit()}
                    className="flex-1 rounded-md bg-amber-600 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
                  >
                    ロック解除して編集
                  </button>
                </div>
              </div>
            </div>
          ) : isEditing ? (
            /* 再編集モード */
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              <div className="flex items-center justify-between rounded-lg border-b border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                <span className="flex items-center gap-1.5 font-bold">
                  <Unlock className="h-4 w-4 text-amber-700" />
                  部材情報の再編集
                </span>
                <button
                  onClick={() => setIsEditing(false)}
                  className="text-stone-500 hover:text-stone-800"
                >
                  キャンセル
                </button>
              </div>

              {/* 写真管理・3Dモデル後付け */}
              <div className="space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="flex items-center gap-1 text-xs font-bold text-stone-700">
                    <Camera className="h-3.5 w-3.5 text-amber-600" />
                    実物写真 ({editPhotos.length} 枚)
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => editPhotoInputRef.current?.click()}
                      className="inline-flex items-center gap-1 rounded bg-amber-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-amber-700"
                    >
                      <ImagePlus className="h-3 w-3" />
                      写真を追加
                    </button>
                    {!wood.hasModel && (
                      <button
                        type="button"
                        onClick={() => editModelInputRef.current?.click()}
                        className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100"
                      >
                        <FileUp className="h-3 w-3 text-amber-600" />
                        {newModel ? '3D選択済' : '3Dモデル追加'}
                      </button>
                    )}
                  </div>
                  <input
                    ref={editPhotoInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files) void handleEditAddPhotos(e.target.files)
                      e.target.value = ''
                    }}
                  />
                  <input
                    ref={editModelInputRef}
                    type="file"
                    accept=".glb,.obj"
                    className="hidden"
                    onChange={(e) => {
                      void handleAttachModelInEdit(e.target.files?.[0])
                      e.target.value = ''
                    }}
                  />
                </div>
                {editPhotos.length > 0 && (
                  <div className="max-h-36 space-y-1.5 overflow-y-auto">
                    {editPhotos.map((p, idx) => (
                      <div
                        key={p.id}
                        className="flex items-center gap-1.5 rounded border border-stone-200 bg-white p-1"
                      >
                        <img src={p.url} alt={p.name} className="h-9 w-12 rounded object-cover" />
                        <input
                          type="text"
                          value={p.caption}
                          placeholder={`写真${idx + 1}の説明`}
                          onChange={(e) => {
                            const val = e.target.value
                            setEditPhotos((prev) =>
                              prev.map((x) => (x.id === p.id ? { ...x, caption: val } : x)),
                            )
                            setPhotosDirty(true)
                          }}
                          className="min-w-0 flex-1 rounded border border-stone-200 px-1.5 py-0.5 text-xs"
                        />
                        <button
                          type="button"
                          title="カード表紙サムネイルに設定"
                          onClick={() => setEditForm((f) => ({ ...f, thumbnail: p.url }))}
                          className="rounded p-1 text-stone-400 hover:bg-amber-50 hover:text-amber-600"
                        >
                          <Star className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="写真を削除"
                          onClick={() => {
                            setEditPhotos((prev) => prev.filter((x) => x.id !== p.id))
                            setPhotosDirty(true)
                          }}
                          className="rounded p-1 text-stone-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">樹種</label>
                  <select
                    value={editForm.species}
                    onChange={(e) => handleEditSpeciesChange(e.target.value as Species)}
                    className={inputClass}
                  >
                    {SPECIES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">
                    密度 [kg/m³]
                  </label>
                  <input
                    type="number"
                    min={100}
                    max={1500}
                    value={editForm.densityKgM3}
                    onChange={(e) => handleEditDensityChange(Number(e.target.value))}
                    className={inputClass}
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">長さ L [mm]</label>
                  <input
                    type="number"
                    min={1}
                    value={editForm.lengthMm}
                    onChange={(e) => setEditForm((p) => ({ ...p, lengthMm: e.target.value }))}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">幅 W [mm]</label>
                  <input
                    type="number"
                    min={1}
                    value={editForm.widthMm}
                    onChange={(e) => setEditForm((p) => ({ ...p, widthMm: e.target.value }))}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">厚み H [mm]</label>
                  <input
                    type="number"
                    min={1}
                    value={editForm.thicknessMm}
                    onChange={(e) => setEditForm((p) => ({ ...p, thicknessMm: e.target.value }))}
                    className={inputClass}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">産地</label>
                  <input
                    list="origin-presets-modal"
                    value={editForm.origin}
                    placeholder="例: 奈良県吉野"
                    onChange={(e) => setEditForm((p) => ({ ...p, origin: e.target.value }))}
                    className={inputClass}
                  />
                  <datalist id="origin-presets-modal">
                    {ORIGIN_PRESETS.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">
                    入手年 [西暦]
                  </label>
                  <input
                    type="number"
                    min={1800}
                    max={2100}
                    placeholder="例: 2025"
                    value={editForm.acquiredYear}
                    onChange={(e) => setEditForm((p) => ({ ...p, acquiredYear: e.target.value }))}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">
                    構造健全率 [%]
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    placeholder="0〜100"
                    value={editForm.structuralSoundness}
                    onChange={(e) =>
                      setEditForm((p) => ({ ...p, structuralSoundness: e.target.value }))
                    }
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">含水率 [%]</label>
                  <input
                    type="number"
                    min={0}
                    max={200}
                    step="any"
                    placeholder="例: 14.5"
                    value={editForm.moistureContent}
                    onChange={(e) =>
                      setEditForm((p) => ({ ...p, moistureContent: e.target.value }))
                    }
                    className={inputClass}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">重さ [kg]</label>
                  <div className="flex gap-1">
                    <input
                      type="number"
                      step="any"
                      value={editForm.weightKg}
                      onChange={(e) => setEditForm((p) => ({ ...p, weightKg: e.target.value }))}
                      className={inputClass}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const w = computeWeightKg(volumeM3, editForm.densityKgM3)
                        setEditForm((p) => ({ ...p, weightKg: String(w) }))
                      }}
                      className="flex shrink-0 items-center gap-0.5 rounded-md border border-amber-600 px-2 py-1 text-xs text-amber-800 hover:bg-amber-50"
                    >
                      <Scale className="h-3 w-3" />
                      再推計
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">
                    ヤング係数 [GPa]
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={editForm.youngGPa}
                    onChange={(e) => setEditForm((p) => ({ ...p, youngGPa: e.target.value }))}
                    className={inputClass}
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">
                  状態・備考メモ
                </label>
                <input
                  value={editForm.conditionNote}
                  placeholder="例: 片面にほぞ穴あり・乾燥良好"
                  onChange={(e) => setEditForm((p) => ({ ...p, conditionNote: e.target.value }))}
                  className={inputClass}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">保管場所</label>
                <input
                  list="storage-presets-modal"
                  value={editForm.storage}
                  onChange={(e) => setEditForm((p) => ({ ...p, storage: e.target.value }))}
                  className={inputClass}
                />
                <datalist id="storage-presets-modal">
                  {STORAGE_PRESETS.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">
                  位置情報（マップピン座標メモ）
                </label>
                <input
                  value={editForm.storageMap}
                  onChange={(e) => setEditForm((p) => ({ ...p, storageMap: e.target.value }))}
                  className={inputClass}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">
                  入手先・問い合わせ先
                </label>
                <input
                  list="supplier-presets-modal"
                  value={editForm.supplier}
                  onChange={(e) => setEditForm((p) => ({ ...p, supplier: e.target.value }))}
                  className={inputClass}
                />
                <datalist id="supplier-presets-modal">
                  {SUPPLIER_PRESETS.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="flex-1">
                  <label className="mb-1 block text-xs font-medium text-stone-600">
                    編集用パスワード（変更または解除）
                  </label>
                  <input
                    type="password"
                    placeholder={
                      editForm.keepHashedPassword
                        ? '変更する場合のみ新パスワードを入力'
                        : 'パスワード（空にすると解除）'
                    }
                    value={editForm.password}
                    onChange={(e) =>
                      setEditForm((p) => ({
                        ...p,
                        password: e.target.value,
                        keepHashedPassword: false,
                      }))
                    }
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">色味</label>
                  <input
                    type="color"
                    value={editForm.colorHex}
                    onChange={(e) =>
                      setEditForm((p) => ({ ...p, colorHex: e.target.value.toUpperCase() }))
                    }
                    className="h-8 w-12 cursor-pointer rounded border border-stone-300 bg-white p-0.5"
                  />
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  onClick={() => setIsEditing(false)}
                  className="flex-1 rounded-lg border border-stone-300 py-2 text-sm text-stone-600 hover:bg-stone-50"
                >
                  キャンセル
                </button>
                <button
                  onClick={() => void handleSaveEdit()}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-amber-600 py-2 text-sm font-medium text-white hover:bg-amber-700"
                >
                  <Save className="h-4 w-4" />
                  変更を保存
                </button>
              </div>
            </div>
          ) : (
            /* 通常詳細表示モード */
            <dl className="flex-1 overflow-y-auto px-4 py-2">
              <Row label="樹種">
                <span className="inline-flex items-center gap-1.5 font-bold text-stone-900">
                  {wood.species}
                </span>
              </Row>

              <Row label="産地">{wood.origin || '未設定'}</Row>

              <Row label="入手年">
                {wood.acquiredYear !== null ? `${wood.acquiredYear} 年` : '未設定'}
              </Row>

              <Row label="構造健全率">
                {wood.structuralSoundness !== null ? (
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-bold ${
                        wood.structuralSoundness >= 80
                          ? 'bg-emerald-100 text-emerald-900'
                          : wood.structuralSoundness >= 50
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-red-100 text-red-900'
                      }`}
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {wood.structuralSoundness}%
                    </span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-stone-200">
                      <div
                        className={`h-full ${
                          wood.structuralSoundness >= 80
                            ? 'bg-emerald-500'
                            : wood.structuralSoundness >= 50
                              ? 'bg-amber-500'
                              : 'bg-red-500'
                        }`}
                        style={{ width: `${wood.structuralSoundness}%` }}
                      />
                    </div>
                  </div>
                ) : (
                  '未設定'
                )}
              </Row>

              <Row label="含水率">
                {wood.moistureContent !== null ? `${wood.moistureContent} %` : '未設定'}
              </Row>

              <Row label="最適概形">
                <div className="space-y-1">
                  <span className="inline-flex items-center gap-1.5 rounded bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900">
                    <Shapes className="h-3.5 w-3.5 text-amber-700" />
                    {wood.approxShape ?? '直方体'}
                  </span>
                  <div className="text-xs font-medium text-stone-700">
                    {wood.approxDimensionsText ||
                      `${wood.lengthMm} × ${wood.widthMm} × ${wood.thicknessMm} mm`}
                  </div>
                </div>
              </Row>

              <Row label={wood.hasModel ? '実体積 (3D)' : '推定体積'}>
                <span className="font-bold text-amber-900">
                  {(wood.actualVolumeM3 || volumeM3).toFixed(4)} m³
                </span>
                <span className="ml-1 text-xs text-stone-400">
                  {wood.hasModel ? '（メッシュ直接計算）' : '（外形寸法換算）'}
                </span>
              </Row>

              <Row label="外形寸法">
                <div>
                  {wood.lengthMm} × {wood.widthMm} × {wood.thicknessMm} mm
                  <span className="ml-2 text-xs text-stone-500">
                    （短手断面積: {crossSectionAreaCm2(wood)} cm²）
                  </span>
                </div>
              </Row>

              <Row label="設定密度">
                {wood.densityKgM3 ?? (SPECIES_DEFAULT_DENSITY[wood.species] ?? 450)} kg/m³
              </Row>

              <Row label="重さ">
                {wood.weightKg !== null ? `${wood.weightKg} kg` : '未設定'}
              </Row>

              <Row label="ヤング係数">
                {wood.youngGPa !== null ? `${wood.youngGPa} GPa` : '未設定'}
              </Row>

              <Row label="色味">
                <span className="inline-flex items-center gap-2">
                  <span
                    className="inline-block h-4 w-4 rounded-full border border-stone-300 shadow-inner"
                    style={{ background: wood.colorHex }}
                  />
                  <span className="font-semibold">{wood.colorFamily}</span>
                  <code className="text-xs text-stone-500">{wood.colorHex}</code>
                </span>
              </Row>

              {wood.conditionNote && <Row label="状態・備考">{wood.conditionNote}</Row>}

              <Row label="保管場所">{wood.storage || '未設定'}</Row>

              <Row label="位置メモ">
                {wood.storageMap || '—'}
                {mapUrl && (
                  <a
                    href={mapUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="ml-2 inline-flex items-center gap-0.5 text-xs text-amber-700 underline hover:text-amber-900"
                  >
                    地図で開く <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </Row>

              <Row label="入手先・問合せ先">{wood.supplier || '未設定'}</Row>
              <Row label="実物写真">
                {photos.length > 0 || wood.photoCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setViewMode('photo')}
                    className="inline-flex items-center gap-1 rounded bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                  >
                    <Camera className="h-3.5 w-3.5" /> {photos.length || wood.photoCount} 枚を表示
                  </button>
                ) : (
                  <span className="text-xs text-stone-400">未登録</span>
                )}
              </Row>
              <Row label="元3Dデータ">
                {wood.hasModel && wood.format !== 'none' ? (
                  <span className="inline-flex items-center gap-2">
                    {wood.format.toUpperCase()}
                    <button
                      onClick={onDownloadModel}
                      className="inline-flex items-center gap-1 rounded bg-stone-100 px-2 py-0.5 text-xs text-stone-700 hover:bg-stone-200"
                    >
                      <Download className="h-3 w-3" /> ダウンロード
                    </button>
                  </span>
                ) : (
                  <span className="text-xs text-stone-400">未登録（写真のみ）</span>
                )}
              </Row>
              <Row label="登録日時">{new Date(wood.createdAt).toLocaleString('ja-JP')}</Row>
            </dl>
          )}

          {/* アクションボタンバー */}
          {!isEditing && !showPasswordDialog && (
            <div className="space-y-2 border-t border-stone-200 p-4">
              <div className="flex gap-2">
                <button
                  onClick={() => void onContact()}
                  disabled={!contact}
                  className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-stone-800 px-3 py-2 text-sm font-medium text-white transition hover:bg-stone-700 disabled:opacity-40"
                >
                  {contact?.kind === 'tel' ? (
                    <Phone className="h-4 w-4" />
                  ) : contact?.kind === 'text' ? (
                    <Copy className="h-4 w-4" />
                  ) : contact?.kind === 'url' ? (
                    <ExternalLink className="h-4 w-4" />
                  ) : (
                    <Mail className="h-4 w-4" />
                  )}
                  問い合わせ先へ連絡する
                </button>

                <button
                  onClick={handleStartEdit}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-700 shadow-sm transition hover:bg-stone-50"
                  title="部材情報を再編集"
                >
                  <Edit3 className="h-4 w-4 text-stone-600" />
                  情報を編集
                </button>
              </div>

              <button
                onClick={() => (inList ? removeFromDesign(wood.id) : addToDesign(wood.id))}
                className={`flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 font-medium transition ${
                  inList
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'bg-amber-600 text-white hover:bg-amber-700'
                }`}
              >
                {inList ? <Check className="h-4 w-4" /> : <ClipboardPlus className="h-4 w-4" />}
                {inList ? '設計リストに追加済み（クリックで外す）' : '設計リストに追加する'}
              </button>

              <div className="flex items-center justify-between pt-1">
                {wood.hasModel ? (
                  <button
                    onClick={onDownloadModel}
                    className="flex items-center gap-1 text-xs text-stone-500 hover:text-amber-800"
                  >
                    <Download className="h-3.5 w-3.5" /> 3Dファイルをダウンロード
                  </button>
                ) : (
                  <span className="text-xs text-stone-400">3Dデータなし</span>
                )}
                <button
                  onClick={() => void onDelete()}
                  className="flex items-center gap-1 text-xs text-red-600 hover:text-red-800"
                >
                  <Trash2 className="h-3.5 w-3.5" /> この部材を削除
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
