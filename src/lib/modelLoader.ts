import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'

export function formatFromFileName(name: string): 'glb' | 'obj' | null {
  const ext = name.split('.').pop()?.toLowerCase()
  return ext === 'glb' ? 'glb' : ext === 'obj' ? 'obj' : null
}

export function idFromFileName(name: string): string {
  return name.replace(/\.[^.]+$/, '')
}

/** Blob → Three.js オブジェクト（未加工） */
export async function loadModel(blob: Blob, format: 'glb' | 'obj'): Promise<THREE.Object3D> {
  if (format === 'glb') {
    const buf = await blob.arrayBuffer()
    const gltf = await new GLTFLoader().parseAsync(buf, '')
    return gltf.scene
  }
  const text = await blob.text()
  return new OBJLoader().parse(text)
}

/**
 * 表示用の補正:
 * - 法線が無いジオメトリは頂点法線を自動計算（OBJ等で陰影が潰れるバグを解消）
 * - 色/テクスチャを持たないマテリアルは登録色の標準マテリアルに差し替え
 * - スキャンデータの面の向き不整合に備えて両面描画
 */
export function prepareForDisplay(obj: THREE.Object3D, fallbackHex: string): THREE.Object3D {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh
    if (!mesh.isMesh || !mesh.geometry) return

    if (!mesh.geometry.attributes.normal) {
      mesh.geometry.computeVertexNormals()
    }

    const hasVertexColor = !!mesh.geometry.attributes.color

    const fix = (m: THREE.Material): THREE.Material => {
      const mat = m as THREE.Material & {
        color?: THREE.Color
        map?: THREE.Texture | null
        vertexColors?: boolean
      }

      // 頂点カラーを持つ場合: マテリアル色が黒だと乗算で真っ黒になるため白にする
      if (hasVertexColor) {
        if (mat.color && mat.color.r < 0.05 && mat.color.g < 0.05 && mat.color.b < 0.05) {
          mat.color.setRGB(1, 1, 1)
        }
        mat.vertexColors = true
      }

      const isPlain =
        !mat.map &&
        !hasVertexColor &&
        (!mat.color || (mat.color.r > 0.98 && mat.color.g > 0.98 && mat.color.b > 0.98))

      if (isPlain) {
        return new THREE.MeshStandardMaterial({
          color: fallbackHex,
          roughness: 0.85,
          metalness: 0,
          side: THREE.DoubleSide,
        })
      }
      m.side = THREE.DoubleSide
      return m
    }
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(fix) : fix(mesh.material)
  })
  return obj
}

/**
 * Three.js Object3D に紐づく BufferGeometry / Material / Texture を解放し、WebGL VRAMリークを防止
 */
export function disposeObject3D(obj: THREE.Object3D | null | undefined): void {
  if (!obj) return
  const texKeys = [
    'map',
    'normalMap',
    'roughnessMap',
    'metalnessMap',
    'aoMap',
    'emissiveMap',
    'bumpMap',
    'alphaMap',
  ] as const

  obj.traverse((child) => {
    const mesh = child as THREE.Mesh
    if (!mesh.isMesh) return
    mesh.geometry?.dispose()
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []
    for (const mat of mats) {
      const rec = mat as unknown as Record<string, unknown>
      for (const k of texKeys) {
        const tex = rec[k]
        if (tex && typeof (tex as THREE.Texture).dispose === 'function') {
          ;(tex as THREE.Texture).dispose()
        }
      }
      mat.dispose()
    }
  })
}
