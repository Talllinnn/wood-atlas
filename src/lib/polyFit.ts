import * as THREE from 'three'
import type { ApproxShape, SerializedPolyhedron } from '../types/wood'
import { eigenDecomposition3x3 } from './obb'

export interface PolyDimensionLine {
  a: [number, number, number]
  b: [number, number, number]
  text: string
  labelPos: [number, number, number]
}

export interface FittedPolyhedron {
  shape: ApproxShape
  volumeM3: number
  dimensionsText: string
  diffM3: number
  containment: number
  /** 3D 空間上の頂点群（モデル固有のローカル／ワールド座標に完全一致） */
  vertices3D: THREE.Vector3[]
  /** ワイヤーフレームを構成するエッジのペアインデックス [i, j][] */
  edgeIndices: [number, number][]
  /** 各主エッジに沿った寸法線 */
  dimensionLines: PolyDimensionLine[]
  /** 抽出された代表寸法 (mm) */
  dimsMm: {
    lengthMm: number
    widthMm: number
    thicknessMm: number
  }
  /** 整列主軸フレーム（シミュレーター実寸水平配置・キャッシュ用） */
  csFrame?: CSharpRealignedFrame
}

export function serializePolyhedron(poly: FittedPolyhedron): SerializedPolyhedron {
  return {
    shape: poly.shape,
    volumeM3: poly.volumeM3,
    dimensionsText: poly.dimensionsText,
    diffM3: poly.diffM3,
    vertices3D: poly.vertices3D.map((v) => [v.x, v.y, v.z]),
    edgeIndices: poly.edgeIndices,
    dimensionLines: poly.dimensionLines,
    dimsMm: poly.dimsMm,
    frame: poly.csFrame
      ? {
          center: [poly.csFrame.center.x, poly.csFrame.center.y, poly.csFrame.center.z],
          axisX: [poly.csFrame.axisX.x, poly.csFrame.axisX.y, poly.csFrame.axisX.z],
          axisY: [poly.csFrame.axisY.x, poly.csFrame.axisY.y, poly.csFrame.axisY.z],
          axisZ: [poly.csFrame.axisZ.x, poly.csFrame.axisZ.y, poly.csFrame.axisZ.z],
        }
      : undefined,
  }
}

export function deserializePolyhedron(s: SerializedPolyhedron): FittedPolyhedron {
  return {
    shape: s.shape,
    volumeM3: s.volumeM3,
    dimensionsText: s.dimensionsText,
    diffM3: s.diffM3,
    containment: 1.0,
    vertices3D: s.vertices3D.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
    edgeIndices: s.edgeIndices,
    dimensionLines: s.dimensionLines,
    dimsMm: s.dimsMm,
  }
}

export interface MeshFace {
  a: THREE.Vector3
  b: THREE.Vector3
  c: THREE.Vector3
  normal: THREE.Vector3
  area: number
  center: THREE.Vector3
}

export interface Point2D {
  x: number
  y: number
}

export interface CSharpRealignedFrame {
  center: THREE.Vector3
  axisX: THREE.Vector3
  axisY: THREE.Vector3
  axisZ: THREE.Vector3
  extL: number
  extM: number
  extS: number
  fillRatio: number
  isIrregular: boolean
  usedCase2: boolean
  usedCase3: boolean
  maxOppDist: number
  diagnosticLog: string
}

// -------------------------------------------------------------
// Step 1: メッシュ面抽出・C# 整列スクリプト (RealignSingle) 統合アルゴリズム
// -------------------------------------------------------------

/** メッシュの全三角形面から頂点・法線・面積・重心を抽出 */
export function extractMeshFaces(obj: THREE.Object3D): MeshFace[] {
  obj.updateWorldMatrix(true, true)
  const faces: MeshFace[] = []

  const p1 = new THREE.Vector3()
  const p2 = new THREE.Vector3()
  const p3 = new THREE.Vector3()
  const e1 = new THREE.Vector3()
  const e2 = new THREE.Vector3()
  const cross = new THREE.Vector3()

  obj.traverse((child) => {
    const mesh = child as THREE.Mesh
    if (!mesh.isMesh || !mesh.geometry) return
    const pos = mesh.geometry.attributes.position
    if (!pos) return
    const index = mesh.geometry.index
    const matrix = mesh.matrixWorld

    const getPt = (idx: number, target: THREE.Vector3) => {
      target.fromBufferAttribute(pos, idx).applyMatrix4(matrix)
    }

    const count = index ? index.count : pos.count
    for (let i = 0; i < count; i += 3) {
      const i1 = index ? index.getX(i) : i
      const i2 = index ? index.getX(i + 1) : i + 1
      const i3 = index ? index.getX(i + 2) : i + 2

      getPt(i1, p1)
      getPt(i2, p2)
      getPt(i3, p3)

      e1.subVectors(p2, p1)
      e2.subVectors(p3, p1)
      cross.crossVectors(e1, e2)
      const area = cross.length() * 0.5
      if (area < 1e-7) continue

      const normal = cross.normalize().clone()
      const center = new THREE.Vector3().add(p1).add(p2).add(p3).divideScalar(3)
      faces.push({
        a: p1.clone(),
        b: p2.clone(),
        c: p3.clone(),
        normal,
        area,
        center,
      })
    }
  })

  return faces
}

/**
 * 面法線を正規化し、平行な表裏面（±n）を半球上で統一クラスタリング。
 * 最も面積の大きい主法線ベクトル（板材の表裏面や柱材の側面）を抽出。
 */
export function clusterFaceNormals(faces: MeshFace[]): THREE.Vector3[] {
  if (faces.length === 0) return []

  interface Cluster {
    rep: THREE.Vector3
    weightedNormal: THREE.Vector3
    totalArea: number
  }

  const clusters: Cluster[] = []

  for (const f of faces) {
    const n = f.normal.clone()
    if (
      n.z < -1e-4 ||
      (Math.abs(n.z) <= 1e-4 && (n.y < -1e-4 || (Math.abs(n.y) <= 1e-4 && n.x < 0)))
    ) {
      n.negate()
    }

    let merged = false
    for (const cl of clusters) {
      if (cl.rep.dot(n) >= 0.95) {
        cl.weightedNormal.addScaledVector(n, f.area)
        cl.totalArea += f.area
        merged = true
        break
      }
    }
    if (!merged) {
      clusters.push({
        rep: n.clone(),
        weightedNormal: n.clone().multiplyScalar(f.area),
        totalArea: f.area,
      })
    }
  }

  clusters.sort((a, b) => b.totalArea - a.totalArea)
  return clusters.map((c) => c.weightedNormal.normalize())
}

/** 点群の重心と共分散行列から固有ベクトル（降順: e1, e2, e3）を算出 */
export function computePCA(pts: THREE.Vector3[]): {
  center: THREE.Vector3
  e1: THREE.Vector3
  e2: THREE.Vector3
  e3: THREE.Vector3
  eigenvalues: [number, number, number]
} {
  const center = new THREE.Vector3()
  if (pts.length === 0) {
    return {
      center,
      e1: new THREE.Vector3(1, 0, 0),
      e2: new THREE.Vector3(0, 1, 0),
      e3: new THREE.Vector3(0, 0, 1),
      eigenvalues: [1, 1, 1],
    }
  }

  for (const v of pts) {
    center.add(v)
  }
  center.divideScalar(pts.length)

  let c00 = 0, c01 = 0, c02 = 0
  let c11 = 0, c12 = 0, c22 = 0

  for (const v of pts) {
    const dx = v.x - center.x
    const dy = v.y - center.y
    const dz = v.z - center.z
    c00 += dx * dx
    c01 += dx * dy
    c02 += dx * dz
    c11 += dy * dy
    c12 += dy * dz
    c22 += dz * dz
  }

  const n = pts.length
  const cov = [
    [c00 / n, c01 / n, c02 / n],
    [c01 / n, c11 / n, c12 / n],
    [c02 / n, c12 / n, c22 / n],
  ]

  const { eigenvalues, eigenvectors } = eigenDecomposition3x3(cov)
  return {
    center,
    e1: eigenvectors[0].normalize(),
    e2: eigenvectors[1].normalize(),
    e3: eigenvectors[2].normalize(),
    eigenvalues,
  }
}

/** 面積重み付き表面PCA（C# v5.0 ComputeAreaWeightedPCA 互換：不均一なポリゴン分割密度の影響を排除） */
export function computeAreaWeightedPCA(faces: MeshFace[]): {
  center: THREE.Vector3
  e1: THREE.Vector3
  e2: THREE.Vector3
  e3: THREE.Vector3
} {
  let totalArea = 0
  let cx = 0, cy = 0, cz = 0
  for (const f of faces) {
    totalArea += f.area
    cx += f.center.x * f.area
    cy += f.center.y * f.area
    cz += f.center.z * f.area
  }
  if (faces.length === 0 || totalArea <= 1e-12) {
    return {
      center: new THREE.Vector3(),
      e1: new THREE.Vector3(0, 0, 1),
      e2: new THREE.Vector3(1, 0, 0),
      e3: new THREE.Vector3(0, 1, 0),
    }
  }
  cx /= totalArea
  cy /= totalArea
  cz /= totalArea
  const center = new THREE.Vector3(cx, cy, cz)

  let c00 = 0, c01 = 0, c02 = 0, c11 = 0, c12 = 0, c22 = 0
  for (const f of faces) {
    const w = f.area / 3
    for (const v of [f.a, f.b, f.c]) {
      const dx = v.x - cx
      const dy = v.y - cy
      const dz = v.z - cz
      c00 += w * dx * dx
      c01 += w * dx * dy
      c02 += w * dx * dz
      c11 += w * dy * dy
      c12 += w * dy * dz
      c22 += w * dz * dz
    }
  }

  const inv = 1 / totalArea
  const cov = [
    [c00 * inv, c01 * inv, c02 * inv],
    [c01 * inv, c11 * inv, c12 * inv],
    [c02 * inv, c12 * inv, c22 * inv],
  ]
  const { eigenvectors } = eigenDecomposition3x3(cov)
  return {
    center,
    e1: eigenvectors[0].normalize(),
    e2: eigenvectors[1].normalize(),
    e3: eigenvectors[2].normalize(),
  }
}

