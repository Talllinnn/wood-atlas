import { DEFAULT_WOOD_COLOR } from '../types/wood'

export interface ProcessedPhoto {
  blob: Blob
  previewDataUrl: string
  thumbnailDataUrl: string
  dominantHex: string
  width: number
  height: number
}

function rgbToHex(r: number, g: number, b: number): string {
  const h = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')
  return `#${h(r)}${h(g)}${h(b)}`.toUpperCase()
}

function loadImageElement(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('画像ファイルを読み込めませんでした'))
    }
    img.src = url
  })
}

/**
 * アップロードされた写真ファイルを長辺最大 maxEdge (既定1600px) にリサイズ・JPEG圧縮し、
 * カード用サムネイル(360x270)および中央領域からの代表木目色(HEX)を同時抽出する。
 */
export async function processPhotoFile(
  file: File | Blob,
  maxEdge = 1600,
  quality = 0.84,
): Promise<ProcessedPhoto> {
  const img = await loadImageElement(file)
  const srcW = Math.max(1, img.naturalWidth || img.width)
  const srcH = Math.max(1, img.naturalHeight || img.height)

  const scale = Math.min(1, maxEdge / Math.max(srcW, srcH))
  const dstW = Math.max(1, Math.round(srcW * scale))
  const dstH = Math.max(1, Math.round(srcH * scale))

  const canvas = document.createElement('canvas')
  canvas.width = dstW
  canvas.height = dstH
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D コンテキストを初期化できませんでした')

  ctx.fillStyle = '#EFE9DF'
  ctx.fillRect(0, 0, dstW, dstH)
  ctx.drawImage(img, 0, 0, dstW, dstH)

  // 中央50%領域から平均色を抽出（背景の映り込みを抑えて木材本体の色味を取得）
  let dominantHex = DEFAULT_WOOD_COLOR
  try {
    const sampleSize = 32
    const sCanvas = document.createElement('canvas')
    sCanvas.width = sampleSize
    sCanvas.height = sampleSize
    const sCtx = sCanvas.getContext('2d', { willReadFrequently: true })
    if (sCtx) {
      const cropX = srcW * 0.25
      const cropY = srcH * 0.25
      const cropW = Math.max(1, srcW * 0.5)
      const cropH = Math.max(1, srcH * 0.5)
      sCtx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, sampleSize, sampleSize)
      const data = sCtx.getImageData(0, 0, sampleSize, sampleSize).data
      let r = 0
      let g = 0
      let b = 0
      let n = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 16) continue
        r += data[i]
        g += data[i + 1]
        b += data[i + 2]
        n++
      }
      if (n > 0) dominantHex = rgbToHex(r / n, g / n, b / n)
    }
  } catch {
    // ignore color sampling error
  }

  // カード表示用 360x270 サムネイル（センタークロップ cover）
  const thumbW = 360
  const thumbH = 270
  const tCanvas = document.createElement('canvas')
  tCanvas.width = thumbW
  tCanvas.height = thumbH
  const tCtx = tCanvas.getContext('2d')!
  tCtx.fillStyle = '#EFE9DF'
  tCtx.fillRect(0, 0, thumbW, thumbH)
  const coverScale = Math.max(thumbW / srcW, thumbH / srcH)
  const drawW = srcW * coverScale
  const drawH = srcH * coverScale
  tCtx.drawImage(img, (thumbW - drawW) / 2, (thumbH - drawH) / 2, drawW, drawH)
  const thumbnailDataUrl = tCanvas.toDataURL('image/jpeg', 0.84)

  const previewDataUrl = canvas.toDataURL('image/jpeg', quality)
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('画像の圧縮に失敗しました'))),
      'image/jpeg',
      quality,
    )
  })

  return {
    blob,
    previewDataUrl,
    thumbnailDataUrl,
    dominantHex,
    width: dstW,
    height: dstH,
  }
}

let photoSeq = 0
export function createPhotoId(woodId = 'photo'): string {
  return `${woodId}_${Date.now()}_${++photoSeq}`
}
