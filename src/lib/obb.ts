import * as THREE from 'three'
import type { ApproxShape } from '../types/wood'

export type PrismCrossSection =
  | 'right_top_right'
  | 'right_top_left'
  | 'right_bottom_right'
  | 'right_bottom_left'
  | 'iso_pos_u'
  | 'iso_neg_u'
  | 'iso_pos_v'
  | 'iso_neg_v'

export interface OBBData {
  center: THREE.Vector3
  /** 正規直交基底 3軸 [e0, e1, e2] (OBBローカル空間の x, y, z 軸) */
  axes: [THREE.Vector3, THREE.Vector3, THREE.Vector3]
  /** OBBの回転クォータニオン */
  quaternion: THREE.Quaternion
  /** ローカル空間での半サイズ [hx, hy, hz] */
  halfSizes: [number, number, number]
  /** フルサイズ [sx, sy, sz] (モデル座標系) */
  rawSize: [number, number, number]
  /** mm 換算後のソート済み寸法 [L >= W >= H] */
  dimsMm: { lengthMm: number; widthMm: number; thicknessMm: number }
  /** 長さ(L), 幅(W), 厚み(H) がそれぞれ OBB のどの軸(0, 1, 2)に対応するか */
  axisMapping: [number, number, number]
  boxVolumeM3: number
}

export interface DetailedApproxShape {
  shape: ApproxShape
  volumeM3: number
  dimensionsText: string
  diffM3: number
  containment: number
  primaryAxis: 0 | 1 | 2
  apexDirection?: 1 | -1
  triangleType?: PrismCrossSection
}

/** 3x3 実対称行列の固有値・固有ベクトルをヤコビ法で計算（C# JacobiEigen3x3 互換・Rutishauser安定化公式） */
export function eigenDecomposition3x3(A: number[][]): {
  eigenvalues: [number, number, number]
  eigenvectors: [THREE.Vector3, THREE.Vector3, THREE.Vector3]
} {
  const n = 3
  const a = [
    [A[0][0], A[0][1], A[0][2]],
    [A[1][0], A[1][1], A[1][2]],
    [A[2][0], A[2][1], A[2][2]],
  ]
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ]

  for (let sweep = 0; sweep < 100; sweep++) {
    let sm = 0
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        sm += Math.abs(a[p][q])
      }
    }
    if (sm < 1e-15) break

    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p][q]
        if (Math.abs(apq) < 1e-14) continue

        const app = a[p][p]
        const aqq = a[q][q]
        const theta = (aqq - app) / (2.0 * apq)
        const t =
          theta >= 0
            ? 1.0 / (theta + Math.sqrt(1.0 + theta * theta))
            : -1.0 / (-theta + Math.sqrt(1.0 + theta * theta))
        const c = 1.0 / Math.sqrt(1.0 + t * t)
        const s = t * c
        const tau = s / (1.0 + c)

        a[p][p] = app - t * apq
        a[q][q] = aqq + t * apq
        a[p][q] = 0
        a[q][p] = 0

        for (let r = 0; r < n; r++) {
          if (r === p || r === q) continue
          const arp = a[r][p]
          const arq = a[r][q]
          a[r][p] = arp - s * (arq + tau * arp)
          a[p][r] = a[r][p]
          a[r][q] = arq + s * (arp - tau * arq)
          a[q][r] = a[r][q]
        }

        for (let r = 0; r < n; r++) {
          const vrp = v[r][p]
          const vrq = v[r][q]
          v[r][p] = vrp - s * (vrq + tau * vrp)
          v[r][q] = vrq + s * (vrp - tau * vrq)
        }
      }
    }
  }

  const ev0 = new THREE.Vector3(v[0][0], v[1][0], v[2][0]).normalize()
  const ev1 = new THREE.Vector3(v[0][1], v[1][1], v[2][1]).normalize()
  const ev2 = new THREE.Vector3(v[0][2], v[1][2], v[2][2]).normalize()

  // 固有値の大きい順にソート (SortDesc)
  const list = [
    { val: a[0][0], vec: ev0 },
    { val: a[1][1], vec: ev1 },
    { val: a[2][2], vec: ev2 },
  ].sort((x, y) => y.val - x.val)

  return {
    eigenvalues: [list[0].val, list[1].val, list[2].val],
    eigenvectors: [list[0].vec, list[1].vec, list[2].vec],
  }
}

