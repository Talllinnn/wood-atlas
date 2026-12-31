import { Suspense, useEffect, useMemo, useState } from 'react'
import { Canvas } from '@react-three/fiber'
import { Html, OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import type { WoodRecord } from '../types/wood'
import { resolveModelEntry } from '../db/db'
import { disposeObject3D, loadModel, prepareForDisplay } from '../lib/modelLoader'

interface PlacedWoodProps {
  wood: WoodRecord
  position: [number, number, number]
  onSelect: () => void
}

function PlacedWood({ wood, position, onSelect }: PlacedWoodProps) {
  const [model, setModel] = useState<THREE.Object3D | null>(null)

  useEffect(() => {
    let cancelled = false
    let loaded: THREE.Object3D | null = null

    if (!wood.hasModel || wood.format === 'none') {
      // 写真のみ登録された木材でも設計シミュレーター上で実寸の角材プロキシとして確認可能にする
      const geom = new THREE.BoxGeometry(
        wood.lengthMm / 1000,
        wood.thicknessMm / 1000,
        wood.widthMm / 1000,
      )
      const mat = new THREE.MeshStandardMaterial({
        color: wood.colorHex,
        roughness: 0.85,
        metalness: 0,
      })
      const proxy = new THREE.Mesh(geom, mat)
      loaded = proxy
      setModel(proxy)
      return () => {
        disposeObject3D(loaded)
      }
    }

    ;(async () => {
      try {
        const entry = await resolveModelEntry(wood)
        if (!entry) return
        const obj = await loadModel(entry.blob, entry.format)
        if (cancelled) {
          disposeObject3D(obj)
          return
        }
        loaded = prepareForDisplay(obj, wood.colorHex)
        setModel(loaded)
      } catch (e) {
        console.error(e)
      }
    })()

    return () => {
      cancelled = true
      if (loaded) disposeObject3D(loaded)
    }
  }, [wood])

  const { scale, quaternion, offset } = useMemo(() => {
    if (!model) {
      return {
        scale: 1,
        quaternion: new THREE.Quaternion(),
        offset: new THREE.Vector3(),
      }
    }
    model.updateWorldMatrix(true, true)

    // 写真のみ登録のプロキシメッシュは既にm単位かつ水平整列済み
    if (!wood.hasModel || wood.format === 'none') {
      return {
        scale: 1,
        quaternion: new THREE.Quaternion(),
        offset: new THREE.Vector3(0, wood.thicknessMm / 2000, 0),
      }
    }

    // unitScale に基づき正確な 1:1 メートル実寸に変換（傾いたスキャン材でも拡大歪みが起きない）
    const sc = (wood.unitScale || 1) / 1000

    // cachedPoly.frame があれば長手方向=World X, 厚み=World Y(鉛直), 幅=World Z に水平整列
    const frame = wood.cachedPoly?.frame
    if (frame) {
      const axY = new THREE.Vector3(...frame.axisY).normalize() // Thickness
      const axZ = new THREE.Vector3(...frame.axisZ).normalize() // Length
      // [axZ, axY, -axX] または右手系基底 -> World [X(長手), Y(厚み), Z(幅)]
      const rightZ = new THREE.Vector3().crossVectors(axZ, axY).normalize()
      const basis = new THREE.Matrix4().makeBasis(axZ, axY, rightZ)
      const q = new THREE.Quaternion().setFromRotationMatrix(basis).invert()

      const c = new THREE.Vector3(...frame.center).applyQuaternion(q).multiplyScalar(sc)
      return {
        scale: sc,
        quaternion: q,
        offset: new THREE.Vector3(-c.x, -c.y + wood.thicknessMm / 2000, -c.z),
      }
    }

    const box = new THREE.Box3().setFromObject(model, true)
    const c = box.getCenter(new THREE.Vector3())
    const minY = box.min.y
    return {
      scale: sc,
      quaternion: new THREE.Quaternion(),
      offset: new THREE.Vector3(-c.x * sc, -minY * sc, -c.z * sc),
    }
  }, [model, wood])

  if (!model) return null

  return (
    <group
      position={position}
      onClick={(e) => {
        e.stopPropagation()
        onSelect()
      }}
    >
      <group position={offset} quaternion={quaternion} scale={scale}>
        <primitive object={model} />
      </group>
      <Html position={[0, wood.thicknessMm / 1000 + 0.15, 0]} center distanceFactor={12}>
        <div className="cursor-pointer rounded-full bg-stone-900/80 px-2 py-0.5 text-[11px] font-bold text-white shadow backdrop-blur-sm transition hover:bg-amber-600">
          {wood.id}
        </div>
      </Html>
    </group>
  )
}

interface SimulatorCanvasProps {
  woods: WoodRecord[]
  onSelectWood: (wood: WoodRecord) => void
}

export function SimulatorCanvas({ woods, onSelectWood }: SimulatorCanvasProps) {
  // 木材をZ軸方向に幅＋マージンで整然と並べるレイアウト
  const layout = useMemo(() => {
    return woods.reduce<{
      items: { wood: WoodRecord; position: [number, number, number] }[]
      nextZ: number
    }>(
      (acc, w, idx) => {
        const widthM = Math.max(w.widthMm / 1000, 0.2)
        const z = idx > 0 ? acc.nextZ + widthM / 2 : acc.nextZ
        return {
          items: [...acc.items, { wood: w, position: [0, 0, z] }],
          nextZ: z + widthM / 2 + 0.35,
        }
      },
      { items: [], nextZ: 0 },
    ).items
  }, [woods])

  const centerZ = layout.length > 0 ? layout[layout.length - 1].position[2] / 2 : 0

  return (
    <Canvas
      camera={{ position: [3.5, 3.2, centerZ + 4], fov: 42, near: 0.1, far: 100 }}
      dpr={[1, 2]}
      gl={{ antialias: true }}
    >
      <color attach="background" args={['#ece6da']} />
      <ambientLight intensity={1.1} />
      <hemisphereLight args={['#ffffff', '#b9a98f', 0.9]} />
      <directionalLight position={[6, 10, 8]} intensity={2.2} castShadow />
      <directionalLight position={[-6, 4, -4]} intensity={0.8} />

      <Suspense fallback={null}>
        <group position={[0, 0, -centerZ]}>
          {layout.map(({ wood, position }) => (
            <PlacedWood
              key={wood.id}
              wood={wood}
              position={position}
              onSelect={() => onSelectWood(wood)}
            />
          ))}
        </group>
      </Suspense>

      <gridHelper args={[24, 48, '#a8a29e', '#d6d3d1']} position={[0, 0, 0]} />
      <OrbitControls
        makeDefault
        enableDamping
        minDistance={1}
        maxDistance={40}
        target={[0, 0, 0]}
      />
    </Canvas>
  )
}
