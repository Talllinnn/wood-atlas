import {
  getAllWoods,
  getDB,
  getMeta,
  resolveCatalogUrl,
  resolveModelEntry,
  resolveWoodPhotos,
  sanitizeWoodRecord,
  setMeta,
} from '../db/db'
import type { RemotePhotoRef, WoodRecord } from '../types/wood'
import { buildZipBlob, type ZipFileEntry } from './zip'

export interface PublishedCatalog {
  version: number
  publishedAt: number
  woods: WoodRecord[]
}

/** パスワードの SHA-256 ハッシュ化（公開JSONに平文パスワードを残さないため） */
export async function hashPassword(plain: string): Promise<string> {
  if (!plain) return ''
  if (plain.startsWith('sha256:')) return plain
  const buf = new TextEncoder().encode(plain)
  const digest = await crypto.subtle.digest('SHA-256', buf)
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  return `sha256:${hex}`
}

/** 平文パスワードおよび `sha256:` ハッシュ形式の両方に対応したパスワード照合 */
export async function verifyWoodPassword(input: string, stored?: string): Promise<boolean> {
  if (!stored || stored.trim() === '') return true
  if (stored.startsWith('sha256:')) {
    const hashed = await hashPassword(input)
    return hashed === stored
  }
  return input === stored
}