function makeOrthonormalFrame(
  primary: THREE.Vector3,
  secondary: THREE.Vector3,
): [THREE.Vector3, THREE.Vector3, THREE.Vector3] {
  const a = primary.clone()
  if (a.lengthSq() < 1e-10) a.set(0, 0, 1)
  else a.normalize()

  const b = secondary.clone().addScaledVector(a, -secondary.dot(a))
  if (b.lengthSq() < 1e-10) {
    const fallback = Math.abs(a.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)
    b.crossVectors(a, fallback)
  }
  b.normalize()
  const c = new THREE.Vector3().crossVectors(a, b).normalize()
  return [a, b, c]
}

/**
 * C# 整列スクリプト (lines 308-366) の4象限側面法線スナップ + Case 3 平面法線スナップ
 * 主軸 axisZ に直交する断面基底 (axisX, axisY) をモデルの主側面法線にピタリと一致させる
 */
export function snapXYAxesByQuadrantNormals(
  faces: MeshFace[],
  axisX: THREE.Vector3,
  axisY: THREE.Vector3,
  axisZ: THREE.Vector3,
): {
  u: THREE.Vector3
  v: THREE.Vector3
  w: THREE.Vector3
  xyRotationRad: number
  sideCount: number
} {
  let q0x = 0, q0y = 0, q0w = 0
  let q1x = 0, q1y = 0, q1w = 0
  let q2x = 0, q2y = 0, q2w = 0
  let q3x = 0, q3y = 0, q3w = 0
  const nX3D = new THREE.Vector3()
  const nY3D = new THREE.Vector3()
  let sideCount = 0

  for (const f of faces) {
    const nx = f.normal.dot(axisX)
    const ny = f.normal.dot(axisY)
    const nz = f.normal.dot(axisZ)
    if (Math.abs(nz) > 0.4) continue

    const xyLen = Math.hypot(nx, ny)
    if (xyLen < 1e-10) continue

    const ux = nx / xyLen
    const uy = ny / xyLen
    const w = f.area

    sideCount++
    if (ux > Math.abs(uy)) {
      q0x += ux * w
      q0y += uy * w
      q0w += w
      nX3D.addScaledVector(f.normal, w)
    } else if (uy > Math.abs(ux)) {
      q1x += ux * w
      q1y += uy * w
      q1w += w
      nY3D.addScaledVector(f.normal, w)
    } else if (-ux > Math.abs(uy)) {
      q2x += ux * w
      q2y += uy * w
      q2w += w
      nX3D.addScaledVector(f.normal, -w)
    } else if (-uy > Math.abs(ux)) {
      q3x += ux * w
      q3y += uy * w
      q3w += w
      nY3D.addScaledVector(f.normal, -w)
    }
  }

  if (sideCount === 0) {
    return {
      u: axisX.clone(),
      v: axisY.clone(),
      w: axisZ.clone(),
      xyRotationRad: 0,
      sideCount: 0,
    }
  }

  // X方向側面とY方向側面の両方に十分な面積がある場合、3D側面法線の外積で長手軸 axisZ の三角形分割スキューを補正
  let refinedZ = axisZ.clone()
  const xWeight = q0w + q2w
  const yWeight = q1w + q3w
  const totalSideWeight = xWeight + yWeight
  if (
    xWeight > totalSideWeight * 0.1 &&
    yWeight > totalSideWeight * 0.1 &&
    nX3D.lengthSq() > 1e-8 &&
    nY3D.lengthSq() > 1e-8
  ) {
    const crossZ = new THREE.Vector3().crossVectors(nX3D.normalize(), nY3D.normalize())
    if (crossZ.lengthSq() > 0.25) {
      crossZ.normalize()
      if (crossZ.dot(refinedZ) < 0) crossZ.negate()
      // PCA長手軸と5度以内(cos 5° ≈ 0.996)で一致している場合、真の側面エッジ方向へスナップ
      if (crossZ.dot(refinedZ) > 0.995) {
        refinedZ.copy(crossZ)
      }
    }
  }

  let bestNx = 1
  let bestNy = 0
  let bestW = 0

  if (q0w > bestW) { bestW = q0w; bestNx = q0x / q0w; bestNy = q0y / q0w }
  if (q1w > bestW) { bestW = q1w; bestNx = q1x / q1w; bestNy = q1y / q1w }
  if (q2w > bestW) { bestW = q2w; bestNx = q2x / q2w; bestNy = q2y / q2w }
  if (q3w > bestW) { bestW = q3w; bestNx = q3x / q3w; bestNy = q3y / q3w }

  const bLen = Math.hypot(bestNx, bestNy)
  if (bLen > 1e-10) {
    bestNx /= bLen
    bestNy /= bLen
  }

  // 主側面法線の角度を最も近い90度単位の軸へスナップ（X/Yの幅・厚み軸の入れ替わりを防止）
  const angle = Math.atan2(bestNy, bestNx)
  const snappedAngle = Math.round(angle / (Math.PI * 0.5)) * (Math.PI * 0.5)
  const delta = angle - snappedAngle

  const cos = Math.cos(delta)
  const sin = Math.sin(delta)

  const rawU = new THREE.Vector3()
    .addScaledVector(axisX, cos)
    .addScaledVector(axisY, sin)
  const u = rawU.sub(refinedZ.clone().multiplyScalar(rawU.dot(refinedZ))).normalize()
  const v = new THREE.Vector3().crossVectors(refinedZ, u).normalize()

  return { u, v, w: refinedZ, xyRotationRad: delta, sideCount }
}

/**
 * 2D 凸包の微小な走査ノイズ頂点を除去し、平行四辺形や角材のマクロな直線エッジを抽出
 */
function simplifyConvexHull2D(hull: Point2D[], relTol = 0.022): Point2D[] {
  if (!hull || hull.length <= 4) return hull.slice()

  let minX = Infinity, maxX = -Infinity
  let minY = Infinity, maxY = -Infinity
  for (const p of hull) {
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
  }
  const maxSpan = Math.max(1e-4, Math.max(maxX - minX, maxY - minY))
  const tol = relTol * maxSpan

  const poly = hull.slice()
  while (poly.length > 4) {
    const n = poly.length
    let minDev = Infinity
    let bestIdx = -1

    for (let i = 0; i < n; i++) {
      const a = poly[(i - 1 + n) % n]
      const b = poly[i]
      const c = poly[(i + 1) % n]
      const acX = c.x - a.x
      const acY = c.y - a.y
      const lenAC = Math.hypot(acX, acY)
      const dev =
        lenAC > 1e-8
          ? Math.abs(cross2D(a, b, c)) / lenAC
          : Math.hypot(b.x - a.x, b.y - a.y)
      if (dev < minDev) {
        minDev = dev
        bestIdx = i
      }
    }

    if (bestIdx >= 0 && minDev <= tol) {
      poly.splice(bestIdx, 1)
    } else {
      break
    }
  }

  return poly
}

/**
 * 2D 平面 (uAxis, vAxis) 内の回転角探索（v5.0: 平行四辺形および角材の長辺完全追従ロック付き）
 */
