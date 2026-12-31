import * as THREE from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'

export function hashString(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** 決定的な乱数（ID ごとに同じ木目が再現される） */
export function mulberry32(seed: number): () => number {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shade(base: THREE.Color, dl: number): string {
  const hsl = { h: 0, s: 0, l: 0 }
  base.getHSL(hsl, THREE.SRGBColorSpace)
  const c = new THREE.Color().setHSL(
    hsl.h,
    hsl.s,
    Math.max(0.03, Math.min(0.95, hsl.l + dl)),
    THREE.SRGBColorSpace,
  )
  return `#${c.getHexString(THREE.SRGBColorSpace)}`
}

/** 長さ方向に流れる木目風テクスチャ（Canvas） */
function createGrainTexture(hex: string, rand: () => number): THREE.CanvasTexture {
  const W = 1024
  const H = 256
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  const base = new THREE.Color(hex)
  ctx.fillStyle = shade(base, 0)
  ctx.fillRect(0, 0, W, H)

  // 帯状の明暗ムラ
  for (let i = 0; i < 26; i++) {
    const y = rand() * H
    const th = 8 + rand() * 40
    ctx.fillStyle = shade(base, (rand() - 0.5) * 0.12)
    ctx.globalAlpha = 0.35
    ctx.fillRect(0, y, W, th)
  }

  // 年輪（うねる細い線）
  ctx.lineCap = 'round'
  for (let i = 0; i < 150; i++) {
    const y0 = rand() * H
    const amp = 1 + rand() * 6
    const f = 0.003 + rand() * 0.012
    const phase = rand() * 6.28
    ctx.strokeStyle = shade(base, -0.05 - rand() * 0.14)
    ctx.globalAlpha = 0.1 + rand() * 0.28
    ctx.lineWidth = 0.5 + rand() * 2.2
    ctx.beginPath()
    for (let x = 0; x <= W; x += 16) {
      const y = y0 + Math.sin(x * f + phase) * amp
      if (x === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.stroke()
  }

  // 細かな繊維ノイズ
  for (let i = 0; i < 2600; i++) {
    const x = rand() * W
    const y = rand() * H
    const len = 10 + rand() * 60
    ctx.strokeStyle = shade(base, (rand() - 0.5) * 0.18)
    ctx.globalAlpha = 0.12 + rand() * 0.2
    ctx.lineWidth = 0.6
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + len, y + (rand() - 0.5) * 2)
    ctx.stroke()
  }

  // 節（確率的）
  if (rand() < 0.55) {
    const kx = 80 + rand() * (W - 160)
    const ky = 50 + rand() * (H - 100)
    for (let r = 26; r > 2; r -= 3) {
      ctx.globalAlpha = 0.5
      ctx.strokeStyle = shade(base, -0.1 - (26 - r) * 0.008)
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.ellipse(kx, ky, r * 2.4, r, 0, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.globalAlpha = 0.85
    ctx.fillStyle = shade(base, -0.22)
    ctx.beginPath()
    ctx.ellipse(kx, ky, 6, 3, 0, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.globalAlpha = 1
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

/** 木口面（同心円状の年輪） */
function createEndGrainTexture(hex: string, rand: () => number): THREE.CanvasTexture {
  const S = 256
  const canvas = document.createElement('canvas')
  canvas.width = S
  canvas.height = S
  const ctx = canvas.getContext('2d')!
  const base = new THREE.Color(hex)
  ctx.fillStyle = shade(base, 0.04)
  ctx.fillRect(0, 0, S, S)
  const cx = S * (0.2 + rand() * 0.6)
  const cy = S * (0.2 + rand() * 0.6)
  for (let r = 4; r < S * 1.2; r += 2 + rand() * 5) {
    ctx.strokeStyle = shade(base, -0.04 - rand() * 0.12)
    ctx.globalAlpha = 0.5 + rand() * 0.4
    ctx.lineWidth = 0.8 + rand() * 1.8
    ctx.beginPath()
    ctx.ellipse(cx, cy, r, r * (0.85 + rand() * 0.1), 0, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/**
 * 木目風の直方体（メートル単位）。長さ=X, 厚み=Y, 幅=Z。
 * 面の順序: +x, -x (木口), +y, -y, +z, -z (木目面)
 */
export function buildProceduralWood(
  id: string,
  lengthMm: number,
  widthMm: number,
  thicknessMm: number,
  baseHex: string,
): THREE.Mesh {
  const rand = mulberry32(hashString(id))
  const grain = createGrainTexture(baseHex, rand)
  const end = createEndGrainTexture(baseHex, rand)
  const mk = (map: THREE.Texture) =>
    new THREE.MeshStandardMaterial({ map, roughness: 0.82, metalness: 0 })
  const sideMat = mk(grain)
  const endMat = mk(end)
  const geo = new THREE.BoxGeometry(lengthMm / 1000, thicknessMm / 1000, widthMm / 1000)
  const mesh = new THREE.Mesh(geo, [endMat, endMat, sideMat, sideMat, sideMat, sideMat])
  mesh.name = id
  return mesh
}

export async function exportGlb(obj: THREE.Object3D): Promise<Blob> {
  const exporter = new GLTFExporter()
  const result = await exporter.parseAsync(obj, { binary: true })
  return new Blob([result as ArrayBuffer], { type: 'model/gltf-binary' })
}
