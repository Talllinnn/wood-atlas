import * as THREE from 'three'
import {
  DEFAULT_WOOD_COLOR,
  type ApproxShape,
  type ApproxShapeInfo,
  type ColorFamily,
  type SerializedPolyhedron,
} from '../types/wood'
import {
  computeOBB,
  extractSampleVertices,
  fitDetailedApproxShape,
  type DetailedApproxShape,
  type OBBData,
} from './obb'
import { fitPolyhedron, serializePolyhedron, type FittedPolyhedron } from './polyFit'

export interface Analysis {
  /** モデル座標系での BoundingBox / OBB サイズ (x,y,z) */
  rawSize: [number, number, number]
  unitScale: number
  lengthMm: number
  widthMm: number
  thicknessMm: number
  /** 3Dメッシュデータから直接算出した正確な実体積 [m³] */
  actualVolumeM3: number
  /** 最適概形の幾何学ボリューム情報 */
  approxShapeInfo: ApproxShapeInfo
  /** OBBの詳細データ */
  obbData?: OBBData
  /** 最適概形の幾何学パラメータ */
  detailedShape?: DetailedApproxShape
  /** 多面体／不等辺三角形／平行四辺形等の高精度フィッティングデータ */
  polyData?: FittedPolyhedron
  /** DBキャッシュ用シリアライズ済み多面体データ */
  serializedPoly?: SerializedPolyhedron
  colorHex: string
  colorFamily: ColorFamily
  /** マテリアル/テクスチャ/頂点カラーから色を取得できたか */
  colorFound: boolean
}

/** モデル単位の自動判定: 最大辺が10以下ならメートル、それ以外はミリメートルとみなす */
export function detectUnitScale(raw: [number, number, number]): number {
  return Math.max(...raw) <= 10 ? 1000 : 1
}

/** BoundingBox の3辺を 長さ(最大) > 幅 > 厚み に並べ替えて mm 換算 */
export function dimsFromRaw(raw: [number, number, number], unitScale: number) {
  const d = raw.map((v) => Math.round(v * unitScale)).sort((a, b) => b - a)
  return { lengthMm: d[0], widthMm: d[1], thicknessMm: d[2] }
}

export function rgbToHex(r: number, g: number, b: number): string {
  const h = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')
  return `#${h(r)}${h(g)}${h(b)}`.toUpperCase()
}

/** HEX → 色系統の判定 */
export function classifyColor(hex: string): ColorFamily {
  const hsl = { h: 0, s: 0, l: 0 }
  new THREE.Color(hex).getHSL(hsl, THREE.SRGBColorSpace)
  const h = hsl.h * 360
  const { s, l } = hsl
  if (l < 0.2) return '黒褐色'
  if (s < 0.12) return '灰色'
  if (l >= 0.62) return '淡黄色'
  if (l < 0.36) return '濃褐色'
  if (h < 28 || h > 340) return '赤褐色'
  return '黄褐色'
}

/**
 * 3Dメッシュデータから直接算出した正確な実体積 [m³] を計算
 * （符号付き四面体体積の総和: Signed Volume of Triangles）
 * V = (1/6) * sum(v1 . (v2 x v3))
 */
