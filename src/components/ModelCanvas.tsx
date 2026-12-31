import { Suspense, useEffect, useMemo } from 'react'
import { Canvas } from '@react-three/fiber'
import { Line, OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import type { SerializedPolyhedron } from '../types/wood'
import {
  computeOBB,
  createApproxWireframeGeometry,
  extractSampleVertices,
  fitDetailedApproxShape,
  type DetailedApproxShape,
  type OBBData,
} from '../lib/obb'
import {
  createPolyhedronWireframeGeometry,
  deserializePolyhedron,
  fitPolyhedron,
  type FittedPolyhedron,
} from '../lib/polyFit'
import { computeMeshVolume } from '../lib/analyze'

interface Props {
  object: THREE.Object3D
  unitScale: number
  cachedPoly?: SerializedPolyhedron
  showDimensions: boolean
  resetKey?: number
  autoRotate?: boolean
  wireframe?: boolean
  bgColor?: string
}

/** 寸法ラベル（Canvasテクスチャのスプライト。DOMを使わないのでReactのunmountと干渉しない） */
function LabelSprite({
  text,
  position,
  modelScale,
}: {
  text: string
  position: [number, number, number]
  modelScale: number
}) {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 360
    canvas.height = 90
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'rgba(180,83,9,0.95)'
    ctx.beginPath()
    ctx.roundRect(4, 4, 352, 82, 20)
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.font = 'bold 42px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, 180, 48)
    const t = new THREE.CanvasTexture(canvas)
    t.colorSpace = THREE.SRGBColorSpace
    return t
  }, [text])

  useEffect(() => () => texture.dispose(), [texture])

  const spScale: [number, number, number] = [0.85 / modelScale, 0.21 / modelScale, 1]

  return (
    <sprite position={position} scale={spScale} renderOrder={12}>
      <spriteMaterial map={texture} depthTest={false} transparent toneMapped={false} />
    </sprite>
  )
}

/**
 * モデル固有の主軸座標系 (OBB) に沿った寸法線と、
 * 判定された最適概形（直方体、三角柱、円柱、四角錐、円錐、三角錐）の3Dワイヤーフレームを描画
 */
function OBBDimensionAndWireframe({
  obb,
  shapeInfo,
  modelScale,
}: {
  obb: OBBData
  shapeInfo: DetailedApproxShape
  unitScale: number
  modelScale: number
}) {
  const [hx, hy, hz] = obb.halfSizes
  const m = Math.min(0.12 / modelScale, Math.max(hx, hy, hz) * 0.05)

  const wireGeometry = useMemo(() => {
    return createApproxWireframeGeometry(obb, shapeInfo)
  }, [obb, shapeInfo])

  useEffect(() => () => wireGeometry.dispose(), [wireGeometry])

  const lines = useMemo(() => {
    type V3 = [number, number, number]
    const out: { a: V3; b: V3; text: string; label: V3 }[] = []

    const axisLabels: string[] = ['', '', '']
    const axisMm: number[] = [0, 0, 0]

    axisLabels[obb.axisMapping[0]] = 'L'
    axisMm[obb.axisMapping[0]] = obb.dimsMm.lengthMm

    axisLabels[obb.axisMapping[1]] = 'W'
    axisMm[obb.axisMapping[1]] = obb.dimsMm.widthMm

    axisLabels[obb.axisMapping[2]] = 'H'
    axisMm[obb.axisMapping[2]] = obb.dimsMm.thicknessMm

    out.push({
      a: [-hx, -hy - m, hz + m],
      b: [hx, -hy - m, hz + m],
      text: `${axisLabels[0]} ${axisMm[0]} mm`,
      label: [0, -m * 1.5, m * 1.2],
    })

    out.push({
      a: [-hx - m, -hy, hz + m],
      b: [-hx - m, hy, hz + m],
      text: `${axisLabels[1]} ${axisMm[1]} mm`,
      label: [-m * 3.2, 0, m * 1.0],
    })

    out.push({
      a: [-hx - m, -hy - m, -hz],
      b: [-hx - m, -hy - m, hz],
      text: `${axisLabels[2]} ${axisMm[2]} mm`,
      label: [-m * 2.5, -m * 1.5, 0],
    })

    return out
  }, [hx, hy, hz, m, obb.axisMapping, obb.dimsMm])

  return (
    <group position={obb.center} quaternion={obb.quaternion} name="obb-wireframe-dimensions">
      <lineSegments geometry={wireGeometry}>
        <lineBasicMaterial color="#d97706" transparent opacity={0.7} />
      </lineSegments>

      {lines.map((l, i) => (
        <group key={i}>
          <Line
            points={[l.a, l.b]}
            color="#b45309"
            lineWidth={2.8}
            depthTest={false}
            renderOrder={10}
          />
          <LabelSprite
            text={l.text}
            position={[
              (l.a[0] + l.b[0]) / 2 + l.label[0],
              (l.a[1] + l.b[1]) / 2 + l.label[1],
              (l.a[2] + l.b[2]) / 2 + l.label[2],
            ]}
            modelScale={modelScale}
          />
        </group>
      ))}
    </group>
  )
}

/**
 * 3D多面体（不等辺三角柱、平行六面体、円柱、錐体など）の実頂点座標を結ぶワイヤーフレームと、
 * モデルの実エッジに沿った寸法線を描画するコンポーネント
 */