function optimize2DPlaneRotation(
  pts: THREE.Vector3[],
  faces: MeshFace[],
  cen: THREE.Vector3,
  spanFixed: number,
  uAxis: THREE.Vector3,
  vAxis: THREE.Vector3,
  wFixed: THREE.Vector3,
): { u: THREE.Vector3; v: THREE.Vector3 } {
  const pts2D: Point2D[] = []
  for (const p of pts) {
    const dx = p.x - cen.x
    const dy = p.y - cen.y
    const dz = p.z - cen.z
    pts2D.push({
      x: dx * uAxis.x + dy * uAxis.y + dz * uAxis.z,
      y: dx * vAxis.x + dy * vAxis.y + dz * vAxis.z,
    })
  }

  const hull = computeConvexHull2D(pts2D)
  if (hull.length < 3) return { u: uAxis.clone(), v: vAxis.clone() }

  const simpHull = simplifyConvexHull2D(hull, 0.022)
  const edgeDirs: Point2D[] = []
  const edgeLens: number[] = []
  for (let i = 0; i < simpHull.length; i++) {
    const p0 = simpHull[i]
    const p1 = simpHull[(i + 1) % simpHull.length]
    const dx = p1.x - p0.x
    const dy = p1.y - p0.y
    const len = Math.hypot(dx, dy)
    if (len < 1e-6) continue
    edgeDirs.push({ x: dx / len, y: dy / len })
    edgeLens.push(len)
  }

  let maxParallelHullLen = 0
  for (let i = 0; i < edgeDirs.length; i++) {
    const dRef = edgeDirs[i]
    let support = 0
    for (let j = 0; j < edgeDirs.length; j++) {
      const dCur = edgeDirs[j]
      const dot = Math.abs(dRef.x * dCur.x + dRef.y * dCur.y)
      if (dot > 0.995) {
        const s = (dot - 0.995) / 0.005
        support += edgeLens[j] * s * s
      }
    }
    if (support > maxParallelHullLen) maxParallelHullLen = support
  }

  // C# v5.0 互換: 最小面積外接平行四辺形の長辺方向 (quadLongDir) を検出し、角丸の平行四辺形材でも長辺にロック
  let quadLongDir: Point2D = { x: 0, y: 1 }
  let quadFitRatio = 0
  if (simpHull.length >= 3) {
    let bestQArea = Infinity
    let bestQ: [Point2D, Point2D, Point2D, Point2D] | null = null
    const qDirs = edgeDirs.slice(0, 24)
    for (let i = 0; i < qDirs.length; i++) {
      const e1 = qDirs[i]
      const n1 = { x: -e1.y, y: e1.x }
      for (let j = i; j < qDirs.length; j++) {
        const n2 = i === j ? e1 : { x: -qDirs[j].y, y: qDirs[j].x }
        const det = n1.x * n2.y - n1.y * n2.x
        if (Math.abs(det) < 0.25) continue
        let min1 = Infinity, max1 = -Infinity, min2 = Infinity, max2 = -Infinity
        for (const p of simpHull) {
          const d1 = p.x * n1.x + p.y * n1.y
          const d2 = p.x * n2.x + p.y * n2.y
          if (d1 < min1) min1 = d1
          if (d1 > max1) max1 = d1
          if (d2 < min2) min2 = d2
          if (d2 > max2) max2 = d2
        }
        const area = ((max1 - min1) * (max2 - min2)) / Math.abs(det)
        if (area < bestQArea) {
          bestQArea = area
          const solve = (c1: number, c2: number): Point2D => ({
            x: (c1 * n2.y - c2 * n1.y) / det,
            y: (n1.x * c2 - n2.x * c1) / det,
          })
          bestQ = [solve(min1, min2), solve(max1, min2), solve(max1, max2), solve(min1, max2)]
        }
      }
    }
    if (bestQ && bestQArea > 1e-6) {
      const hullArea = Math.max(1e-6, polygonArea2D(hull))
      quadFitRatio = Math.min(1, hullArea / bestQArea)
      const qe0x = bestQ[1].x - bestQ[0].x, qe0y = bestQ[1].y - bestQ[0].y
      const qe1x = bestQ[2].x - bestQ[1].x, qe1y = bestQ[2].y - bestQ[1].y
      const l0 = Math.hypot(qe0x, qe0y), l1 = Math.hypot(qe1x, qe1y)
      if (l0 >= l1 && l0 > 1e-6) quadLongDir = { x: qe0x / l0, y: qe0y / l0 }
      else if (l1 > 1e-6) quadLongDir = { x: qe1x / l1, y: qe1y / l1 }
    }
  }

  const norm2D: Point2D[] = []
  const normW: number[] = []
  let totalPlaneNormW = 0
  const fStep = Math.max(1, Math.floor(faces.length / 250))
  for (let i = 0; i < faces.length; i += fStep) {
    const fn = faces[i].normal
    if (Math.abs(fn.dot(wFixed)) > 0.35) continue
    const nx = fn.dot(uAxis)
    const ny = fn.dot(vAxis)
    const len = Math.hypot(nx, ny)
    if (len < 0.7) continue
    const w = faces[i].area
    norm2D.push({ x: nx / len, y: ny / len })
    normW.push(w)
    totalPlaneNormW += w
  }

  const foldPiOver2 = (a: number) => a - Math.round(a / (Math.PI * 0.5)) * (Math.PI * 0.5)

  const candidates: number[] = [0]
  for (let deg = -45; deg <= 45; deg += 1) {
    candidates.push((deg * Math.PI) / 180)
  }

  for (let i = 0; i < hull.length; i++) {
    const p0 = hull[i]
    const p1 = hull[(i + 1) % hull.length]
    const dx = p1.x - p0.x
    const dy = p1.y - p0.y
    if (dx * dx + dy * dy < 1e-10) continue
    candidates.push(foldPiOver2(Math.atan2(dy, dx)))
  }
  for (const ed of edgeDirs) {
    candidates.push(foldPiOver2(Math.atan2(ed.y, ed.x)))
  }
  candidates.push(foldPiOver2(Math.atan2(quadLongDir.y, quadLongDir.x)))
  for (const nd of norm2D) {
    candidates.push(foldPiOver2(Math.atan2(nd.y, nd.x)))
  }

  const evalAngle = (angle: number): number => {
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const nH = hull.length
    let uMin = Infinity, uMax = -Infinity
    let vMin = Infinity, vMax = -Infinity

    for (let i = 0; i < nH; i++) {
      const p = hull[i]
      const u = p.x * cos + p.y * sin
      const v = -p.x * sin + p.y * cos
      if (u < uMin) uMin = u
      if (u > uMax) uMax = u
      if (v < vMin) vMin = v
      if (v > vMax) vMax = v
    }

    const spanU = Math.max(1e-4, uMax - uMin)
    const spanV = Math.max(1e-4, vMax - vMin)
    const s3 = Math.max(1e-4, spanFixed)

    const sorted = [spanU, spanV, s3].sort((a, b) => b - a)
    const L = sorted[0]
    const W = sorted[1]
    const T = sorted[2]
    const geomCost = L * W * W * T * T

    const vIsLong = spanV >= spanU
    const longAxis2D: Point2D = vIsLong ? { x: -sin, y: cos } : { x: cos, y: sin }
    const transAxis2D: Point2D = vIsLong ? { x: cos, y: sin } : { x: -sin, y: cos }
    const planeContainsLongAxis = Math.max(spanU, spanV) >= s3 * 0.95

    let hullLongAlign = 0
    if (maxParallelHullLen > 1e-6 && edgeDirs.length > 0) {
      let alignedLen = 0
      for (let i = 0; i < edgeDirs.length; i++) {
        const ed = edgeDirs[i]
        const dot = Math.abs(ed.x * longAxis2D.x + ed.y * longAxis2D.y)
        if (dot > 0.995) {
          const sharpness = (dot - 0.995) / 0.005
          alignedLen += edgeLens[i] * sharpness * sharpness
        }
      }
      const r = Math.min(1, alignedLen / maxParallelHullLen)
      hullLongAlign = r * r * r
    }

    let quadLongAlign = 0
    if (quadFitRatio >= 0.78) {
      const qDot = Math.abs(quadLongDir.x * longAxis2D.x + quadLongDir.y * longAxis2D.y)
      if (qDot > 0.995) {
        const qSharp = (qDot - 0.995) / 0.005
        quadLongAlign = quadFitRatio * qSharp * qSharp
      }
    }
    const edgeScore = Math.max(hullLongAlign, quadLongAlign)

    let normAlign = 0
    if (totalPlaneNormW > 1e-9) {
      let alignedW = 0
      for (let i = 0; i < norm2D.length; i++) {
        const n = norm2D[i]
        const m = planeContainsLongAxis
          ? Math.abs(n.x * transAxis2D.x + n.y * transAxis2D.y)
          : Math.max(Math.abs(n.x * cos + n.y * sin), Math.abs(-n.x * sin + n.y * cos))
        if (m > 0.990) {
          const sharpness = (m - 0.990) / 0.010
          alignedW += normW[i] * sharpness * sharpness
        }
      }
      normAlign = alignedW / totalPlaneNormW
    }

    return geomCost * (1.0 - 0.42 * edgeScore - 0.20 * normAlign)
  }

  let bestAngle = 0
  let bestScore = Infinity
  for (const ang of candidates) {
    const sc = evalAngle(ang)
    if (sc < bestScore) {
      bestScore = sc
      bestAngle = ang
    }
  }

  const centerAng = bestAngle
  for (let step = -30; step <= 30; step++) {
    const ang = centerAng + (step * 0.05 * Math.PI) / 180
    const sc = evalAngle(ang)
    if (sc < bestScore) {
      bestScore = sc
      bestAngle = ang
    }
  }

  if (Math.abs(bestAngle) < 1e-6) {
    return { u: uAxis.clone(), v: vAxis.clone() }
  }

  const cos = Math.cos(bestAngle)
  const sin = Math.sin(bestAngle)
  const newU = new THREE.Vector3()
    .addScaledVector(uAxis, cos)
    .addScaledVector(vAxis, sin)
    .normalize()
  const newV = new THREE.Vector3().crossVectors(wFixed, newU).normalize()
  return { u: newU, v: newV }
}

/**
 * 添付 C# スクリプト（整列スクリプト.txt v4.0: RealignSingle）の四角柱整列アルゴリズムを実装・統合。
 * 1. 面重心 + 頂点の複合点群による PCA (axLong, axMid, axShort)
 * 2. 3平面 (XZ, YZ, XY) の2D凸包キャリパー＆25%-75%スライスドリフト最小化による長手方向平行化ロック
 * 3. 側面法線の4象限クラスタリングによる XY 回転スナップ
 * 4. 充填率 (fillRatio = meshVol / abbVol < fillThresh) による異形材判定とガード付き Case 2 / Case 3 補正
 */