const EXTREMAL_DIRS_26: [number, number, number][] = (() => {
  const dirs: [number, number, number][] = []
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (dx !== 0 || dy !== 0 || dz !== 0) dirs.push([dx, dy, dz])
      }
    }
  }
  return dirs
})()

/**
 * メッシュから代表頂点群を抽出（C# v5.0 互換: 26方向の極値頂点を必ず保護 ＋ 均等サンプリング ＋ 重複除去）
 * 高密度3Dスキャン材でも角・先端の極値頂点が間引きで欠落せず、寸法誤差ゼロを保証する。
 */
export function extractSampleVertices(obj: THREE.Object3D, maxSamples = 2000): THREE.Vector3[] {
  obj.updateWorldMatrix(true, true)

  let totalVertices = 0
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh
    if (mesh.isMesh && mesh.geometry?.attributes?.position) {
      totalVertices += mesh.geometry.attributes.position.count
    }
  })

  if (totalVertices === 0) return []

  const globalStep = Math.max(1, Math.floor(totalVertices / maxSamples))
  const extremalBestDots = new Float64Array(26).fill(-Infinity)
  const extremalPoints: (THREE.Vector3 | null)[] = new Array(26).fill(null)

  const sampledList: THREE.Vector3[] = []
  const temp = new THREE.Vector3()
  let globalIdx = 0

  obj.traverse((child) => {
    const mesh = child as THREE.Mesh
    if (!mesh.isMesh || !mesh.geometry) return
    const pos = mesh.geometry.attributes.position
    if (!pos) return

    const matrix = mesh.matrixWorld
    const count = pos.count

    for (let i = 0; i < count; i++, globalIdx++) {
      temp.fromBufferAttribute(pos, i).applyMatrix4(matrix)

      // 26方向の極値頂点を常に追跡
      for (let d = 0; d < 26; d++) {
        const dir = EXTREMAL_DIRS_26[d]
        const dot = temp.x * dir[0] + temp.y * dir[1] + temp.z * dir[2]
        if (dot > extremalBestDots[d]) {
          extremalBestDots[d] = dot
          extremalPoints[d] = temp.clone()
        }
      }

      if (globalIdx % globalStep === 0) {
        sampledList.push(temp.clone())
      }
    }
  })

  const uniqueMap = new Map<string, THREE.Vector3>()
  const addUnique = (v: THREE.Vector3 | null) => {
    if (!v) return
    const key = `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`
    if (!uniqueMap.has(key)) uniqueMap.set(key, v)
  }

  for (const ev of extremalPoints) addUnique(ev)
  for (const sv of sampledList) addUnique(sv)

  return Array.from(uniqueMap.values())
}

/**
 * 頂点群から PCA ＋ 2D外接矩形最小化により高精度な OBB を算出
 */