function safeFileSegment(id: string): string {
  return id.replace(/[\\/:*?"<>|\s]+/g, '_')
}

/**
 * 起動時に `./catalog/catalog.json` が公開されていれば読み込み、IndexedDBへ同期する。
 * 戻り値: 公開カタログが有効に読み込まれた場合は true、空または未配置の場合は false。
 */
export async function syncPublishedCatalog(seedIds: readonly string[]): Promise<boolean> {
  try {
    const res = await fetch(resolveCatalogUrl('catalog/catalog.json'), { cache: 'no-cache' })
    if (!res.ok) return false
    const data = (await res.json()) as Partial<PublishedCatalog>
    if (!data || !Array.isArray(data.woods) || data.woods.length === 0) {
      return false
    }

    const publishedAt = Number(data.publishedAt) || 1
    const prevVersion = (await getMeta<number>('publishedCatalogAt')) ?? 0
    const db = await getDB()
    const existingAll = await db.getAll('woods')

    // 初回、または新しいカタログが公開された場合に同期
    if (existingAll.length === 0 || publishedAt > prevVersion) {
      const tx = db.transaction(['woods', 'models'], 'readwrite')
      const woodsStore = tx.objectStore('woods')
      const modelsStore = tx.objectStore('models')

      // 初期ダミーデータ(SEEDS)のみが残っていた場合は公開カタログに置き換えるためクリーンアップ
      const wasOnlyDummySeeded = await getMeta<boolean>('dummySeedOnly')
      if (wasOnlyDummySeeded) {
        const incomingIds = new Set(data.woods.map((w) => w.id))
        for (const sid of seedIds) {
          if (!incomingIds.has(sid)) {
            await woodsStore.delete(sid)
            await modelsStore.delete(sid)
          }
        }
      }

      for (const raw of data.woods) {
        const cur = await woodsStore.get(raw.id)
        // ローカル側でより新しく編集されたデータがあればローカルを優先
        if (cur && cur.updatedAt > (raw.updatedAt || 0) && prevVersion > 0) {
          continue
        }
        await woodsStore.put(sanitizeWoodRecord(raw))
      }

      await tx.done
      await setMeta('publishedCatalogAt', publishedAt)
      await setMeta('dummySeedOnly', false)
      await setMeta('seeded', true)
    }

    return true
  } catch {
    return false
  }
}

export interface CatalogExportBundle {
  catalogJson: string
  files: ZipFileEntry[]
  woodCount: number
  modelCount: number
  photoCount: number
}

/**
 * 現在登録されている全木材データ・3Dモデル・写真を GitHub Pages 公開用 (`public/catalog/`) のファイル構成に変換
 */
export async function buildCatalogExportBundle(options?: {
  stripPasswords?: boolean
}): Promise<CatalogExportBundle> {
  const stripPasswords = options?.stripPasswords ?? false
  const woods = await getAllWoods()
  const files: ZipFileEntry[] = []
  const exportedWoods: WoodRecord[] = []
  let modelCount = 0
  let photoCount = 0

  for (const w of woods) {
    const safeId = safeFileSegment(w.id)
    let remoteModelUrl: string | undefined = w.remoteModelUrl
    let hasModel = w.hasModel && w.format !== 'none'

    // 1. 3Dモデルの収集
    if (hasModel && w.format !== 'none') {
      try {
        const modelEntry = await resolveModelEntry(w)
        if (modelEntry) {
          const modelRel = `catalog/models/${safeId}.${modelEntry.format}`
          const bytes = new Uint8Array(await modelEntry.blob.arrayBuffer())
          files.push({ path: modelRel, data: bytes })
          remoteModelUrl = modelRel
          modelCount++
        } else {
          hasModel = false
        }
      } catch {
        hasModel = false
      }
    }

    // 2. 写真の収集
    const remotePhotos: RemotePhotoRef[] = []
    try {
      const photos = await resolveWoodPhotos(w)
      for (let i = 0; i < photos.length; i++) {
        const p = photos[i]
        let blob = p.blob
        if (!blob && p.remoteUrl) {
          const r = await fetch(p.remoteUrl)
          if (r.ok) blob = await r.blob()
        }
        if (blob) {
          const photoRel = `catalog/photos/${safeId}_${i + 1}.jpg`
          const bytes = new Uint8Array(await blob.arrayBuffer())
          files.push({ path: photoRel, data: bytes })
          remotePhotos.push({
            id: p.id,
            url: photoRel,
            caption: p.caption,
            name: p.name || `${safeId}_${i + 1}.jpg`,
          })
          photoCount++
        }
      }
    } catch {
      // ignore missing remote photo
    }

    const exportedPassword = stripPasswords
      ? ''
      : w.password
        ? await hashPassword(w.password)
        : ''

    exportedWoods.push(
      sanitizeWoodRecord({
        ...w,
        hasModel,
        format: hasModel ? w.format : 'none',
        remoteModelUrl,
        photoCount: remotePhotos.length,
        remotePhotos,
        password: exportedPassword,
      }),
    )
  }

  const catalogObj: PublishedCatalog = {
    version: 1,
    publishedAt: Date.now(),
    woods: exportedWoods,
  }
  const catalogJson = JSON.stringify(catalogObj, null, 2)
  // 全モデル・写真の書き込み完了後に catalog.json が確定するよう末尾に追加
  files.push({
    path: 'catalog/catalog.json',
    data: new TextEncoder().encode(catalogJson),
  })

  return {
    catalogJson,
    files,
    woodCount: exportedWoods.length,
    modelCount,
    photoCount,
  }
}

/** 公開用カタログ一式を `wood-atlas-catalog.zip` としてダウンロード */
export async function downloadCatalogZip(options?: {
  stripPasswords?: boolean
}): Promise<CatalogExportBundle> {
  const bundle = await buildCatalogExportBundle(options)
  const zipBlob = buildZipBlob(bundle.files)
  const url = URL.createObjectURL(zipBlob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'wood-atlas-catalog.zip'
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
  return bundle
}

/** ローカル開発サーバー (`npm.cmd run dev`) の自動書き出しAPIが利用可能か確認 */
export async function checkLocalPublishServer(): Promise<{
  available: boolean
  targetDir: string | null
}> {
  try {
    const res = await fetch('/__api/publish-catalog/status', { cache: 'no-store' })
    if (!res.ok) return { available: false, targetDir: null }
    const data = (await res.json()) as { available?: boolean; targetDir?: string }
    return {
      available: Boolean(data.available),
      targetDir: data.targetDir ?? null,
    }
  } catch {
    return { available: false, targetDir: null }
  }
}

/**
 * ローカル開発サーバー経由で `public/catalog/` フォルダへ直接ファイルを自動保存する。
 * ブラウザのフォルダ選択ダイアログを使わないため、`.gemini` 等の隠し・システム保護フォルダ制限を受けない。
 */
export async function publishCatalogViaLocalServer(options?: {
  stripPasswords?: boolean
  onProgress?: (done: number, total: number) => void
}): Promise<CatalogExportBundle & { targetDir: string }> {
  const bundle = await buildCatalogExportBundle(options)

  const beginRes = await fetch('/__api/publish-catalog/begin', { method: 'POST' })
  if (!beginRes.ok) {
    throw new Error('ローカルサーバーへの書き出し初期化に失敗しました')
  }
  const beginJson = (await beginRes.json()) as { ok?: boolean; targetDir?: string; error?: string }
  if (!beginJson.ok) {
    throw new Error(beginJson.error || '書き出し初期化エラー')
  }

  for (let i = 0; i < bundle.files.length; i++) {
    const entry = bundle.files[i]
    options?.onProgress?.(i, bundle.files.length)
    const payload = new Uint8Array(new ArrayBuffer(entry.data.byteLength))
    payload.set(entry.data)
    const fileRes = await fetch(
      `/__api/publish-catalog/file?path=${encodeURIComponent(entry.path)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: payload,
      },
    )
    if (!fileRes.ok) {
      const errJson = (await fileRes.json().catch(() => ({}))) as { error?: string }
      throw new Error(errJson.error || `${entry.path} の保存に失敗しました`)
    }
  }
  options?.onProgress?.(bundle.files.length, bundle.files.length)

  return {
    ...bundle,
    targetDir: beginJson.targetDir ?? 'public/catalog',
  }
}

interface FileSystemWritableLike {
  write: (data: Uint8Array | string) => Promise<void>
  close: () => Promise<void>
}
interface FileHandleLike {
  createWritable: () => Promise<FileSystemWritableLike>
}
interface DirectoryHandleLike {
  name: string
  getDirectoryHandle: (name: string, opts?: { create?: boolean }) => Promise<DirectoryHandleLike>
  getFileHandle: (name: string, opts?: { create?: boolean }) => Promise<FileHandleLike>
}

/**
 * Chrome / Edge の File System Access API を用いて、選択された `public` フォルダ（またはプロジェクトルート）配下の
 * `catalog/` フォルダへ直接ファイルを書き出す。
 */
export async function writeCatalogToDirectory(options?: {
  stripPasswords?: boolean
}): Promise<CatalogExportBundle> {
  const picker = (
    window as Window & {
      showDirectoryPicker?: (opts?: { mode?: 'readwrite' }) => Promise<DirectoryHandleLike>
    }
  ).showDirectoryPicker
  if (!picker) {
    throw new Error('お使いのブラウザはフォルダ直接書き出しに対応していません。ZIPダウンロードをご利用ください。')
  }

  const rootDir = await picker({ mode: 'readwrite' })
  const bundle = await buildCatalogExportBundle(options)

  // ユーザーが `wood-atlas` ルートを選んだ場合は `public` の中へ、`public` を選んだ場合はそのまま `catalog` を作る
  let targetParent = rootDir
  if (rootDir.name !== 'public' && rootDir.name !== 'catalog') {
    try {
      targetParent = await rootDir.getDirectoryHandle('public', { create: false })
    } catch {
      targetParent = rootDir
    }
  }

  for (const entry of bundle.files) {
    // entry.path は "catalog/catalog.json" や "catalog/models/A1.glb"
    const segments = entry.path.split('/')
    const startIdx = targetParent.name === 'catalog' && segments[0] === 'catalog' ? 1 : 0
    let dir = targetParent
    for (let i = startIdx; i < segments.length - 1; i++) {
      dir = await dir.getDirectoryHandle(segments[i], { create: true })
    }
    const fileName = segments[segments.length - 1]
    const fileHandle = await dir.getFileHandle(fileName, { create: true })
    const writable = await fileHandle.createWritable()
    const out = new Uint8Array(new ArrayBuffer(entry.data.byteLength))
    out.set(entry.data)
    await writable.write(out)
    await writable.close()
  }

  return bundle
}