export function computeCSharpRealignedFrame(
  faces: MeshFace[],
  sampleVertices: THREE.Vector3[],
  actualVolumeM3: number,
  unitScale: number,
  fillThresh = 0.70,
  topAreaThresh = 0.08,
  sideFlatThresh = 0.05,
): CSharpRealignedFrame {
  // 1. 3種の初期シード生成 (C# v5.0 互換: 未重み付きPCA + 面積重み付き表面PCA + 主面法線クラスタシード)
  const combinedPts: THREE.Vector3[] = []
  for (const f of faces) {
    combinedPts.push(f.center)
  }
  for (const v of sampleVertices) {
    combinedPts.push(v)
  }

  const pca = computePCA(combinedPts.length > 0 ? combinedPts : sampleVertices)
  const awPca = computeAreaWeightedPCA(faces)
  const cen = faces.length > 0 ? awPca.center : pca.center

  const dominantClusters = clusterFaceNormals(faces)
  const fn1 = dominantClusters[0] ?? awPca.e1
  const fn2 = dominantClusters[1] ?? awPca.e2

  const seedFrames: [THREE.Vector3, THREE.Vector3, THREE.Vector3][] = [
    makeOrthonormalFrame(pca.e1, pca.e2),
    makeOrthonormalFrame(awPca.e1, awPca.e2),
    makeOrthonormalFrame(fn1, fn2),
  ]

  const computeExtents = (axX: THREE.Vector3, axY: THREE.Vector3, axZ: THREE.Vector3) => {
    let x0 = Infinity, x1 = -Infinity
    let y0 = Infinity, y1 = -Infinity
    let z0 = Infinity, z1 = -Infinity
    for (const p of sampleVertices) {
      const dx = p.x - cen.x
      const dy = p.y - cen.y
      const dz = p.z - cen.z
      const px = dx * axX.x + dy * axX.y + dz * axX.z
      const py = dx * axY.x + dy * axY.y + dz * axY.z
      const pz = dx * axZ.x + dy * axZ.y + dz * axZ.z
      if (px < x0) x0 = px
      if (px > x1) x1 = px
      if (py < y0) y0 = py
      if (py > y1) y1 = py
      if (pz < z0) z0 = pz
      if (pz > z1) z1 = pz
    }
    const sx = Math.max(1e-4, x1 - x0)
    const sy = Math.max(1e-4, y1 - y0)
    const sz = Math.max(1e-4, z1 - z0)
    return { x0, x1, y0, y1, z0, z1, sx, sy, sz, rawVol: sx * sy * sz }
  }

  let bestSeedCost = Infinity
  let axLong = seedFrames[0][0]
  let axMid = seedFrames[0][1]
  let axShort = seedFrames[0][2]

  for (const seed of seedFrames) {
    let cLong = seed[0].clone()
    let cMid = seed[1].clone()
    let cShort = seed[2].clone()

    // 2. 3平面 (XZ, YZ, XY) 凸包キャリパー最適化
    for (let pass = 0; pass < 2; pass++) {
      const extA = computeExtents(cMid, cShort, cLong)
      const rXZ = optimize2DPlaneRotation(sampleVertices, faces, cen, extA.sy, cMid, cLong, cShort)
      cMid = rXZ.u
      cLong = rXZ.v

      const extB = computeExtents(cMid, cShort, cLong)
      const rYZ = optimize2DPlaneRotation(sampleVertices, faces, cen, extB.sx, cShort, cLong, cMid)
      cShort = rYZ.u
      cLong = rYZ.v

      const extC = computeExtents(cMid, cShort, cLong)
      const rXY = optimize2DPlaneRotation(sampleVertices, faces, cen, extC.sz, cMid, cShort, cLong)
      cMid = rXY.u
      cShort = rXY.v
    }

    const chk = computeExtents(cMid, cShort, cLong)
    const sorted = [
      { span: chk.sz, vec: cLong },
      { span: chk.sx, vec: cMid },
      { span: chk.sy, vec: cShort },
    ].sort((a, b) => b.span - a.span)
    cLong = sorted[0].vec.clone().normalize()
    cMid = sorted[1].vec.clone().normalize()
    cShort = new THREE.Vector3().crossVectors(cLong, cMid).normalize()

    const cost = sorted[0].span * sorted[1].span * sorted[1].span * sorted[2].span * sorted[2].span
    if (cost < bestSeedCost) {
      bestSeedCost = cost
      axLong = cLong
      axMid = cMid
      axShort = cShort
    }
  }

  // 軸の向きをワールド正方向・右手系に統一
  if (axLong.z < 0) axLong.negate()
  if (axMid.x < 0) axMid.negate()
  if (axShort.y < 0) axShort.negate()
  if (new THREE.Vector3().crossVectors(axMid, axShort).dot(axLong) < 0) {
    axShort.negate()
  }

  let axisX = axMid.clone()
  let axisY = axShort.clone()
  let axisZ = axLong.clone()

  // 3. 4象限側面法線スナップ + 3D長手軸スナップ (スパン悪化がない場合のみ採用)
  const snapRes = snapXYAxesByQuadrantNormals(faces, axisX, axisY, axisZ)
  const extBeforeSnap = computeExtents(axisX, axisY, axisZ)
  const extAfterSnap = computeExtents(snapRes.u, snapRes.v, snapRes.w)
  if (extAfterSnap.rawVol <= extBeforeSnap.rawVol * 1.01) {
    axisX = snapRes.u
    axisY = snapRes.v
    axisZ = snapRes.w
  }

  // 4. BoundingBox 体積と充填率 fillRatio の計算
  const volScale = unitScale === 1 ? 1e-9 : 1
  const ext1 = computeExtents(axisX, axisY, axisZ)
  const abbVolM3 = ext1.rawVol * volScale
  const fillRatio = abbVolM3 > 1e-12 ? actualVolumeM3 / abbVolM3 : 1.0
  const isIrregular = fillRatio < fillThresh
  let baseCost = ext1.sz * ext1.sx * ext1.sx * ext1.sy * ext1.sy

  let usedCase2 = false
  let usedCase3 = false
  let maxOppDist = ext1.sy
  let irregFlag = ''

  let totalArea = 0
  for (const f of faces) totalArea += f.area

  if (isIrregular && faces.length > 0) {
    // ---------------------------------------------------------
    // Case 2: 上面（または底面）の平坦面PCAによる傾き補正 (ガード付き)
    // ---------------------------------------------------------
    const topPts: THREE.Vector3[] = []
    let topAreaSum = 0

    for (const f of faces) {
      const nz = f.normal.dot(axisZ)
      if (nz < 0.8) continue
      topPts.push(f.center, f.a, f.b, f.c)
      topAreaSum += f.area
    }

    const topAreaRatio = totalArea > 1e-6 ? topAreaSum / totalArea : 0
    if (topAreaRatio > topAreaThresh && topPts.length >= 4) {
      const topPca = computePCA(topPts)
      const topNormal = topPca.e3.clone()
      if (topNormal.dot(axisZ) < 0) topNormal.negate()
      topNormal.normalize()

      let maxDev = 0
      for (const tp of topPts) {
        const dev = Math.abs(tp.clone().sub(topPca.center).dot(topNormal))
        if (dev > maxDev) maxDev = dev
      }

      // 立方根 (V^(1/3)) によりモデル単位系(mm / m)に依存しない正確な長さ次元のスケール基準を算出
      const topExtent = Math.cbrt(ext1.rawVol > 1e-9 ? ext1.rawVol : 1.0)
      if (maxDev < topExtent * 0.05) {
        const dotZ = Math.min(1, Math.max(-1, axisZ.dot(topNormal)))
        const tiltAngle = Math.acos(dotZ)
        if (tiltAngle > 0.001) {
          const qTilt = new THREE.Quaternion().setFromUnitVectors(axisZ, topNormal)
          const testX = axisX.clone().applyQuaternion(qTilt).normalize()
          const testY = axisY.clone().applyQuaternion(qTilt).normalize()
          const testZ = topNormal.clone()
          const extTest = computeExtents(testX, testY, testZ)
          const testCost = extTest.sz * extTest.sx * extTest.sx * extTest.sy * extTest.sy
          if (testCost <= baseCost * 0.995 && extTest.sx * extTest.sy <= ext1.sx * ext1.sy * 0.995) {
            axisX = testX
            axisY = testY
            axisZ = testZ
            baseCost = testCost
            usedCase2 = true
            irregFlag = `[Case2: tilt=${((tiltAngle * 180) / Math.PI).toFixed(2)}deg topArea=${topAreaRatio.toFixed(2)}]`
          }
        }
      }
    }

    // ---------------------------------------------------------
    // Case 3: 4方向の最も平坦な側面PCAによる90度スナップと厚み計測 (ガード付き)
    // ---------------------------------------------------------
    if (!usedCase2) {
      const sideDirs = [
        axisX.clone(),
        axisX.clone().negate(),
        axisY.clone(),
        axisY.clone().negate(),
      ]
      const pieceSize = Math.hypot(ext1.sx, ext1.sy, ext1.sz)
      let bestDeviation = Infinity
      let bestDirIdx = -1
      let bestSNorm = axisX.clone()
      let bestOrigin = cen.clone()

      for (let di = 0; di < 4; di++) {
        const dir = sideDirs[di]
        const facePts: THREE.Vector3[] = []
        for (const f of faces) {
          if (f.normal.dot(dir) < 0.866) continue
          facePts.push(f.center, f.a, f.b, f.c)
        }
        if (facePts.length < 4) continue

        const sPca = computePCA(facePts)
        const sNorm = sPca.e3.clone()
        if (sNorm.dot(dir) < 0) sNorm.negate()
        sNorm.normalize()

        let maxDev6 = 0
        for (const sp of facePts) {
          const dev6 = Math.abs(sp.clone().sub(sPca.center).dot(sNorm))
          if (dev6 > maxDev6) maxDev6 = dev6
        }

        const normDev = pieceSize > 1e-6 ? maxDev6 / pieceSize : 1.0
        if (normDev < bestDeviation) {
          bestDeviation = normDev
          bestDirIdx = di
          bestSNorm = sNorm
          bestOrigin = sPca.center
        }
      }

      if (bestDirIdx >= 0 && bestDeviation < sideFlatThresh) {
        const rx = bestSNorm.dot(axisX)
        const ry = bestSNorm.dot(axisY)
        if (Math.hypot(rx, ry) > 1e-10) {
          const refAngle = Math.atan2(ry, rx)
          const snappedAngle = Math.round(refAngle / (Math.PI * 0.5)) * (Math.PI * 0.5)
          const snapDelta = refAngle - snappedAngle
          const cos = Math.cos(snapDelta)
          const sin = Math.sin(snapDelta)

          const newX = new THREE.Vector3()
            .addScaledVector(axisX, cos)
            .addScaledVector(axisY, sin)
            .normalize()
          const newY = new THREE.Vector3().crossVectors(axisZ, newX).normalize()
          const extTest = computeExtents(newX, newY, axisZ)
          if (extTest.sx * extTest.sy <= ext1.sx * ext1.sy * 1.005) {
            axisX = newX
            axisY = newY
          }
        }

        const updatedDirs = [
          axisX.clone(),
          axisX.clone().negate(),
          axisY.clone(),
          axisY.clone().negate(),
        ]
        const snapRefDir = updatedDirs[bestDirIdx]
        let oppDist = 0
        for (const vp of sampleVertices) {
          const sd = vp.clone().sub(bestOrigin).dot(snapRefDir)
          if (-sd > oppDist) oppDist = -sd
        }
        if (oppDist > 1e-4) {
          maxOppDist = oppDist
        }
        usedCase3 = true
        irregFlag = `[Case3: flatDev=${bestDeviation.toFixed(3)} dir=${bestDirIdx} thickness=${maxOppDist.toFixed(1)}]`
      } else {
        irregFlag = `[Case1: fill=${fillRatio.toFixed(2)}]`
      }
    }
  }

  const finalExt = computeExtents(axisX, axisY, axisZ)
  const dimsSorted = [finalExt.sx, finalExt.sy, finalExt.sz].sort((a, b) => b - a)

  return {
    center: cen,
    axisX,
    axisY,
    axisZ,
    extL: dimsSorted[0],
    extM: dimsSorted[1],
    extS: dimsSorted[2],
    fillRatio,
    isIrregular,
    usedCase2,
    usedCase3,
    maxOppDist,
    diagnosticLog: `L=${dimsSorted[0].toFixed(1)} W=${dimsSorted[1].toFixed(1)} H=${dimsSorted[2].toFixed(1)} fill=${fillRatio.toFixed(2)} ${irregFlag}`.trim(),
  }
}

// -------------------------------------------------------------
// Step 2: 2D 凸包 (Convex Hull) と多角形フィッティング
// -------------------------------------------------------------

function cross2D(o: Point2D, a: Point2D, b: Point2D): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
}

/** 2D点群から反時計回りの凸包を算出 (Monotone Chain アルゴリズム) */
export function computeConvexHull2D(pts: Point2D[]): Point2D[] {
  if (pts.length <= 3) return [...pts]

  const sorted = [...pts].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x))

  const lower: Point2D[] = []
  for (const p of sorted) {
    while (lower.length >= 2 && cross2D(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-7) {
      lower.pop()
    }
    lower.push(p)
  }

  const upper: Point2D[] = []
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]
    while (upper.length >= 2 && cross2D(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-7) {
      upper.pop()
    }
    upper.push(p)
  }

  lower.pop()
  upper.pop()
  return lower.concat(upper)
}

/** 2D多角形の面積 (シューレースの公式) */
export function polygonArea2D(poly: Point2D[]): number {
  let area = 0
  const n = poly.length
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    area += poly[i].x * poly[j].y - poly[j].x * poly[i].y
  }
  return Math.abs(area) * 0.5
}

/**
 * 2D凸包に対する最小面積外接長方形 (Rotating Calipers) と C# 法線スナップ矩形の算出
 */