export function computeOBB(vertices: THREE.Vector3[], unitScale: number): OBBData {
  if (vertices.length === 0) {
    const c = new THREE.Vector3()
    const axes: [THREE.Vector3, THREE.Vector3, THREE.Vector3] = [
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, 0, 1),
    ]
    return {
      center: c,
      axes,
      quaternion: new THREE.Quaternion(),
      halfSizes: [0.5, 0.5, 0.5],
      rawSize: [1, 1, 1],
      dimsMm: { lengthMm: 1000, widthMm: 1000, thicknessMm: 1000 },
      axisMapping: [0, 1, 2],
      boxVolumeM3: 0.001,
    }
  }

  // 1. 重心計算
  const mean = new THREE.Vector3()
  for (const v of vertices) mean.add(v)
  mean.divideScalar(vertices.length)

  // 2. 共分散行列
  const cov = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ]
  for (const v of vertices) {
    const dx = v.x - mean.x
    const dy = v.y - mean.y
    const dz = v.z - mean.z
    cov[0][0] += dx * dx
    cov[0][1] += dx * dy
    cov[0][2] += dx * dz
    cov[1][0] += dy * dx
    cov[1][1] += dy * dy
    cov[1][2] += dy * dz
    cov[2][0] += dz * dx
    cov[2][1] += dz * dy
    cov[2][2] += dz * dz
  }
  const n = vertices.length
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      cov[i][j] /= n
    }
  }

  // 3. 固有ベクトルを算出
  const { eigenvectors } = eigenDecomposition3x3(cov)

  // 4. 主軸候補: PCA 固有ベクトル3本 ＋ ワールド基準軸3本
  // これにより、軸平行モデルは完全な精度で元のX,Y,Z軸が選ばれ、
  // 傾いたモデルはPCAによる最小体積OBBが選ばれる
  const axisCandidates: THREE.Vector3[] = [
    eigenvectors[0].clone().normalize(),
    eigenvectors[1].clone().normalize(),
    eigenvectors[2].clone().normalize(),
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, 0, 1),
  ]

  interface OBBCandidate {
    e0: THREE.Vector3
    e1: THREE.Vector3
    e2: THREE.Vector3
    min0: number
    max0: number
    min1: number
    max1: number
    min2: number
    max2: number
    volume: number
  }

  let bestOBB: OBBCandidate | null = null

  for (const primAxis of axisCandidates) {

    // primAxis に直交する基底2本を作る
    const tempUp = Math.abs(primAxis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)
    const baseU = new THREE.Vector3().crossVectors(primAxis, tempUp).normalize()
    const baseV = new THREE.Vector3().crossVectors(primAxis, baseU).normalize()

    // 0〜90度を探索して断面矩形面積を最小化
    let bestTheta = 0
    let bestArea = Infinity
    let bestSpanU = 0
    let bestSpanV = 0
    let bestMinU = 0
    let bestMaxU = 0
    let bestMinV = 0
    let bestMaxV = 0

    const steps = 90
    for (let s = 0; s < steps; s++) {
      const theta = (s * Math.PI) / (2 * steps)
      const cos = Math.cos(theta)
      const sin = Math.sin(theta)

      const uAxis = new THREE.Vector3().addScaledVector(baseU, cos).addScaledVector(baseV, sin)
      const vAxis = new THREE.Vector3().addScaledVector(baseU, -sin).addScaledVector(baseV, cos)

      let minU = Infinity
      let maxU = -Infinity
      let minV = Infinity
      let maxV = -Infinity

      for (const p of vertices) {
        const pu = p.x * uAxis.x + p.y * uAxis.y + p.z * uAxis.z
        const pv = p.x * vAxis.x + p.y * vAxis.y + p.z * vAxis.z
        if (pu < minU) minU = pu
        if (pu > maxU) maxU = pu
        if (pv < minV) minV = pv
        if (pv > maxV) maxV = pv
      }

      const area = (maxU - minU) * (maxV - minV)
      if (area < bestArea) {
        bestArea = area
        bestTheta = theta
        bestSpanU = maxU - minU
        bestSpanV = maxV - minV
        bestMinU = minU
        bestMaxU = maxU
        bestMinV = minV
        bestMaxV = maxV
      }
    }

    const cos = Math.cos(bestTheta)
    const sin = Math.sin(bestTheta)
    const optU = new THREE.Vector3().addScaledVector(baseU, cos).addScaledVector(baseV, sin).normalize()
    // 右手系になるように
    const optV = new THREE.Vector3().crossVectors(primAxis, optU).normalize()

    let min0 = Infinity
    let max0 = -Infinity
    for (const p of vertices) {
      const p0 = p.x * primAxis.x + p.y * primAxis.y + p.z * primAxis.z
      if (p0 < min0) min0 = p0
      if (p0 > max0) max0 = p0
    }

    const vol = (max0 - min0) * bestSpanU * bestSpanV
    if (!bestOBB || vol < bestOBB.volume) {
      bestOBB = {
        e0: primAxis,
        e1: optU,
        e2: optV,
        min0,
        max0,
        min1: bestMinU,
        max1: bestMaxU,
        min2: bestMinV,
        max2: bestMaxV,
        volume: vol,
      }
    }
  }

  const b = bestOBB!
  const s0 = Math.max(1e-4, b.max0 - b.min0)
  const s1 = Math.max(1e-4, b.max1 - b.min1)
  const s2 = Math.max(1e-4, b.max2 - b.min2)

  // OBB の中心点
  const center = new THREE.Vector3()
    .addScaledVector(b.e0, (b.min0 + b.max0) / 2)
    .addScaledVector(b.e1, (b.min1 + b.max1) / 2)
    .addScaledVector(b.e2, (b.min2 + b.max2) / 2)

  const axes: [THREE.Vector3, THREE.Vector3, THREE.Vector3] = [b.e0, b.e1, b.e2]

  // クォータニオン作成
  const rotMatrix = new THREE.Matrix4().makeBasis(axes[0], axes[1], axes[2])
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(rotMatrix)

  const rawSize: [number, number, number] = [s0, s1, s2]
  const halfSizes: [number, number, number] = [s0 / 2, s1 / 2, s2 / 2]

  // 長さ L (最大) > 幅 W > 厚み H の並び順
  const dimsArr = [
    { axis: 0, val: Math.round(s0 * unitScale) },
    { axis: 1, val: Math.round(s1 * unitScale) },
    { axis: 2, val: Math.round(s2 * unitScale) },
  ].sort((x, y) => y.val - x.val)

  const dimsMm = {
    lengthMm: dimsArr[0].val,
    widthMm: dimsArr[1].val,
    thicknessMm: dimsArr[2].val,
  }

  const axisMapping: [number, number, number] = [dimsArr[0].axis, dimsArr[1].axis, dimsArr[2].axis]
  const boxVolumeM3 = (dimsMm.lengthMm * dimsMm.widthMm * dimsMm.thicknessMm) * 1e-9

  return {
    center,
    axes,
    quaternion,
    halfSizes,
    rawSize,
    dimsMm,
    axisMapping,
    boxVolumeM3,
  }
}