export function computeMeshVolume(obj: THREE.Object3D, unitScale: number): number {
  obj.updateWorldMatrix(true, true)
  let totalSignedVolume = 0

  const p1 = new THREE.Vector3()
  const p2 = new THREE.Vector3()
  const p3 = new THREE.Vector3()

  obj.traverse((child) => {
    const mesh = child as THREE.Mesh
    if (!mesh.isMesh || !mesh.geometry) return

    const geom = mesh.geometry
    const pos = geom.attributes.position
    if (!pos) return

    const index = geom.index
    const matrix = mesh.matrixWorld

    if (index) {
      const count = index.count
      for (let i = 0; i < count; i += 3) {
        const i1 = index.getX(i)
        const i2 = index.getX(i + 1)
        const i3 = index.getX(i + 2)

        p1.fromBufferAttribute(pos, i1).applyMatrix4(matrix)
        p2.fromBufferAttribute(pos, i2).applyMatrix4(matrix)
        p3.fromBufferAttribute(pos, i3).applyMatrix4(matrix)

        // v1 . (v2 x v3)
        const v321 = p1.x * (p2.y * p3.z - p2.z * p3.y) +
                     p1.y * (p2.z * p3.x - p2.x * p3.z) +
                     p1.z * (p2.x * p3.y - p2.y * p3.x)
        totalSignedVolume += v321 / 6.0
      }
    } else {
      const count = pos.count
      for (let i = 0; i < count; i += 3) {
        p1.fromBufferAttribute(pos, i).applyMatrix4(matrix)
        p2.fromBufferAttribute(pos, i + 1).applyMatrix4(matrix)
        p3.fromBufferAttribute(pos, i + 2).applyMatrix4(matrix)

        const v321 = p1.x * (p2.y * p3.z - p2.z * p3.y) +
                     p1.y * (p2.z * p3.x - p2.x * p3.z) +
                     p1.z * (p2.x * p3.y - p2.y * p3.x)
        totalSignedVolume += v321 / 6.0
      }
    }
  })

  let rawVolume = Math.abs(totalSignedVolume)

  // 単位換算:
  // unitScale === 1 (mm座標系) の場合: rawVolume は mm³ なので m³ には * 1e-9
  // unitScale === 1000 (m座標系) の場合: rawVolume は そのまま m³
  let volumeM3 = unitScale === 1 ? rawVolume * 1e-9 : rawVolume

  // BoundingBox との妥当性確認とフォールバック
  const box = new THREE.Box3().setFromObject(obj, true)
  if (!box.isEmpty()) {
    const size = box.getSize(new THREE.Vector3())
    const boxVolM3 = unitScale === 1
      ? (size.x * size.y * size.z) * 1e-9
      : (size.x * size.y * size.z)

    // メッシュが非多様体・開いたシェルなどで計算値がほぼ0またはNaN、あるいはBoxの5倍以上の場合
    if (!Number.isFinite(volumeM3) || volumeM3 <= 1e-9 || volumeM3 > boxVolM3 * 2.5) {
      volumeM3 = boxVolM3 * 0.75 // 角材実効体積フォールバック
    }
  }

  return Number.isFinite(volumeM3) && volumeM3 > 0 ? volumeM3 : 0.001
}

/**
 * 6種の幾何学的ボリューム候補から、
 * 「(V_approx >= V_actual を満たしつつ) |V_approx - V_actual| が最小になる概形」
 * を自動判定して選択する。
 *
 * 候補形状:
 * - 直方体: V = L * W * H (係数 1.0)
 * - 円柱 (断面楕円/丸太): V = (π / 4) * L * W * H (係数 ≈ 0.7854)
 * - 三角柱: V = (1 / 2) * L * W * H (係数 0.5)
 * - 四角錐: V = (1 / 3) * L * W * H (係数 ≈ 0.3333)
 * - 円錐: V = (π / 12) * L * W * H (係数 ≈ 0.2618)
 * - 三角錐: V = (1 / 6) * L * W * H (係数 ≈ 0.1667)
 */
