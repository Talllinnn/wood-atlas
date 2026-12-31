import type { ApproxShape, ModelFormat, SerializedPolyhedron, Species } from './wood'

export interface DraftPhoto {
  id: string
  blob: Blob
  previewUrl: string
  caption: string
  name: string
}

/** アップロード中の1木材分の入力状態（3Dモデル解析または写真のみ新規登録） */
export interface Draft {
  key: string
  fileName: string
  format: ModelFormat
  /** 3DモデルのBlob（写真のみ登録時は null） */
  blob: Blob | null
  hasModel: boolean
  status: 'ready' | 'saved'
  /** 部材名 */
  id: string
  species: Species | ''
  /** 密度 [kg/m³] */
  densityKgM3: string
  rawSize: [number, number, number]
  unitScale: number
  lengthMm: string
  widthMm: string
  thicknessMm: string
  /** 3Dメッシュから直接計算された実体積 [m³] */
  actualVolumeM3: number
  /** 最適概形 */
  approxShape: ApproxShape
  approxVolumeM3: number
  approxDimensionsText: string
  cachedPoly?: SerializedPolyhedron
  colorHex: string
  colorFound: boolean
  weight: string
  young: string
  /** 産地 */
  origin: string
  /** 入手年 [西暦] */
  acquiredYear: string
  /** 構造健全率 [%] (0-100) */
  structuralSoundness: string
  /** 含水率 [%] */
  moistureContent: string
  /** 状態・備考メモ */
  conditionNote: string
  storage: string
  storageMap: string
  supplier: string
  thumbnail: string
  /** 添付写真リスト */
  photos: DraftPhoto[]
  /** 編集用パスワード */
  password: string
}