export function fitOrthogonalRect2D(hull: Point2D[]): {
  csRect: [Point2D, Point2D, Point2D, Point2D]
  minRect: [Point2D, Point2D, Point2D, Point2D]
  csArea: number
  minArea: number
} {
  let minX = Infinity, maxX = -Infinity
  let minY = Infinity, maxY = -Infinity
  for (const p of hull) {
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
  }

  // C# 4象限側面法線スナップ済みの (u, v) 軸に沿った直交矩形
  const csRect: [Point2D, Point2D, Point2D, Point2D] = [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ]
  const csArea = Math.max(1e-6, (maxX - minX) * (maxY - minY))

  let bestRect = csRect
  let bestArea = csArea

  // 凸包の各エッジ方向に沿った外接長方形を探索 (Rotating Calipers)
  const n = hull.length
  for (let i = 0; i < n; i++) {
    const p1 = hull[i]
    const p2 = hull[(i + 1) % n]
    const dx = p2.x - p1.x
    const dy = p2.y - p1.y
    const len = Math.hypot(dx, dy)
    if (len < 1e-6) continue

    const ux = dx / len
    const uy = dy / len
    const vx = -uy
    const vy = ux

    let u0 = Infinity, u1 = -Infinity
    let v0 = Infinity, v1 = -Infinity
    for (const p of hull) {
      const pu = p.x * ux + p.y * uy
      const pv = p.x * vx + p.y * vy
      if (pu < u0) u0 = pu
      if (pu > u1) u1 = pu
      if (pv < v0) v0 = pv
      if (pv > v1) v1 = pv
    }

    const area = (u1 - u0) * (v1 - v0)
    if (area < bestArea) {
      bestArea = area
      bestRect = [
        { x: u0 * ux + v0 * vx, y: u0 * uy + v0 * vy },
        { x: u1 * ux + v0 * vx, y: u1 * uy + v0 * vy },
        { x: u1 * ux + v1 * vx, y: u1 * uy + v1 * vy },
        { x: u0 * ux + v1 * vx, y: u0 * uy + v1 * vy },
      ]
    }
  }

  return { csRect, minRect: bestRect, csArea, minArea: bestArea }
}

/**
 * 2D凸包頂点群から最大内接三角形を探索し、重心からの必要スケールで全点外接化
 */
export function fitTriangle(hull: Point2D[]): {
  tri: [Point2D, Point2D, Point2D]
  inscribedRatio: number
} {
  const n = hull.length
  if (n <= 3) {
    const t0 = hull[0] || { x: 0, y: 0 }
    const t1 = hull[1] || { x: 1, y: 0 }
    const t2 = hull[2] || { x: 0, y: 1 }
    return { tri: [t0, t1, t2], inscribedRatio: 1.0 }
  }

  // 1. 最大面積となる3頂点を探索 (凸包頂点数が多い場合はステップ間引きで O(N^3) ボトルネックを回避)
  let maxArea = -1
  let best = [0, 1, 2]
  const triStep = Math.max(1, Math.floor(n / 48))
  for (let i = 0; i < n; i += triStep) {
    for (let j = i + 1; j < n; j += triStep) {
      for (let k = j + 1; k < n; k += triStep) {
        const area =
          Math.abs(
            (hull[j].x - hull[i].x) * (hull[k].y - hull[i].y) -
              (hull[j].y - hull[i].y) * (hull[k].x - hull[i].x),
          ) * 0.5
        if (area > maxArea) {
          maxArea = area
          best = [i, j, k]
        }
      }
    }
  }

  const corners: [Point2D, Point2D, Point2D] = [
    { ...hull[best[0]] },
    { ...hull[best[1]] },
    { ...hull[best[2]] },
  ]
  const hullArea = polygonArea2D(hull)
  const inscribedRatio = maxArea / Math.max(1e-6, hullArea)

  // 2. 重心からの微小スケール拡張で食み出しを防止
  const cx = (corners[0].x + corners[1].x + corners[2].x) / 3
  const cy = (corners[0].y + corners[1].y + corners[2].y) / 3

  let maxScale = 1.0
  for (let i = 0; i < 3; i++) {
    const c1 = corners[i]
    const c2 = corners[(i + 1) % 3]
    const tx = c2.x - c1.x
    const ty = c2.y - c1.y
    const len = Math.hypot(tx, ty)
    if (len < 1e-6) continue
    const nx = -ty / len
    const ny = tx / len
    const edgeDist = (c1.x - cx) * nx + (c1.y - cy) * ny
    if (edgeDist <= 1e-4) continue

    for (const p of hull) {
      const d = (p.x - c1.x) * nx + (p.y - c1.y) * ny
      if (d > 0) {
        const reqS = 1.0 + d / edgeDist
        if (reqS > maxScale) maxScale = reqS
      }
    }
  }

  const finalScale = Math.min(1.05, Math.max(1.0, maxScale))
  const tri: [Point2D, Point2D, Point2D] = [
    { x: cx + (corners[0].x - cx) * finalScale, y: cy + (corners[0].y - cy) * finalScale },
    { x: cx + (corners[1].x - cx) * finalScale, y: cy + (corners[1].y - cy) * finalScale },
    { x: cx + (corners[2].x - cx) * finalScale, y: cy + (corners[2].y - cy) * finalScale },
  ]

  return { tri, inscribedRatio }
}

/**
 * 2D凸包から C# 直交四角柱断面・外接長方形・平行四辺形・一般四角形（4頂点）を統合フィッティング
 */
export function fitQuad(hull: Point2D[]): {
  quad: [Point2D, Point2D, Point2D, Point2D]
  inscribedRatio: number
  isOrthogonalRect: boolean
} {
  const { csRect, minRect, csArea, minArea: rectArea } = fitOrthogonalRect2D(hull)
  // C# 側面法線スナップ矩形が Caliper 最小矩形と 3% 以内なら C# 軸整合矩形を優先
  const bestOrthoRect = csArea <= rectArea * 1.03 ? csRect : minRect
  const bestOrthoArea = polygonArea2D(bestOrthoRect)

  const n = hull.length
  if (n <= 4) {
    if (n === 4) {
      const hullQuad: [Point2D, Point2D, Point2D, Point2D] = [hull[0], hull[1], hull[2], hull[3]]
      const hArea = polygonArea2D(hullQuad)
      if (hArea >= bestOrthoArea * 0.94) {
        return { quad: bestOrthoRect, inscribedRatio: 1.0, isOrthogonalRect: true }
      }
      return { quad: hullQuad, inscribedRatio: 1.0, isOrthogonalRect: false }
    }
    return { quad: bestOrthoRect, inscribedRatio: 1.0, isOrthogonalRect: true }
  }

  // 1. 凸包頂点から最大面積の内接4頂点を抽出 (簡略化・ステップ間引きにより O(N^4) フリーズを完全解消)
  const searchHull = n > 32 ? simplifyConvexHull2D(hull, 0.01) : hull
  const sn = searchHull.length
  const quadStep = Math.max(1, Math.floor(sn / 32))
  let maxArea = -1
  let bestPts: [Point2D, Point2D, Point2D, Point2D] = [
    hull[0],
    hull[Math.min(1, n - 1)],
    hull[Math.min(2, n - 1)],
    hull[Math.min(3, n - 1)],
  ]
  for (let i = 0; i < sn; i += quadStep) {
    for (let j = i + 1; j < sn; j += quadStep) {
      for (let k = j + 1; k < sn; k += quadStep) {
        for (let l = k + 1; l < sn; l += quadStep) {
          const a1 =
            Math.abs(
              (searchHull[j].x - searchHull[i].x) * (searchHull[k].y - searchHull[i].y) -
                (searchHull[j].y - searchHull[i].y) * (searchHull[k].x - searchHull[i].x),
            ) * 0.5
          const a2 =
            Math.abs(
              (searchHull[l].x - searchHull[i].x) * (searchHull[k].y - searchHull[i].y) -
                (searchHull[l].y - searchHull[i].y) * (searchHull[k].x - searchHull[i].x),
            ) * 0.5
          const area = a1 + a2
          if (area > maxArea) {
            maxArea = area
            bestPts = [searchHull[i], searchHull[j], searchHull[k], searchHull[l]]
          }
        }
      }
    }
  }

  const corners: [Point2D, Point2D, Point2D, Point2D] = [
    { ...bestPts[0] },
    { ...bestPts[1] },
    { ...bestPts[2] },
    { ...bestPts[3] },
  ]
  const hullArea = polygonArea2D(hull)
  const inscribedRatio = maxArea / Math.max(1e-6, hullArea)

  // 2. 重心からの微小スケール拡張
  const cx = (corners[0].x + corners[1].x + corners[2].x + corners[3].x) / 4
  const cy = (corners[0].y + corners[1].y + corners[2].y + corners[3].y) / 4

  let maxScale = 1.0
  for (let i = 0; i < 4; i++) {
    const c1 = corners[i]
    const c2 = corners[(i + 1) % 4]
    const tx = c2.x - c1.x
    const ty = c2.y - c1.y
    const len = Math.hypot(tx, ty)
    if (len < 1e-6) continue
    const nx = -ty / len
    const ny = tx / len
    const edgeDist = (c1.x - cx) * nx + (c1.y - cy) * ny
    if (edgeDist <= 1e-4) continue

    for (const p of hull) {
      const d = (p.x - c1.x) * nx + (p.y - c1.y) * ny
      if (d > 0) {
        const reqS = 1.0 + d / edgeDist
        if (reqS > maxScale) maxScale = reqS
      }
    }
  }

  const finalScale = Math.min(1.05, Math.max(1.0, maxScale))
  const cornerQuad: [Point2D, Point2D, Point2D, Point2D] = [
    { x: cx + (corners[0].x - cx) * finalScale, y: cy + (corners[0].y - cy) * finalScale },
    { x: cx + (corners[1].x - cx) * finalScale, y: cy + (corners[1].y - cy) * finalScale },
    { x: cx + (corners[2].x - cx) * finalScale, y: cy + (corners[2].y - cy) * finalScale },
    { x: cx + (corners[3].x - cx) * finalScale, y: cy + (corners[3].y - cy) * finalScale },
  ]

  let bestSkewQuad = cornerQuad
  let minSkewArea = polygonArea2D(cornerQuad)

  // 3. 簡略化凸包エッジペアによる外接平行四辺形の探索（斜めカット等の平行面を高速検出）
  const simpForDirs = simplifyConvexHull2D(hull, 0.015)
  let totalPerim = 0
  for (let i = 0; i < simpForDirs.length; i++) {
    const p1 = simpForDirs[i]
    const p2 = simpForDirs[(i + 1) % simpForDirs.length]
    totalPerim += Math.hypot(p2.x - p1.x, p2.y - p1.y)
  }
  const dirs: Point2D[] = []
  for (let i = 0; i < simpForDirs.length && dirs.length < 24; i++) {
    const p1 = simpForDirs[i]
    const p2 = simpForDirs[(i + 1) % simpForDirs.length]
    const dx = p2.x - p1.x
    const dy = p2.y - p1.y
    const len = Math.hypot(dx, dy)
    if (len > Math.max(1e-6, totalPerim * 0.025)) {
      dirs.push({ x: dx / len, y: dy / len })
    }
  }

  for (let i = 0; i < dirs.length; i++) {
    const d1 = dirs[i]
    const norm1 = { x: -d1.y, y: d1.x }
    for (let j = i + 1; j < dirs.length; j++) {
      const d2 = dirs[j]
      const cross = Math.abs(d1.x * d2.y - d1.y * d2.x)
      if (cross < 0.15) continue

      const norm2 = { x: -d2.y, y: d2.x }

      let min1 = Infinity, max1 = -Infinity
      let min2 = Infinity, max2 = -Infinity

      for (const p of hull) {
        const p1 = p.x * norm1.x + p.y * norm1.y
        const p2 = p.x * norm2.x + p.y * norm2.y
        if (p1 < min1) min1 = p1
        if (p1 > max1) max1 = p1
        if (p2 < min2) min2 = p2
        if (p2 > max2) max2 = p2
      }

      const area = ((max1 - min1) * (max2 - min2)) / cross
      if (area < minSkewArea * 1.02) {
        const det = norm1.x * norm2.y - norm1.y * norm2.x
        const getIntersect = (c1: number, c2: number): Point2D => ({
          x: (c1 * norm2.y - c2 * norm1.y) / det,
          y: (norm1.x * c2 - norm2.x * c1) / det,
        })

        const v0 = getIntersect(min1, min2)
        const v1 = getIntersect(max1, min2)
        const v2 = getIntersect(max1, max2)
        const v3 = getIntersect(min1, max2)

        minSkewArea = area
        bestSkewQuad = [v0, v1, v2, v3]
      }
    }
  }

  // 4. C# 直交四角柱断面 (bestOrthoRect) と 斜め平行四辺形断面 (bestSkewQuad) の統合判定:
  // 斜めカットによって面積が 6% 以上明確に削減される場合のみ平行四辺形を採用し、
  // それ以外の一般的な角材・板材では C# アルゴリズムの直交90度四角柱を採用する
  if (minSkewArea < bestOrthoArea * 0.94) {
    return { quad: bestSkewQuad, inscribedRatio, isOrthogonalRect: false }
  }

  return { quad: bestOrthoRect, inscribedRatio, isOrthogonalRect: true }
}

