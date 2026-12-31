import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import {
  SPECIES_DEFAULT_DENSITY,
  normalizeApproxShape,
  type ModelFormat,
  type WoodRecord,
} from '../types/wood'

export interface ModelEntry {
  id: string
  blob: Blob
  format: 'glb' | 'obj'
}

export interface PhotoEntry {
  id: string
  woodId: string
  order: number
  blob: Blob
  caption: string
  name: string
}

export interface PhotoInput {
  id: string
  blob: Blob
  caption: string
  name: string
}

interface WoodDB extends DBSchema {
  woods: { key: string; value: WoodRecord }
  models: { key: string; value: ModelEntry }
  photos: {
    key: string
    value: PhotoEntry
    indexes: { 'by-wood': string }
  }
  meta: { key: string; value: unknown }
}

let dbPromise: Promise<IDBPDatabaseAlias> | null = null
type IDBPDatabaseAlias = IDBPDatabase<WoodDB>

export function getDB(): Promise<IDBPDatabaseAlias> {
  dbPromise ??= openDB<WoodDB>('wood-atlas', 2, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        db.createObjectStore('woods', { keyPath: 'id' })
        db.createObjectStore('models', { keyPath: 'id' })
        db.createObjectStore('meta')
      }
      if (oldVersion < 2) {
        if (!db.objectStoreNames.contains('photos')) {
          const photoStore = db.createObjectStore('photos', { keyPath: 'id' })
          photoStore.createIndex('by-wood', 'woodId')
        }
      }
    },
  })
  return dbPromise
}

