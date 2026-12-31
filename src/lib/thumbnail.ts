import * as THREE from 'three'

let renderer: THREE.WebGLRenderer | null = null

/**
 * 共有のオフスクリーンレンダラーでサムネイル(JPEG data URL)を生成。
 * カードごとに WebGL コンテキストを作らないための工夫。
 */
export function renderThumbnail(obj: THREE.Object3D, width = 360, height = 270): string {
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    renderer.setPixelRatio(1)
  }
  renderer.setSize(width, height, false)

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#EFE9DF')
  scene.add(new THREE.AmbientLight('#ffffff', 1.1))
  scene.add(new THREE.HemisphereLight('#ffffff', '#b9a98f', 0.9))
  const key = new THREE.DirectionalLight('#ffffff', 2.4)
  key.position.set(3, 5, 4)
  scene.add(key)
  const fill = new THREE.DirectionalLight('#ffffff', 0.8)
  fill.position.set(-4, 2, -3)
  scene.add(fill)

  const holder = new THREE.Group()
  holder.add(obj)
  scene.add(holder)
  holder.updateMatrixWorld(true)

  const box = new THREE.Box3().setFromObject(holder, true)
  const center = box.getCenter(new THREE.Vector3())
  const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 1e-6)

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, radius * 0.01, radius * 10)
  const dir = new THREE.Vector3(0.55, 0.5, 1).normalize()
  camera.position.copy(center).addScaledVector(dir, radius * 3)
  camera.lookAt(center)
  camera.updateMatrixWorld(true)

  // 8隅をカメラ空間に投影してフレームにフィット
  const inv = camera.matrixWorldInverse
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Vector3(
      i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y,
      i & 4 ? box.max.z : box.min.z,
    ).applyMatrix4(inv)
    minX = Math.min(minX, p.x)
    maxX = Math.max(maxX, p.x)
    minY = Math.min(minY, p.y)
    maxY = Math.max(maxY, p.y)
  }
  const aspect = width / height
  let w = (maxX - minX) * 1.15
  let h = (maxY - minY) * 1.15
  if (w / h < aspect) w = h * aspect
  else h = w / aspect
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  camera.left = cx - w / 2
  camera.right = cx + w / 2
  camera.top = cy + h / 2
  camera.bottom = cy - h / 2
  camera.updateProjectionMatrix()

  renderer.render(scene, camera)
  const url = renderer.domElement.toDataURL('image/jpeg', 0.86)
  holder.remove(obj)
  return url
}