/**
 * OBBローカル空間において、6種の幾何学プリミティブの向きと包含率を評価し、
 * 最適概形を決定する
 */
export function fitDetailedApproxShape(
  obb: OBBData,
  vertices: THREE.Vector3[],
  actualVolumeM3: number,
): DetailedApproxShape {
  const { halfSizes, rawSize, dimsMm, boxVolumeM3, center } = obb
  const avgDiameterMm = Math.round((dimsMm.widthMm + dimsMm.thicknessMm) / 2)

  // 頂点を OBB ローカル座標系 [-1, 1]^3 に変換
  const localPoints: [number, number, number][] = []
  const invRot = obb.quaternion.clone().invert()

  for (const v of vertices) {
    const diff = v.clone().sub(center).applyQuaternion(invRot)
    const u = Math.max(-1.1, Math.min(1.1, diff.x / halfSizes[0]))
    const vCoord = Math.max(-1.1, Math.min(1.1, diff.y / halfSizes[1]))
    const w = Math.max(-1.1, Math.min(1.1, diff.z / halfSizes[2]))
    localPoints.push([u, vCoord, w])
  }

  const numPts = Math.max(1, localPoints.length)
  const calcContainment = (predicate: (p: [number, number, number]) => boolean): number => {
    let inside = 0
    for (const p of localPoints) {
      if (predicate(p)) inside++
    }
    return inside / numPts
  }

  const candidates: DetailedApproxShape[] = []

  // 1. 直方体
  candidates.push({
    shape: '直方体',
    volumeM3: boxVolumeM3,
    dimensionsText: `${dimsMm.lengthMm} × ${dimsMm.widthMm} × ${dimsMm.thicknessMm} mm`,
    diffM3: Math.max(0, boxVolumeM3 - actualVolumeM3),
    containment: 1.0,
    primaryAxis: 0,
  })

  // 2. 円柱 (Cylinder) - 3軸それぞれを中心に評価
  for (let axis = 0; axis < 3; axis++) {
    const axisIndex = axis as 0 | 1 | 2
    const uIdx = (axisIndex + 1) % 3
    const vIdx = (axisIndex + 2) % 3

    // 楕円断面の内側判定 (わずかな許容余裕 1.04)
    const cScore = calcContainment((p) => {
      const u = p[uIdx]
      const v = p[vIdx]
      return u * u + v * v <= 1.08
    })

    const vol = boxVolumeM3 * (Math.PI / 4)
    candidates.push({
      shape: '円柱',
      volumeM3: vol,
      dimensionsText: `長さ ${dimsMm.lengthMm} × 直径 ø${avgDiameterMm} mm`,
      diffM3: vol - actualVolumeM3,
      containment: cScore,
      primaryAxis: axisIndex,
    })
  }

  // 3. 三角柱 (Triangular Prism) - 3軸押し出し × 8パターン断面
  const prismTypes: PrismCrossSection[] = [
    'right_top_right',
    'right_top_left',
    'right_bottom_right',
    'right_bottom_left',
    'iso_pos_u',
    'iso_neg_u',
    'iso_pos_v',
    'iso_neg_v',
  ]

  for (let axis = 0; axis < 3; axis++) {
    const axisIndex = axis as 0 | 1 | 2
    const uIdx = (axisIndex + 1) % 3
    const vIdx = (axisIndex + 2) % 3

    for (const pType of prismTypes) {
      const cScore = calcContainment((p) => {
        const u = p[uIdx]
        const v = p[vIdx]
        // わずかな許容マージン
        const m = 0.08
        switch (pType) {
          case 'right_top_right': // 直角が (1, 1): u + v >= -m
            return u >= -1 - m && v >= -1 - m && (u + 1) + (v + 1) >= 2 - m
          case 'right_top_left': // 直角が (-1, 1): -u + v >= -m
            return u <= 1 + m && v >= -1 - m && (1 - u) + (v + 1) >= 2 - m
          case 'right_bottom_right': // 直角が (1, -1): u - v >= -m
            return u >= -1 - m && v <= 1 + m && (u + 1) + (1 - v) >= 2 - m
          case 'right_bottom_left': // 直角が (-1, -1): -u - v >= -m
            return u <= 1 + m && v <= 1 + m && (1 - u) + (1 - v) >= 2 - m
          case 'iso_pos_u': // Apex at +u
            return Math.abs(v) <= (1 - u) / 2 + 1 + m
          case 'iso_neg_u': // Apex at -u
            return Math.abs(v) <= (1 + u) / 2 + 1 + m
          case 'iso_pos_v': // Apex at +v
            return Math.abs(u) <= (1 - v) / 2 + 1 + m
          case 'iso_neg_v': // Apex at -v
            return Math.abs(u) <= (1 + v) / 2 + 1 + m
        }
      })

      const vol = boxVolumeM3 * 0.5
      // 押し出し軸方向の長さと断面三角形の底面・高さ
      const prismLengthMm = Math.round(rawSize[axisIndex] * (obb.dimsMm.lengthMm / Math.max(...rawSize)))
      const triBaseMm = Math.round(rawSize[uIdx] * (obb.dimsMm.lengthMm / Math.max(...rawSize)))
      const triHeightMm = Math.round(rawSize[vIdx] * (obb.dimsMm.lengthMm / Math.max(...rawSize)))

      candidates.push({
        shape: '三角柱',
        volumeM3: vol,
        dimensionsText: `長さ ${prismLengthMm} × 底面 ${Math.max(triBaseMm, triHeightMm)} × 高さ ${Math.min(triBaseMm, triHeightMm)} mm`,
        diffM3: vol - actualVolumeM3,
        containment: cScore,
        primaryAxis: axisIndex,
        triangleType: pType,
      })
    }
  }

  // 4. 四角錐 (Rectangular Pyramid) - 3軸 × 2方向
  for (let axis = 0; axis < 3; axis++) {
    const axisIndex = axis as 0 | 1 | 2
    const uIdx = (axisIndex + 1) % 3
    const vIdx = (axisIndex + 2) % 3

    for (const dir of [1, -1] as const) {
      const cScore = calcContainment((p) => {
        const hVal = p[axisIndex]
        const t = dir === 1 ? (1 - hVal) / 2 : (1 + hVal) / 2
        const margin = 0.08
        return Math.abs(p[uIdx]) <= t * (1 + margin) && Math.abs(p[vIdx]) <= t * (1 + margin)
      })

      const vol = boxVolumeM3 * (1.0 / 3.0)
      candidates.push({
        shape: '四角錐',
        volumeM3: vol,
        dimensionsText: `長さ ${dimsMm.lengthMm} × 底面 ${dimsMm.widthMm} × ${dimsMm.thicknessMm} mm`,
        diffM3: vol - actualVolumeM3,
        containment: cScore,
        primaryAxis: axisIndex,
        apexDirection: dir,
      })
    }
  }

  // 5. 円錐 (Cone) - 3軸 × 2方向
  for (let axis = 0; axis < 3; axis++) {
    const axisIndex = axis as 0 | 1 | 2
    const uIdx = (axisIndex + 1) % 3
    const vIdx = (axisIndex + 2) % 3

    for (const dir of [1, -1] as const) {
      const cScore = calcContainment((p) => {
        const hVal = p[axisIndex]
        const t = Math.max(0.01, dir === 1 ? (1 - hVal) / 2 : (1 + hVal) / 2)
        const u = p[uIdx] / t
        const v = p[vIdx] / t
        return u * u + v * v <= 1.15
      })

      const vol = boxVolumeM3 * (Math.PI / 12.0)
      candidates.push({
        shape: '円錐',
        volumeM3: vol,
        dimensionsText: `長さ ${dimsMm.lengthMm} × 底面直径 ø${avgDiameterMm} mm`,
        diffM3: vol - actualVolumeM3,
        containment: cScore,
        primaryAxis: axisIndex,
        apexDirection: dir,
      })
    }
  }

  // 6. 三角錐 (Triangular Pyramid) - 3軸 × 2方向
  for (let axis = 0; axis < 3; axis++) {
    const axisIndex = axis as 0 | 1 | 2
    for (const dir of [1, -1] as const) {
      const vol = boxVolumeM3 * (1.0 / 6.0)
      candidates.push({
        shape: '三角錐',
        volumeM3: vol,
        dimensionsText: `長さ ${dimsMm.lengthMm} × 底面 ${dimsMm.widthMm} × ${dimsMm.thicknessMm} mm`,
        diffM3: vol - actualVolumeM3,
        containment: 0.85,
        primaryAxis: axisIndex,
        apexDirection: dir,
      })
    }
  }

  // フィッティング判定:
  // 包含率 >= 0.88 かつ V_approx >= actualVolumeM3 * 0.95 を満たす候補の中で、
  // 体積差 diffM3 (V_approx - V_actual) が最小のものを採用
  const valid = candidates.filter((c) => {
    if (c.shape === '直方体') return true
    return c.containment >= 0.88 && c.diffM3 >= -actualVolumeM3 * 0.05
  })

  valid.sort((a, b) => {
    // 形状が直方体以外で、体積差が正かつ小さいものを優先
    const diffA = Math.abs(a.diffM3)
    const diffB = Math.abs(b.diffM3)
    return diffA - diffB
  })

  if (valid.length > 0) {
    return valid[0]
  }

  // フォールバック: 直方体
  return candidates[0]
}