/** 2D凸包の円形度 (Circularity) と外接円半径 */
export function computeCircularity(hull: Point2D[]): {
  circularity: number
  radius: number
  area: number
  center: Point2D
} {
  const hullArea = polygonArea2D(hull)
  let perim = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < hull.length; i++) {
    const p1 = hull[i]
    const p2 = hull[(i + 1) % hull.length]
    perim += Math.hypot(p2.x - p1.x, p2.y - p1.y)
    cx += p1.x
    cy += p1.y
  }
  cx /= Math.max(1, hull.length)
  cy /= Math.max(1, hull.length)

  const circularity = perim > 0 ? (4 * Math.PI * hullArea) / (perim * perim) : 0

  let maxR = 0
  for (const p of hull) {
    const d = Math.hypot(p.x - cx, p.y - cy)
    if (d > maxR) maxR = d
  }

  const radius = Math.max(1e-4, maxR)
  const area = Math.PI * radius * radius

  return { circularity, radius, area, center: { x: cx, y: cy } }
}

// -------------------------------------------------------------
// Step 3 & 4: C# 整列軸 + 主法線候補の統合評価と3Dワイヤーフレーム・寸法線の生成
// -------------------------------------------------------------

interface AxisEvaluation {
  w: THREE.Vector3
  u: THREE.Vector3
  v: THREE.Vector3
  zMin: number
  zMax: number
  H: number
  shape: ApproxShape
  isPrism: boolean
  poly2D: Point2D[]
  fitVolumeM3: number
  dimsMm: { lengthMm: number; widthMm: number; thicknessMm: number }
  circ: ReturnType<typeof computeCircularity>
  isTapered: boolean
  apexZ: number
  baseZ: number
  score: number
}

/**
 * C# 整列スクリプト (RealignSingle) の四角柱整列アルゴリズムと、
 * 2D凸包多角形フィッティングを統合し、
 * モデルの表面とエッジに100%密着する外形の幾何学ワイヤーフレームと寸法線を生成
 */