export function resolveCatalogUrl(path: string): string {
  if (/^(data:|blob:|https?:\/\/)/i.test(path)) return path
  const clean = path.replace(/^\.?\//, '')
  const base = import.meta.env.BASE_URL || './'
  return `${base.endsWith('/') ? base : `${base}/`}${clean}`
}

/** 既存レコードの新プロパティに対するセーフティフォールバック */
export function sanitizeWoodRecord(raw: WoodRecord): WoodRecord {
  const density =
    raw.densityKgM3 ?? (raw.species ? SPECIES_DEFAULT_DENSITY[raw.species] : 450) ?? 450
  const boxM3 = raw.lengthMm * raw.widthMm * raw.thicknessMm * 1e-9
  const actualVol = raw.actualVolumeM3 ?? (boxM3 > 0 ? boxM3 * 0.8 : 0.01)
  const approxShape = normalizeApproxShape(raw.approxShape)
  const approxVol = raw.approxVolumeM3 ?? Math.max(boxM3, actualVol)
  const approxDims = raw.approxDimensionsText
    ? raw.approxDimensionsText.replace(/四角柱/g, '直方体')
    : `${raw.lengthMm} × ${raw.widthMm} × ${raw.thicknessMm} mm`

  const format: ModelFormat =
    raw.format === 'glb' || raw.format === 'obj' || raw.format === 'none' ? raw.format : 'glb'
  const hasModel = raw.hasModel ?? format !== 'none'
  const photoCount =
    typeof raw.photoCount === 'number' ? raw.photoCount : (raw.remotePhotos?.length ?? 0)

  const soundness =
    raw.structuralSoundness !== undefined && raw.structuralSoundness !== null
      ? Math.max(0, Math.min(100, Math.round(Number(raw.structuralSoundness) * 10) / 10))
      : null

  return {
    ...raw,
    format,
    hasModel,
    photoCount,
    densityKgM3: density,
    actualVolumeM3: actualVol,
    approxShape,
    approxVolumeM3: approxVol,
    approxDimensionsText: approxDims,
    origin: raw.origin ?? '',
    acquiredYear: raw.acquiredYear ?? null,
    structuralSoundness: Number.isFinite(soundness) ? soundness : null,
    moistureContent:
      raw.moistureContent !== undefined &&
      raw.moistureContent !== null &&
      Number.isFinite(Number(raw.moistureContent))
        ? Number(raw.moistureContent)
        : null,
    conditionNote: raw.conditionNote ?? '',
    password: raw.password ?? '',
    originalFileName:
      raw.originalFileName ?? (format !== 'none' ? `${raw.id}.${format}` : `${raw.id}.jpg`),
  }
}

export async function getAllWoods(): Promise<WoodRecord[]> {
  const db = await getDB()
  const records = await db.getAll('woods')
  return records.map(sanitizeWoodRecord)
}

export async function getWood(id: string): Promise<WoodRecord | undefined> {
  const db = await getDB()
  const rec = await db.get('woods', id)
  return rec ? sanitizeWoodRecord(rec) : undefined
}

export async function getModelEntry(id: string): Promise<ModelEntry | undefined> {
  const db = await getDB()
  return db.get('models', id)
}

/**
 * ローカルIndexedDBに3Dモデルがあればそれを返し、無ければ公開カタログの remoteModelUrl から取得する
 */
export async function resolveModelEntry(wood: WoodRecord): Promise<ModelEntry | undefined> {
  if (!wood.hasModel || wood.format === 'none') return undefined
  const local = await getModelEntry(wood.id)
  if (local) return local
  if (wood.remoteModelUrl) {
    const res = await fetch(resolveCatalogUrl(wood.remoteModelUrl))
    if (!res.ok) throw new Error(`公開3Dモデルの取得に失敗しました (${res.status})`)
    const blob = await res.blob()
    return { id: wood.id, blob, format: wood.format }
  }
  return undefined
}

export async function getWoodPhotos(woodId: string): Promise<PhotoEntry[]> {
  const db = await getDB()
  const items = await db.getAllFromIndex('photos', 'by-wood', woodId)
  return items.sort((a, b) => a.order - b.order)
}

export interface ResolvedPhoto {
  id: string
  blob?: Blob
  remoteUrl?: string
  caption: string
  name: string
}

/**
 * ローカルIndexedDBの写真、または公開カタログの remotePhotos を解決して返す
 */
export async function resolveWoodPhotos(wood: WoodRecord): Promise<ResolvedPhoto[]> {
  const local = await getWoodPhotos(wood.id)
  if (local.length > 0) {
    return local.map((p) => ({
      id: p.id,
      blob: p.blob,
      caption: p.caption,
      name: p.name,
    }))
  }
  if (wood.remotePhotos && wood.remotePhotos.length > 0) {
    return wood.remotePhotos.map((p) => ({
      id: p.id,
      remoteUrl: resolveCatalogUrl(p.url),
      caption: p.caption,
      name: p.name,
    }))
  }
  return []
}

/** メタデータ・3Dモデル(Blob)・写真群(Blob[])を1トランザクションで保存 */
export async function putWood(
  record: WoodRecord,
  model?: { blob: Blob; format: 'glb' | 'obj' } | null,
  photos?: PhotoInput[],
): Promise<void> {
  const db = await getDB()
  const tx = db.transaction(['woods', 'models', 'photos'], 'readwrite')

  const nextRecord: WoodRecord = { ...record }

  if (model) {
    await tx.objectStore('models').put({
      id: record.id,
      blob: model.blob,
      format: model.format,
    })
    nextRecord.hasModel = true
    nextRecord.format = model.format
  }

  if (photos !== undefined) {
    const photoStore = tx.objectStore('photos')
    const oldKeys = await photoStore.index('by-wood').getAllKeys(record.id)
    for (const k of oldKeys) {
      await photoStore.delete(k)
    }
    for (let i = 0; i < photos.length; i++) {
      const p = photos[i]
      await photoStore.put({
        id: p.id,
        woodId: record.id,
        order: i,
        blob: p.blob,
        caption: p.caption,
        name: p.name,
      })
    }
    nextRecord.photoCount = photos.length
    if (photos.length > 0) {
      delete nextRecord.remotePhotos
    }
  }

  await tx.objectStore('woods').put(sanitizeWoodRecord(nextRecord))
  await tx.done
}

/** 既存レコードへ属性を部分更新（CSVインポート用） */
export async function patchWoods(
  list: { id: string; patch: Partial<WoodRecord> }[],
): Promise<number> {
  const db = await getDB()
  const tx = db.transaction('woods', 'readwrite')
  const store = tx.objectStore('woods')
  let count = 0
  for (const { id, patch } of list) {
    const cur = await store.get(id)
    if (!cur) continue
    const updated = sanitizeWoodRecord({
      ...cur,
      ...patch,
      id: cur.id,
      updatedAt: Date.now(),
    })
    await store.put(updated)
    count++
  }
  await tx.done
  return count
}

export async function deleteWood(id: string): Promise<void> {
  const db = await getDB()
  const tx = db.transaction(['woods', 'models', 'photos'], 'readwrite')
  await tx.objectStore('woods').delete(id)
  await tx.objectStore('models').delete(id)
  const photoStore = tx.objectStore('photos')
  const oldKeys = await photoStore.index('by-wood').getAllKeys(id)
  for (const k of oldKeys) {
    await photoStore.delete(k)
  }
  await tx.done
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const db = await getDB()
  return (await db.get('meta', key)) as T | undefined
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  const db = await getDB()
  await db.put('meta', value, key)
}