export function fitApproxShape(
  lengthMm: number,
  widthMm: number,
  thicknessMm: number,
  actualVolumeM3: number,
): ApproxShapeInfo {
  const boxVolumeM3 = (lengthMm * widthMm * thicknessMm) * 1e-9
  const avgDiameterMm = Math.round((widthMm + thicknessMm) / 2)

  interface Candidate {
    shape: ApproxShape
    ratio: number
    getDims: () => string
  }

  const candidates: Candidate[] = [
    {
      shape: '直方体',
      ratio: 1.0,
      getDims: () => `${lengthMm} × ${widthMm} × ${thicknessMm} mm`,
    },
    {
      shape: '円柱',
      ratio: Math.PI / 4, // 0.7854
      getDims: () => `長さ ${lengthMm} × 直径 ø${avgDiameterMm} mm`,
    },
    {
      shape: '三角柱',
      ratio: 0.5,
      getDims: () => `長さ ${lengthMm} × 底面 ${widthMm} × 高さ ${thicknessMm} mm`,
    },
    {
      shape: '四角錐',
      ratio: 1.0 / 3.0, // 0.3333
      getDims: () => `長さ ${lengthMm} × 底面 ${widthMm} × ${thicknessMm} mm`,
    },
    {
      shape: '円錐',
      ratio: Math.PI / 12.0, // 0.2618
      getDims: () => `長さ ${lengthMm} × 底面直径 ø${avgDiameterMm} mm`,
    },
    {
      shape: '三角錐',
      ratio: 1.0 / 6.0, // 0.1667
      getDims: () => `長さ ${lengthMm} × 底面 ${widthMm} × ${thicknessMm} mm`,
    },
  ]

  // 実体積がボックス体積より微小誤差で大きい場合は直方体体積を実体積に合わせる
  const effectiveBoxM3 = Math.max(boxVolumeM3, actualVolumeM3)

  // 条件: V_approx >= actualVolumeM3 (微小許容誤差 -1e-6 を許容) を満たす候補を絞り込み
  const validCandidates = candidates.map((c) => {
    const vol = effectiveBoxM3 * c.ratio
    return {
      shape: c.shape,
      volumeM3: vol,
      dimensionsText: c.getDims(),
      diffM3: vol - actualVolumeM3,
    }
  }).filter((c) => c.diffM3 >= -1e-7)

  // V_approx >= actualVolumeM3 を満たす中で、diffM3 (V_approx - V_actual) が最小の候補を選択
  if (validCandidates.length > 0) {
    validCandidates.sort((a, b) => a.diffM3 - b.diffM3)
    return validCandidates[0]
  }

  // 万が一適合するものがなければ直方体
  return {
    shape: '直方体',
    volumeM3: effectiveBoxM3,
    dimensionsText: `${lengthMm} × ${widthMm} × ${thicknessMm} mm`,
    diffM3: Math.max(0, effectiveBoxM3 - actualVolumeM3),
  }
}

/** 実体積 [m³] と 密度 [kg/m³] から重量 [kg] を計算 */
export function computeWeightKg(actualVolumeM3: number, densityKgM3: number): number {
  const w = actualVolumeM3 * densityKgM3
  return Math.round(w * 10) / 10
}

function textureAverage(tex: THREE.Texture): [number, number, number] | null {
  const img = tex.image as CanvasImageSource | undefined
  if (!img) return null
  try {
    const size = 24
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, size, size)
    const data = ctx.getImageData(0, 0, size, size).data
    let r = 0
    let g = 0
    let b = 0
    let n = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 8) continue
      r += data[i]
      g += data[i + 1]
      b += data[i + 2]
      n++
    }
    return n ? [r / n, g / n, b / n] : null
  } catch {
    return null
  }
}