export function fitPolyhedron(
  obj: THREE.Object3D,
  sampleVertices: THREE.Vector3[],
  actualVolumeM3: number,
  unitScale: number,
): FittedPolyhedron {
  const faces = extractMeshFaces(obj)
  const dominantNormals = clusterFaceNormals(faces)

  // Step 1: C# 整列スクリプト (RealignSingle) の座標系と充填率解析を実行
  const csFrame = computeCSharpRealignedFrame(
    faces,
    sampleVertices,
    actualVolumeM3,
    unitScale,
  )
  const center = csFrame.center

  // 候補となる押し出し軸のリスト:
  // 1. C# 整列スクリプトで特定された3軸 (axisZ: 長手軸, axisY: 短軸/厚み軸, axisX: 中間/幅軸)
  // 2. 面法線の強いクラスタ上位 (板材の表裏面法線)
  interface CandidateAxisDef {
    w: THREE.Vector3
    prefU?: THREE.Vector3
    prefV?: THREE.Vector3
    isCSharpPrimary?: boolean
  }

  const rawCandidates: CandidateAxisDef[] = [
    { w: csFrame.axisZ, prefU: csFrame.axisX, prefV: csFrame.axisY, isCSharpPrimary: true },
    { w: csFrame.axisY, prefU: csFrame.axisZ, prefV: csFrame.axisX, isCSharpPrimary: true },
    { w: csFrame.axisX, prefU: csFrame.axisY, prefV: csFrame.axisZ, isCSharpPrimary: true },
  ]

  for (const n of dominantNormals.slice(0, 3)) {
    rawCandidates.push({ w: n })
  }

  if (dominantNormals.length >= 2) {
    const cr = new THREE.Vector3().crossVectors(dominantNormals[0], dominantNormals[1])
    if (cr.length() > 0.3) {
      rawCandidates.push({ w: cr.normalize() })
    }
  }

  // 重複・反転ベクトルの除外
  const candidateAxes: CandidateAxisDef[] = []
  for (const cand of rawCandidates) {
    const normalized = cand.w.clone().normalize()
    const duplicate = candidateAxes.some((ex) => Math.abs(ex.w.dot(normalized)) > 0.9999)
    if (!duplicate) {
      candidateAxes.push({ ...cand, w: normalized })
    }
  }

  const evaluations: AxisEvaluation[] = []

  // 全候補軸について 2D 投影・C# 側面法線スナップ・形状フィットを行い、最もモデルに密着する軸を特定
  for (const cand of candidateAxes) {
    const w0 = cand.w

    // w0 に直交する初期2D基底 (u0, v0) を C# 整列軸から構築
    let u0: THREE.Vector3
    if (cand.prefU && Math.abs(cand.prefU.dot(w0)) < 0.1) {
      u0 = cand.prefU.clone().sub(w0.clone().multiplyScalar(cand.prefU.dot(w0))).normalize()
    } else {
      let bestOrthogonal = csFrame.axisZ
      let minDot = Math.abs(csFrame.axisZ.dot(w0))
      const dotX = Math.abs(csFrame.axisX.dot(w0))
      if (dotX < minDot) {
        minDot = dotX
        bestOrthogonal = csFrame.axisX
      }
      const dotY = Math.abs(csFrame.axisY.dot(w0))
      if (dotY < minDot) {
        bestOrthogonal = csFrame.axisY
      }
      u0 = bestOrthogonal.clone().sub(w0.clone().multiplyScalar(bestOrthogonal.dot(w0))).normalize()
    }
    const v0 = new THREE.Vector3().crossVectors(w0, u0).normalize()

    // C# 4象限側面法線スナップを適用し、断面内の2軸 (u, v) と長手軸 w を側面法線に整列
    const snapped = snapXYAxesByQuadrantNormals(faces, u0, v0, w0)
    const u = snapped.u
    const v = snapped.v
    const w = snapped.w

    // 頂点投影 (u, v, z)
    const pts2D: Point2D[] = []
    let zMin = Infinity
    let zMax = -Infinity

    for (const pt of sampleVertices) {
      const dx = pt.x - center.x
      const dy = pt.y - center.y
      const dz = pt.z - center.z
      const uVal = dx * u.x + dy * u.y + dz * u.z
      const vVal = dx * v.x + dy * v.y + dz * v.z
      const zVal = dx * w.x + dy * w.y + dz * w.z

      pts2D.push({ x: uVal, y: vVal })
      if (zVal < zMin) zMin = zVal
      if (zVal > zMax) zMax = zVal
    }

    const H = Math.max(1e-4, zMax - zMin)
    const hull2D = computeConvexHull2D(pts2D)
    const hullArea = polygonArea2D(hull2D)

    // 2D 形状フィッティング (C# 直交矩形 + 平行四辺形 + 三角形 + 円)
    const tri = fitTriangle(hull2D)
    const quad = fitQuad(hull2D)
    const circ = computeCircularity(hull2D)

    // テーパー判定（両端20%スライスの断面積・広がりを比較）
    let topCount = 0
    let bottomCount = 0
    let topMaxR = 0
    let bottomMaxR = 0
    const zSplitBottom = zMin + H * 0.20
    const zSplitTop = zMax - H * 0.20

    for (const pt of sampleVertices) {
      const dx = pt.x - center.x
      const dy = pt.y - center.y
      const dz = pt.z - center.z
      const uVal = dx * u.x + dy * u.y + dz * u.z
      const vVal = dx * v.x + dy * v.y + dz * v.z
      const zVal = dx * w.x + dy * w.y + dz * w.z
      const d = Math.hypot(uVal - circ.center.x, vVal - circ.center.y)

      if (zVal >= zSplitTop) {
        topCount++
        if (d > topMaxR) topMaxR = d
      } else if (zVal <= zSplitBottom) {
        bottomCount++
        if (d > bottomMaxR) bottomMaxR = d
      }
    }

    const isApexAtMax = topCount > 0 && bottomCount > 0 && topMaxR < bottomMaxR * 0.20
    const isApexAtMin = topCount > 0 && bottomCount > 0 && bottomMaxR < topMaxR * 0.20
    const isTapered = isApexAtMax || isApexAtMin
    const apexZ = isApexAtMin ? zMin : zMax
    const baseZ = isApexAtMin ? zMax : zMin

    const triArea = polygonArea2D(tri.tri)
    const quadArea = polygonArea2D(quad.quad)

    // 形状選択の判定基準（C# 充填率 fillRatio と 2D 凸包内接面積比を統合）:
    // 1. 円柱・円錐 (Circularity >= 0.84)
    // 2. 三角柱・三角錐: 3頂点で凸包の 82% 以上を占有 (tri.inscribedRatio >= 0.82)
    //    かつ C# の四角柱充填率が高くない (csFrame.fillRatio < 0.80)
    // 3. 直方体（四角柱）・四角錐: C# 直交四角柱または平行四辺形・一般四角形 (4頂点)
    let shape: ApproxShape
    let isPrism = true
    let chosen2DPoly: Point2D[]
    let chosenArea: number

    if (circ.circularity >= 0.84) {
      if (isTapered) {
        shape = '円錐'
        isPrism = false
      } else {
        shape = '円柱'
      }
      chosenArea = circ.area
      chosen2DPoly = [circ.center]
    } else if (tri.inscribedRatio >= 0.82 && csFrame.fillRatio < 0.80) {
      if (isTapered) {
        shape = '三角錐'
        isPrism = false
      } else {
        shape = '三角柱'
      }
      chosenArea = triArea
      chosen2DPoly = tri.tri
    } else {
      if (isTapered) {
        shape = '四角錐'
        isPrism = false
      } else {
        shape = '直方体'
      }
      chosenArea = quadArea
      chosen2DPoly = quad.quad
    }

    // 体積計算
    const volFactor = unitScale === 1 ? 1e-9 : 1
    const prismVol = chosenArea * H * volFactor
    const fitVolumeM3 = isPrism ? prismVol : prismVol / 3

    // フィット度スコア (体積誤差 + 2D凸包一致度)
    // C# 整列主軸かつ直交矩形の場合は微小ボーナスを与えて安定した直交四角柱を優先
    const iou = hullArea / Math.max(1e-6, chosenArea)
    const relDiff = Math.abs(fitVolumeM3 - actualVolumeM3) / Math.max(1e-9, actualVolumeM3)
    const csharpBonus = cand.isCSharpPrimary && quad.isOrthogonalRect ? -0.02 : 0
    const score = relDiff + (1 - iou) * 1.5 + csharpBonus

    const d1Mm = Math.round(Math.sqrt(chosenArea) * unitScale)
    const d2Mm = Math.round(Math.sqrt(chosenArea) * unitScale)
    const hMm = Math.round(H * unitScale)
    const sortedDims = [d1Mm, d2Mm, hMm].sort((a, b) => b - a)

    evaluations.push({
      w,
      u,
      v,
      zMin,
      zMax,
      H,
      shape,
      isPrism,
      poly2D: chosen2DPoly,
      fitVolumeM3,
      dimsMm: { lengthMm: sortedDims[0], widthMm: sortedDims[1], thicknessMm: sortedDims[2] },
      circ,
      isTapered,
      apexZ,
      baseZ,
      score,
    })
  }

  // スコアが最小（モデルに最も密着・無駄な余白がない）の軸を採用
  evaluations.sort((a, b) => a.score - b.score)
  const best = evaluations[0]

  const to3D = (p2: Point2D, z: number): THREE.Vector3 => {
    return center
      .clone()
      .addScaledVector(best.u, p2.x)
      .addScaledVector(best.v, p2.y)
      .addScaledVector(best.w, z)
  }

  const midPoint = (p1: THREE.Vector3, p2: THREE.Vector3): [number, number, number] => {
    const m = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5)
    return [m.x, m.y, m.z]
  }

  // -------------------------------------------------------------
  // A. 三角柱 (6頂点, 9エッジ)
  // -------------------------------------------------------------
  if (best.shape === '三角柱') {
    const tri2D = best.poly2D as [Point2D, Point2D, Point2D]
    const v0 = to3D(tri2D[0], best.zMin)
    const v1 = to3D(tri2D[1], best.zMin)
    const v2 = to3D(tri2D[2], best.zMin)
    const v3 = to3D(tri2D[0], best.zMax)
    const v4 = to3D(tri2D[1], best.zMax)
    const v5 = to3D(tri2D[2], best.zMax)

    const vertices3D = [v0, v1, v2, v3, v4, v5]
    const edgeIndices: [number, number][] = [
      // 底面 3本
      [0, 1], [1, 2], [2, 0],
      // 上面 3本
      [3, 4], [4, 5], [5, 3],
      // 母線 3本
      [0, 3], [1, 4], [2, 5],
    ]

    const e01Mm = Math.round(v0.distanceTo(v1) * unitScale)
    const e12Mm = Math.round(v1.distanceTo(v2) * unitScale)
    const e20Mm = Math.round(v2.distanceTo(v0) * unitScale)
    const heightMm = Math.round(best.H * unitScale)

    const triEdges = [e01Mm, e12Mm, e20Mm].sort((a, b) => b - a)
    const triAreaMm2 =
      0.5 *
      new THREE.Vector3()
        .crossVectors(
          new THREE.Vector3().subVectors(v1, v0),
          new THREE.Vector3().subVectors(v2, v0),
        )
        .length() *
      unitScale *
      unitScale
    const triBaseMm = Math.max(1, triEdges[0])
    const triPerpMm = Math.max(1, Math.round((2 * triAreaMm2) / triBaseMm))
    const allDims = [heightMm, triBaseMm, triPerpMm].sort((a, b) => b - a)

    const dimsMm = {
      lengthMm: allDims[0],
      widthMm: allDims[1],
      thicknessMm: allDims[2],
    }

    const dimensionLines: PolyDimensionLine[] = [
      {
        a: [v0.x, v0.y, v0.z],
        b: [v1.x, v1.y, v1.z],
        text: `辺A ${e01Mm} mm`,
        labelPos: midPoint(v0, v1),
      },
      {
        a: [v1.x, v1.y, v1.z],
        b: [v2.x, v2.y, v2.z],
        text: `辺B ${e12Mm} mm`,
        labelPos: midPoint(v1, v2),
      },
      {
        a: [v2.x, v2.y, v2.z],
        b: [v0.x, v0.y, v0.z],
        text: `辺C ${e20Mm} mm`,
        labelPos: midPoint(v2, v0),
      },
      {
        a: [v0.x, v0.y, v0.z],
        b: [v3.x, v3.y, v3.z],
        text: `${heightMm <= triEdges[1] ? '厚さ' : '長さ'} ${heightMm} mm`,
        labelPos: midPoint(v0, v3),
      },
    ]

    return {
      shape: '三角柱',
      volumeM3: best.fitVolumeM3,
      dimensionsText: `厚さ ${heightMm} × 3辺: ${triEdges[0]} × ${triEdges[1]} × ${triEdges[2]} mm`,
      diffM3: Math.abs(best.fitVolumeM3 - actualVolumeM3),
      containment: 1.0,
      vertices3D,
      edgeIndices,
      dimensionLines,
      dimsMm,
      csFrame,
    }
  }

  // -------------------------------------------------------------
  // B. 三角錐 (4頂点, 6エッジ)
  // -------------------------------------------------------------
  if (best.shape === '三角錐') {
    const tri2D = best.poly2D as [Point2D, Point2D, Point2D]
    const v0 = to3D(tri2D[0], best.baseZ)
    const v1 = to3D(tri2D[1], best.baseZ)
    const v2 = to3D(tri2D[2], best.baseZ)
    const apex = to3D(best.circ.center, best.apexZ)

    const vertices3D = [v0, v1, v2, apex]
    const edgeIndices: [number, number][] = [
      [0, 1], [1, 2], [2, 0],
      [0, 3], [1, 3], [2, 3],
    ]

    const e01Mm = Math.round(v0.distanceTo(v1) * unitScale)
    const e12Mm = Math.round(v1.distanceTo(v2) * unitScale)
    const e20Mm = Math.round(v2.distanceTo(v0) * unitScale)
    const heightMm = Math.round(best.H * unitScale)
    const triEdges = [e01Mm, e12Mm, e20Mm].sort((a, b) => b - a)
    const pyrAreaMm2 =
      0.5 *
      new THREE.Vector3()
        .crossVectors(
          new THREE.Vector3().subVectors(v1, v0),
          new THREE.Vector3().subVectors(v2, v0),
        )
        .length() *
      unitScale *
      unitScale
    const pyrBaseMm = Math.max(1, triEdges[0])
    const pyrPerpMm = Math.max(1, Math.round((2 * pyrAreaMm2) / pyrBaseMm))

    const allDims = [heightMm, pyrBaseMm, pyrPerpMm].sort((a, b) => b - a)
    const dimsMm = {
      lengthMm: allDims[0],
      widthMm: allDims[1],
      thicknessMm: allDims[2],
    }

    const dimensionLines: PolyDimensionLine[] = [
      {
        a: [v0.x, v0.y, v0.z],
        b: [v1.x, v1.y, v1.z],
        text: `底辺A ${e01Mm} mm`,
        labelPos: midPoint(v0, v1),
      },
      {
        a: [v0.x, v0.y, v0.z],
        b: [apex.x, apex.y, apex.z],
        text: `高さ ${heightMm} mm`,
        labelPos: midPoint(v0, apex),
      },
    ]

    return {
      shape: '三角錐',
      volumeM3: best.fitVolumeM3,
      dimensionsText: `高さ ${heightMm} × 底面3辺: ${triEdges[0]} × ${triEdges[1]} × ${triEdges[2]} mm`,
      diffM3: Math.abs(best.fitVolumeM3 - actualVolumeM3),
      containment: 1.0,
      vertices3D,
      edgeIndices,
      dimensionLines,
      dimsMm,
      csFrame,
    }
  }

  // -------------------------------------------------------------
  // C. 四角錐 (5頂点, 8エッジ)
  // -------------------------------------------------------------
  if (best.shape === '四角錐') {
    const quad2D = best.poly2D as [Point2D, Point2D, Point2D, Point2D]
    const v0 = to3D(quad2D[0], best.baseZ)
    const v1 = to3D(quad2D[1], best.baseZ)
    const v2 = to3D(quad2D[2], best.baseZ)
    const v3 = to3D(quad2D[3], best.baseZ)
    const apex = to3D(best.circ.center, best.apexZ)

    const vertices3D = [v0, v1, v2, v3, apex]
    const edgeIndices: [number, number][] = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [0, 4], [1, 4], [2, 4], [3, 4],
    ]

    const lenSide1Mm = Math.round(v0.distanceTo(v1) * unitScale)
    const lenSide2Mm = Math.round(v1.distanceTo(v2) * unitScale)
    const heightMm = Math.round(best.H * unitScale)

    const allDims = [lenSide1Mm, lenSide2Mm, heightMm].sort((a, b) => b - a)
    const dimsMm = {
      lengthMm: allDims[0],
      widthMm: allDims[1],
      thicknessMm: allDims[2],
    }

    const dimensionLines: PolyDimensionLine[] = [
      {
        a: [v0.x, v0.y, v0.z],
        b: [v1.x, v1.y, v1.z],
        text: `底辺1 ${lenSide1Mm} mm`,
        labelPos: midPoint(v0, v1),
      },
      {
        a: [v1.x, v1.y, v1.z],
        b: [v2.x, v2.y, v2.z],
        text: `底辺2 ${lenSide2Mm} mm`,
        labelPos: midPoint(v1, v2),
      },
      {
        a: [v0.x, v0.y, v0.z],
        b: [apex.x, apex.y, apex.z],
        text: `高さ ${heightMm} mm`,
        labelPos: midPoint(v0, apex),
      },
    ]

    return {
      shape: '四角錐',
      volumeM3: best.fitVolumeM3,
      dimensionsText: `高さ ${heightMm} × 底面: ${lenSide1Mm} × ${lenSide2Mm} mm`,
      diffM3: Math.abs(best.fitVolumeM3 - actualVolumeM3),
      containment: 1.0,
      vertices3D,
      edgeIndices,
      dimensionLines,
      dimsMm,
      csFrame,
    }
  }

  // -------------------------------------------------------------
  // D. 円錐 (底面16点 + apex, 計17頂点)
  // -------------------------------------------------------------
  if (best.shape === '円錐') {
    const N = 16
    const vertices3D: THREE.Vector3[] = []
    const edgeIndices: [number, number][] = []
    const cU = best.circ.center.x
    const cV = best.circ.center.y
    const radius = best.circ.radius

    for (let i = 0; i < N; i++) {
      const angle = (i / N) * Math.PI * 2
      const px = cU + Math.cos(angle) * radius
      const py = cV + Math.sin(angle) * radius
      vertices3D.push(to3D({ x: px, y: py }, best.baseZ))
      edgeIndices.push([i, (i + 1) % N])
    }

    const apexIdx = N
    const apex = to3D({ x: cU, y: cV }, best.apexZ)
    vertices3D.push(apex)

    // 母線 4本
    edgeIndices.push([0, apexIdx], [4, apexIdx], [8, apexIdx], [12, apexIdx])

    const diaMm = Math.round(radius * 2 * unitScale)
    const heightMm = Math.round(best.H * unitScale)

    const allDims = [diaMm, diaMm, heightMm].sort((a, b) => b - a)
    const dimsMm = {
      lengthMm: allDims[0],
      widthMm: allDims[1],
      thicknessMm: allDims[2],
    }

    const dimensionLines: PolyDimensionLine[] = [
      {
        a: [vertices3D[0].x, vertices3D[0].y, vertices3D[0].z],
        b: [vertices3D[8].x, vertices3D[8].y, vertices3D[8].z],
        text: `底面直径 φ${diaMm} mm`,
        labelPos: midPoint(vertices3D[0], vertices3D[8]),
      },
      {
        a: [vertices3D[0].x, vertices3D[0].y, vertices3D[0].z],
        b: [apex.x, apex.y, apex.z],
        text: `高さ ${heightMm} mm`,
        labelPos: midPoint(vertices3D[0], apex),
      },
    ]

    return {
      shape: '円錐',
      volumeM3: best.fitVolumeM3,
      dimensionsText: `高さ ${heightMm} × 直径 φ${diaMm} mm`,
      diffM3: Math.abs(best.fitVolumeM3 - actualVolumeM3),
      containment: 1.0,
      vertices3D,
      edgeIndices,
      dimensionLines,
      dimsMm,
      csFrame,
    }
  }

  // -------------------------------------------------------------
  // E. 円柱 (底面16点 + 上面16点, 計32頂点)
  // -------------------------------------------------------------
  if (best.shape === '円柱') {
    const N = 16
    const vertices3D: THREE.Vector3[] = []
    const edgeIndices: [number, number][] = []
    const cU = best.circ.center.x
    const cV = best.circ.center.y
    const radius = best.circ.radius

    for (let i = 0; i < N; i++) {
      const angle = (i / N) * Math.PI * 2
      const px = cU + Math.cos(angle) * radius
      const py = cV + Math.sin(angle) * radius
      vertices3D.push(to3D({ x: px, y: py }, best.zMin))
    }
    for (let i = 0; i < N; i++) {
      const angle = (i / N) * Math.PI * 2
      const px = cU + Math.cos(angle) * radius
      const py = cV + Math.sin(angle) * radius
      vertices3D.push(to3D({ x: px, y: py }, best.zMax))
    }

    for (let i = 0; i < N; i++) {
      edgeIndices.push([i, (i + 1) % N]) // 底面
      edgeIndices.push([N + i, N + ((i + 1) % N)]) // 上面
    }
    // 母線 4本
    edgeIndices.push([0, N], [4, N + 4], [8, N + 8], [12, N + 12])

    const diaMm = Math.round(radius * 2 * unitScale)
    const heightMm = Math.round(best.H * unitScale)

    const allDims = [diaMm, diaMm, heightMm].sort((a, b) => b - a)
    const dimsMm = {
      lengthMm: allDims[0],
      widthMm: allDims[1],
      thicknessMm: allDims[2],
    }

    const dimensionLines: PolyDimensionLine[] = [
      {
        a: [vertices3D[0].x, vertices3D[0].y, vertices3D[0].z],
        b: [vertices3D[8].x, vertices3D[8].y, vertices3D[8].z],
        text: `直径 φ${diaMm} mm`,
        labelPos: midPoint(vertices3D[0], vertices3D[8]),
      },
      {
        a: [vertices3D[0].x, vertices3D[0].y, vertices3D[0].z],
        b: [vertices3D[N].x, vertices3D[N].y, vertices3D[N].z],
        text: `長さ ${heightMm} mm`,
        labelPos: midPoint(vertices3D[0], vertices3D[N]),
      },
    ]

    return {
      shape: '円柱',
      volumeM3: best.fitVolumeM3,
      dimensionsText: `長さ ${heightMm} × 直径 φ${diaMm} mm`,
      diffM3: Math.abs(best.fitVolumeM3 - actualVolumeM3),
      containment: 1.0,
      vertices3D,
      edgeIndices,
      dimensionLines,
      dimsMm,
      csFrame,
    }
  }

  // -------------------------------------------------------------
  // F. 直方体／四角柱・平行六面体 (8頂点, 12エッジ) - C# 整列四角柱 + 平行四辺形統合
  // -------------------------------------------------------------
  const quad2D = best.poly2D as [Point2D, Point2D, Point2D, Point2D]
  const v0 = to3D(quad2D[0], best.zMin)
  const v1 = to3D(quad2D[1], best.zMin)
  const v2 = to3D(quad2D[2], best.zMin)
  const v3 = to3D(quad2D[3], best.zMin)
  const v4 = to3D(quad2D[0], best.zMax)
  const v5 = to3D(quad2D[1], best.zMax)
  const v6 = to3D(quad2D[2], best.zMax)
  const v7 = to3D(quad2D[3], best.zMax)

  const vertices3D = [v0, v1, v2, v3, v4, v5, v6, v7]
  const edgeIndices: [number, number][] = [
    // 底面 4本
    [0, 1], [1, 2], [2, 3], [3, 0],
    // 上面 4本
    [4, 5], [5, 6], [6, 7], [7, 4],
    // 母線 4本
    [0, 4], [1, 5], [2, 6], [3, 7],
  ]

  // エッジの長さ (mm)
  const lenSide1Mm = Math.round(v0.distanceTo(v1) * unitScale)
  const lenSide2Mm = Math.round(v1.distanceTo(v2) * unitScale)
  const heightMm = Math.round(best.H * unitScale)

  const allDims = [lenSide1Mm, lenSide2Mm, heightMm].sort((a, b) => b - a)
  const dimsMm = {
    lengthMm: allDims[0],
    widthMm: allDims[1],
    thicknessMm: allDims[2],
  }

  const isThinSlab = heightMm <= Math.min(lenSide1Mm, lenSide2Mm)

  const dimensionLines: PolyDimensionLine[] = [
    {
      a: [v0.x, v0.y, v0.z],
      b: [v1.x, v1.y, v1.z],
      text: `辺1 ${lenSide1Mm} mm`,
      labelPos: midPoint(v0, v1),
    },
    {
      a: [v1.x, v1.y, v1.z],
      b: [v2.x, v2.y, v2.z],
      text: `辺2 ${lenSide2Mm} mm`,
      labelPos: midPoint(v1, v2),
    },
    {
      a: [v0.x, v0.y, v0.z],
      b: [v4.x, v4.y, v4.z],
      text: `${isThinSlab ? '厚さ' : '長さ'} ${heightMm} mm`,
      labelPos: midPoint(v0, v4),
    },
  ]

  return {
    shape: '直方体',
    volumeM3: best.fitVolumeM3,
    dimensionsText: `${dimsMm.lengthMm} × ${dimsMm.widthMm} × ${dimsMm.thicknessMm} mm`,
    diffM3: Math.abs(best.fitVolumeM3 - actualVolumeM3),
    containment: 1.0,
    vertices3D,
    edgeIndices,
    dimensionLines,
    dimsMm,
    csFrame,
  }
}

/**
 * FittedPolyhedron の実頂点・エッジから THREE.BufferGeometry (LineSegments 用) を生成
 */
export function createPolyhedronWireframeGeometry(
  poly: FittedPolyhedron,
): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry()
  const positions: number[] = []

  for (const [i, j] of poly.edgeIndices) {
    const v1 = poly.vertices3D[i]
    const v2 = poly.vertices3D[j]
    if (v1 && v2) {
      positions.push(v1.x, v1.y, v1.z, v2.x, v2.y, v2.z)
    }
  }

  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  return geom
}