function PolyhedronWireframeAndDimensions({
  poly,
  modelScale,
}: {
  poly: FittedPolyhedron
  modelScale: number
}) {
  const wireGeometry = useMemo(() => {
    return createPolyhedronWireframeGeometry(poly)
  }, [poly])

  useEffect(() => () => wireGeometry.dispose(), [wireGeometry])

  const offsetDistance = 0.04 / modelScale

  return (
    <group name="polyhedron-wireframe-dimensions">
      <lineSegments geometry={wireGeometry}>
        <lineBasicMaterial color="#d97706" transparent opacity={0.85} depthTest={false} />
      </lineSegments>

      {poly.dimensionLines.map((l, i) => (
        <group key={i}>
          <Line
            points={[l.a, l.b]}
            color="#b45309"
            lineWidth={3.0}
            depthTest={false}
            renderOrder={10}
          />
          <LabelSprite
            text={l.text}
            position={[l.labelPos[0], l.labelPos[1] + offsetDistance, l.labelPos[2]]}
            modelScale={modelScale}
          />
        </group>
      ))}
    </group>
  )
}

function ModelScene({
  object,
  unitScale,
  cachedPoly,
  showDimensions,
  wireframe = false,
}: Omit<Props, 'resetKey' | 'autoRotate' | 'bgColor'>) {
  useEffect(() => {
    object.traverse((child) => {
      const mesh = child as THREE.Mesh
      if (!mesh.isMesh) return
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      mats.forEach((m) => {
        if ('wireframe' in m) {
          ;(m as THREE.MeshStandardMaterial).wireframe = wireframe
        }
      })
    })
  }, [object, wireframe])

  const { obb, detailedShape, polyData, scale, offset, floorY } = useMemo(() => {
    object.updateWorldMatrix(true, true)
    const b = new THREE.Box3().setFromObject(object, true)

    // 事前計算キャッシュがあれば重い三角形全走査をスキップして瞬時に描画
    if (cachedPoly && cachedPoly.vertices3D.length > 0) {
      const restored = deserializePolyhedron(cachedPoly)
      const size = b.getSize(new THREE.Vector3())
      const maxRaw = Math.max(
        size.x,
        size.y,
        size.z,
        restored.dimsMm.lengthMm / Math.max(unitScale, 1e-6),
        1e-9,
      )
      const sc = 4 / maxRaw
      const c = b.getCenter(new THREE.Vector3())
      const floor = (b.min.y - c.y) * sc - 0.12
      return {
        obb: null,
        detailedShape: null,
        polyData: restored,
        scale: sc,
        offset: c.clone().multiplyScalar(-sc),
        floorY: floor,
      }
    }

    const vertices = extractSampleVertices(object, 2000)
    const computedObb = computeOBB(vertices, unitScale)
    const actualVol = computeMeshVolume(object, unitScale)
    const shape = fitDetailedApproxShape(computedObb, vertices, actualVol)

    let poly: FittedPolyhedron | undefined
    try {
      poly = fitPolyhedron(object, vertices, actualVol, unitScale)
    } catch (err) {
      console.warn('fitPolyhedron error in ModelCanvas:', err)
    }

    const maxDim = Math.max(...computedObb.rawSize, 1e-9)
    const sc = 4 / maxDim
    const c = computedObb.center
    const floor = (b.min.y - c.y) * sc - 0.12

    return {
      obb: computedObb,
      detailedShape: shape,
      polyData: poly,
      scale: sc,
      offset: c.clone().multiplyScalar(-sc),
      floorY: floor,
    }
  }, [object, unitScale, cachedPoly])

  return (
    <>
      <ambientLight intensity={1.1} />
      <hemisphereLight args={['#ffffff', '#b9a98f', 0.9]} />
      <directionalLight position={[5, 8, 6]} intensity={2.4} castShadow />
      <directionalLight position={[-6, 3, -4]} intensity={0.9} />
      <group scale={scale} position={offset}>
        <primitive object={object} />
        {showDimensions &&
          (polyData ? (
            <PolyhedronWireframeAndDimensions poly={polyData} modelScale={scale} />
          ) : obb && detailedShape ? (
            <OBBDimensionAndWireframe
              obb={obb}
              shapeInfo={detailedShape}
              unitScale={unitScale}
              modelScale={scale}
            />
          ) : null)}
      </group>
      <gridHelper args={[14, 28, '#a8a29e', '#d6d3d1']} position={[0, floorY, 0]} />
    </>
  )
}

export function ModelCanvas({
  object,
  unitScale,
  cachedPoly,
  showDimensions,
  resetKey = 0,
  autoRotate = false,
  wireframe = false,
  bgColor = '#ece6da',
}: Props) {
  return (
    <Canvas
      key={resetKey}
      camera={{ position: [4.2, 3.2, 5.2], fov: 38, near: 0.05, far: 200 }}
      dpr={[1, 2]}
      gl={{ antialias: true }}
    >
      <color attach="background" args={[bgColor]} />
      <Suspense fallback={null}>
        <ModelScene
          object={object}
          unitScale={unitScale}
          cachedPoly={cachedPoly}
          showDimensions={showDimensions}
          wireframe={wireframe}
        />
      </Suspense>
      <OrbitControls
        makeDefault
        enableDamping
        autoRotate={autoRotate}
        autoRotateSpeed={1.8}
        minDistance={1.5}
        maxDistance={24}
      />
    </Canvas>
  )
}