/** メッシュ全体の平均色（頂点カラー、テクスチャ、マテリアルから抽出） */
export function extractColor(obj: THREE.Object3D): { hex: string; found: boolean } {
  let r = 0
  let g = 0
  let b = 0
  let weight = 0
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh
    if (!mesh.isMesh) return
    const w = mesh.geometry?.attributes?.position?.count ?? 1
    const vertexColors = mesh.geometry?.attributes?.color

    // 1. 頂点カラー (COLOR_0) が存在する場合
    if (vertexColors && vertexColors.count > 0) {
      let vr = 0
      let vg = 0
      let vb = 0
      const count = vertexColors.count
      const step = Math.max(1, Math.floor(count / 1000))
      let samples = 0
      for (let i = 0; i < count; i += step) {
        vr += vertexColors.getX(i)
        vg += vertexColors.getY(i)
        vb += vertexColors.getZ(i)
        samples++
      }
      if (samples > 0) {
        r += (vr / samples) * 255 * w
        g += (vg / samples) * 255 * w
        b += (vb / samples) * 255 * w
        weight += w
        return
      }
    }

    // 2. マテリアルまたはテクスチャから抽出
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    for (const mat of mats as (THREE.Material & { color?: THREE.Color; map?: THREE.Texture | null })[]) {
      let rgb: [number, number, number] | null = null
      const base = { r: 1, g: 1, b: 1 }
      if (mat.color) mat.color.getRGB(base, THREE.SRGBColorSpace)
      const tex = mat.map ? textureAverage(mat.map) : null
      if (tex) {
        rgb = [tex[0] * base.r, tex[1] * base.g, tex[2] * base.b]
      } else if (mat.color && !(base.r > 0.98 && base.g > 0.98 && base.b > 0.98)) {
        rgb = [base.r * 255, base.g * 255, base.b * 255]
      }
      if (rgb) {
        r += rgb[0] * w
        g += rgb[1] * w
        b += rgb[2] * w
        weight += w
      }
    }
  })
  if (!weight) return { hex: DEFAULT_WOOD_COLOR, found: false }
  return { hex: rgbToHex(r / weight, g / weight, b / weight), found: true }
}

export function analyzeModel(obj: THREE.Object3D, unitScale?: number): Analysis {
  obj.updateWorldMatrix(true, true)
  const box = new THREE.Box3().setFromObject(obj, true)
  if (box.isEmpty()) throw new Error('メッシュ形状が見つかりませんでした')
  const size = box.getSize(new THREE.Vector3())
  const rawAABBSize: [number, number, number] = [size.x, size.y, size.z]
  const scale = unitScale ?? detectUnitScale(rawAABBSize)

  // 頂点群を取得し、モデルの傾きに沿った主軸座標系 OBB を算出
  const vertices = extractSampleVertices(obj, 2000)
  const obbData = computeOBB(vertices, scale)
  const actualVolumeM3 = computeMeshVolume(obj, scale)

  // 面法線クラスタリングと2D凸包・不等辺三角形／平行四辺形による高精度多面体フィッティング
  let polyData: FittedPolyhedron | undefined
  try {
    polyData = fitPolyhedron(obj, vertices, actualVolumeM3, scale)
  } catch (err) {
    console.warn('fitPolyhedron fallback to OBB:', err)
  }

  // OBB ローカル空間での6種プリミティブ判定 (フォールバック用)
  const detailedShape = fitDetailedApproxShape(obbData, vertices, actualVolumeM3)

  // polyData が存在する場合はその高精度な幾何学形状と寸法を採用
  const approxShapeInfo: ApproxShapeInfo = polyData
    ? {
        shape: polyData.shape,
        volumeM3: polyData.volumeM3,
        dimensionsText: polyData.dimensionsText,
        diffM3: polyData.diffM3,
      }
    : {
        shape: detailedShape.shape,
        volumeM3: detailedShape.volumeM3,
        dimensionsText: detailedShape.dimensionsText,
        diffM3: detailedShape.diffM3,
      }

  const dims = polyData ? polyData.dimsMm : obbData.dimsMm
  const color = extractColor(obj)

  return {
    rawSize: obbData.rawSize,
    unitScale: scale,
    lengthMm: dims.lengthMm,
    widthMm: dims.widthMm,
    thicknessMm: dims.thicknessMm,
    actualVolumeM3,
    approxShapeInfo,
    obbData,
    detailedShape,
    polyData,
    serializedPoly: polyData ? serializePolyhedron(polyData) : undefined,
    colorHex: color.hex,
    colorFamily: classifyColor(color.hex),
    colorFound: color.found,
  }
}