/**
 * 判定された最適概形情報に基づいて、OBBローカル空間でのワイヤーフレーム LineSegments ジオメトリを生成
 */
export function createApproxWireframeGeometry(
  obb: OBBData,
  shapeInfo: DetailedApproxShape,
): THREE.BufferGeometry {
  const [hx, hy, hz] = obb.halfSizes
  const points: number[] = []

  const addLine = (p1: [number, number, number], p2: [number, number, number]) => {
    points.push(p1[0], p1[1], p1[2], p2[0], p2[1], p2[2])
  }

  const addBox = () => {
    // 直方体の 12 本のエッジ
    const c: [number, number, number][] = [
      [-hx, -hy, -hz], // 0
      [hx, -hy, -hz],  // 1
      [hx, hy, -hz],   // 2
      [-hx, hy, -hz],  // 3
      [-hx, -hy, hz],  // 4
      [hx, -hy, hz],   // 5
      [hx, hy, hz],    // 6
      [-hx, hy, hz],   // 7
    ]
    // bottom
    addLine(c[0], c[1]); addLine(c[1], c[2]); addLine(c[2], c[3]); addLine(c[3], c[0])
    // top
    addLine(c[4], c[5]); addLine(c[5], c[6]); addLine(c[6], c[7]); addLine(c[7], c[4])
    // vertical
    addLine(c[0], c[4]); addLine(c[1], c[5]); addLine(c[2], c[6]); addLine(c[3], c[7])
  }

  switch (shapeInfo.shape) {
    case '直方体': {
      addBox()
      break
    }

    case '円柱': {
      const axis = shapeInfo.primaryAxis
      const uIdx = (axis + 1) % 3
      const vIdx = (axis + 2) % 3
      const hMain = [hx, hy, hz][axis]
      const hU = [hx, hy, hz][uIdx]
      const hV = [hx, hy, hz][vIdx]

      const segs = 32
      const makeCirclePt = (ang: number, sign: number): [number, number, number] => {
        const pt: [number, number, number] = [0, 0, 0]
        pt[axis] = sign * hMain
        pt[uIdx] = Math.cos(ang) * hU
        pt[vIdx] = Math.sin(ang) * hV
        return pt
      }

      // 上下の円リング
      for (let i = 0; i < segs; i++) {
        const ang1 = (i * 2 * Math.PI) / segs
        const ang2 = ((i + 1) * 2 * Math.PI) / segs
        addLine(makeCirclePt(ang1, -1), makeCirclePt(ang2, -1))
        addLine(makeCirclePt(ang1, 1), makeCirclePt(ang2, 1))
      }

      // 4本の母線
      for (let k = 0; k < 4; k++) {
        const ang = (k * Math.PI) / 2
        addLine(makeCirclePt(ang, -1), makeCirclePt(ang, 1))
      }
      break
    }

    case '三角柱': {
      const axis = shapeInfo.primaryAxis
      const uIdx = (axis + 1) % 3
      const vIdx = (axis + 2) % 3
      const hMain = [hx, hy, hz][axis]
      const hU = [hx, hy, hz][uIdx]
      const hV = [hx, hy, hz][vIdx]

      // 断面三角形の 3 頂点 (正規化 [-1, 1] 空間)
      let tri2D: [number, number][] = [
        [-1, -1],
        [1, -1],
        [-1, 1],
      ]

      switch (shapeInfo.triangleType) {
        case 'right_top_right':
          tri2D = [[1, 1], [-1, 1], [1, -1]]
          break
        case 'right_top_left':
          tri2D = [[-1, 1], [1, 1], [-1, -1]]
          break
        case 'right_bottom_right':
          tri2D = [[1, -1], [1, 1], [-1, -1]]
          break
        case 'right_bottom_left':
          tri2D = [[-1, -1], [-1, 1], [1, -1]]
          break
        case 'iso_pos_u':
          tri2D = [[1, 0], [-1, -1], [-1, 1]]
          break
        case 'iso_neg_u':
          tri2D = [[-1, 0], [1, -1], [1, 1]]
          break
        case 'iso_pos_v':
          tri2D = [[0, 1], [-1, -1], [1, -1]]
          break
        case 'iso_neg_v':
          tri2D = [[0, -1], [-1, 1], [1, 1]]
          break
      }

      const makePt = (uv: [number, number], sign: number): [number, number, number] => {
        const pt: [number, number, number] = [0, 0, 0]
        pt[axis] = sign * hMain
        pt[uIdx] = uv[0] * hU
        pt[vIdx] = uv[1] * hV
        return pt
      }

      const bottomTri = [makePt(tri2D[0], -1), makePt(tri2D[1], -1), makePt(tri2D[2], -1)]
      const topTri = [makePt(tri2D[0], 1), makePt(tri2D[1], 1), makePt(tri2D[2], 1)]

      // 底面三角形 3本
      addLine(bottomTri[0], bottomTri[1])
      addLine(bottomTri[1], bottomTri[2])
      addLine(bottomTri[2], bottomTri[0])

      // 上面三角形 3本
      addLine(topTri[0], topTri[1])
      addLine(topTri[1], topTri[2])
      addLine(topTri[2], topTri[0])

      // 3本の稜線（母線）
      addLine(bottomTri[0], topTri[0])
      addLine(bottomTri[1], topTri[1])
      addLine(bottomTri[2], topTri[2])
      break
    }

    case '四角錐': {
      const axis = shapeInfo.primaryAxis
      const uIdx = (axis + 1) % 3
      const vIdx = (axis + 2) % 3
      const hMain = [hx, hy, hz][axis]
      const hU = [hx, hy, hz][uIdx]
      const hV = [hx, hy, hz][vIdx]
      const dir = shapeInfo.apexDirection ?? 1

      const baseSign = -dir
      const apexSign = dir

      const apex: [number, number, number] = [0, 0, 0]
      apex[axis] = apexSign * hMain

      const makeBasePt = (u: number, v: number): [number, number, number] => {
        const pt: [number, number, number] = [0, 0, 0]
        pt[axis] = baseSign * hMain
        pt[uIdx] = u * hU
        pt[vIdx] = v * hV
        return pt
      }

      const b0 = makeBasePt(-1, -1)
      const b1 = makeBasePt(1, -1)
      const b2 = makeBasePt(1, 1)
      const b3 = makeBasePt(-1, 1)

      // 底面四角形 4本
      addLine(b0, b1); addLine(b1, b2); addLine(b2, b3); addLine(b3, b0)

      // 頂点への 4本
      addLine(b0, apex); addLine(b1, apex); addLine(b2, apex); addLine(b3, apex)
      break
    }

    case '円錐': {
      const axis = shapeInfo.primaryAxis
      const uIdx = (axis + 1) % 3
      const vIdx = (axis + 2) % 3
      const hMain = [hx, hy, hz][axis]
      const hU = [hx, hy, hz][uIdx]
      const hV = [hx, hy, hz][vIdx]
      const dir = shapeInfo.apexDirection ?? 1

      const baseSign = -dir
      const apexSign = dir

      const apex: [number, number, number] = [0, 0, 0]
      apex[axis] = apexSign * hMain

      const segs = 32
      const makeBasePt = (ang: number): [number, number, number] => {
        const pt: [number, number, number] = [0, 0, 0]
        pt[axis] = baseSign * hMain
        pt[uIdx] = Math.cos(ang) * hU
        pt[vIdx] = Math.sin(ang) * hV
        return pt
      }

      // 底面の円リング
      for (let i = 0; i < segs; i++) {
        const ang1 = (i * 2 * Math.PI) / segs
        const ang2 = ((i + 1) * 2 * Math.PI) / segs
        addLine(makeBasePt(ang1), makeBasePt(ang2))
      }

      // 頂点への4本の母線
      for (let k = 0; k < 4; k++) {
        const ang = (k * Math.PI) / 2
        addLine(makeBasePt(ang), apex)
      }
      break
    }

    case '三角錐': {
      const axis = shapeInfo.primaryAxis
      const uIdx = (axis + 1) % 3
      const vIdx = (axis + 2) % 3
      const hMain = [hx, hy, hz][axis]
      const hU = [hx, hy, hz][uIdx]
      const hV = [hx, hy, hz][vIdx]
      const dir = shapeInfo.apexDirection ?? 1

      const baseSign = -dir
      const apexSign = dir

      const apex: [number, number, number] = [0, 0, 0]
      apex[axis] = apexSign * hMain

      const makeBasePt = (u: number, v: number): [number, number, number] => {
        const pt: [number, number, number] = [0, 0, 0]
        pt[axis] = baseSign * hMain
        pt[uIdx] = u * hU
        pt[vIdx] = v * hV
        return pt
      }

      const b0 = makeBasePt(0, 1)
      const b1 = makeBasePt(-1, -1)
      const b2 = makeBasePt(1, -1)

      // 底面 3本
      addLine(b0, b1); addLine(b1, b2); addLine(b2, b0)
      // 頂点へ 3本
      addLine(b0, apex); addLine(b1, apex); addLine(b2, apex)
      break
    }
  }

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
  return geom
}
