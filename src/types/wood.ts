export const SPECIES = ['スギ', 'ヒノキ', 'カラマツ', 'アカマツ', 'ケヤキ', 'ナラ', 'その他'] as const
export type Species = (typeof SPECIES)[number]

/**
 * 樹種ごとの一般的な気乾密度の平均値 [kg/m³]
 * スギ: 380, ヒノキ: 410, カラマツ: 500, アカマツ: 530, ケヤキ: 690, ナラ: 670, その他: 450
 */
export const SPECIES_DEFAULT_DENSITY: Record<Species, number> = {
  スギ: 380,
  ヒノキ: 410,
  カラマツ: 500,
  アカマツ: 530,
  ケヤキ: 690,
  ナラ: 670,
  その他: 450,
}

export const COLOR_FAMILIES = ['淡黄色', '黄褐色', '赤褐色', '濃褐色', '黒褐色', '灰色'] as const
export type ColorFamily = (typeof COLOR_FAMILIES)[number]

export const COLOR_FAMILY_SWATCH: Record<ColorFamily, string> = {
  淡黄色: '#E8D3A6',
  黄褐色: '#C49A63',
  赤褐色: '#A55B38',
  濃褐色: '#6B4529',
  黒褐色: '#35261C',
  灰色: '#9B968D',
}

export type ModelFormat = 'glb' | 'obj' | 'none'

/** テクスチャ/マテリアルから色が取れなかった場合のデフォルト木目色 */
export const DEFAULT_WOOD_COLOR = '#B88A5A'

/** 6つの幾何学的ボリューム候補 */
export const APPROX_SHAPES = ['直方体', '円柱', '三角柱', '四角錐', '円錐', '三角錐'] as const
export type ApproxShape = (typeof APPROX_SHAPES)[number]

/** 既存DBデータ等の「四角柱」を「直方体」に正規化 */
export function normalizeApproxShape(shape?: string): ApproxShape {
  if (shape === '四角柱') return '直方体'
  if (shape && (APPROX_SHAPES as readonly string[]).includes(shape)) {
    return shape as ApproxShape
  }
  return '直方体'
}

export interface ApproxShapeInfo {
  shape: ApproxShape
  /** 概形の体積 [m³] (概形体積 >= 実体積) */
  volumeM3: number
  /** 概形に基づく代表寸法表記 (例: "1800 × 120 × 120 mm" または "長さ 1800 × 直径 120 mm") */
  dimensionsText: string
  /** フィッティング誤差 (V_approx - V_actual) [m³] */
  diffM3: number
}

/** DBおよびJSON保存可能な多面体ワイヤーフレーム・寸法線キャッシュ */
export interface SerializedDimensionLine {
  a: [number, number, number]
  b: [number, number, number]
  text: string
  labelPos: [number, number, number]
}

export interface SerializedPolyhedron {
  shape: ApproxShape
  volumeM3: number
  dimensionsText: string
  diffM3: number
  vertices3D: [number, number, number][]
  edgeIndices: [number, number][]
  dimensionLines: SerializedDimensionLine[]
  dimsMm: {
    lengthMm: number
    widthMm: number
    thicknessMm: number
  }
  /** 整列主軸 (シミュレーター実寸整列用: [axisX, axisY, axisZ, center]) */
  frame?: {
    center: [number, number, number]
    axisX: [number, number, number]
    axisY: [number, number, number]
    axisZ: [number, number, number]
  }
}

/** 公開カタログ用の静的写真参照 */
export interface RemotePhotoRef {
  id: string
  url: string
  caption: string
  name: string
}

export interface WoodRecord {
  /** 部材名（ファイル名から拡張子を除いた文字列、または手入力ID） */
  id: string
  species: Species
  /** 密度 [kg/m³] */
  densityKgM3: number
  /** 長さ L / 幅 W / 厚み H [mm] (Bounding Box / OBB) */
  lengthMm: number
  widthMm: number
  thicknessMm: number
  /** 3Dメッシュデータから直接算出した正確な実体積 [m³] (写真のみ登録時は直方体近似体積) */
  actualVolumeM3: number
  /** 最適概形の幾何学ボリューム種類 */
  approxShape: ApproxShape
  /** 最適概形の体積 [m³] */
  approxVolumeM3: number
  /** 最適概形に基づく代表寸法表記 */
  approxDimensionsText: string
  /** 重さ [kg] (実体積 × 密度 または 手動入力値) */
  weightKg: number | null
  /** ヤング係数 [GPa] */
  youngGPa: number | null
  /** 産地 (例: "奈良県吉野", "秋田県", "県内解体古材") */
  origin: string
  /** 入手年 [西暦年] (例: 2025) */
  acquiredYear: number | null
  /** 構造健全率 [%] (0〜100: 割れ・腐朽・欠損等を踏まえた健全度) */
  structuralSoundness: number | null
  /** 含水率 [%] (例: 15.0) */
  moistureContent: number | null
  /** 状態・備考メモ (反り・仕口加工跡・前用途など) */
  conditionNote: string
  /** 保管場所 */
  storage: string
  /** マップピン座標・位置メモ */
  storageMap: string
  /** 入手先・問い合わせ先 */
  supplier: string
  colorHex: string
  colorFamily: ColorFamily
  format: ModelFormat
  /** 3Dモデルデータが存在するか（写真のみ登録時は false） */
  hasModel: boolean
  /** 登録された実物写真の枚数 */
  photoCount: number
  /** 公開カタログからの読み込み時のモデルURL (相対パス) */
  remoteModelUrl?: string
  /** 公開カタログからの読み込み時の写真URL一覧 */
  remotePhotos?: RemotePhotoRef[]
  /** 事前計算済みの多面体フィッティング結果（モーダル高速表示用） */
  cachedPoly?: SerializedPolyhedron
  /** モデル座標値 × unitScale = mm */
  unitScale: number
  /** カード表示用サムネイル (data URL または 相対URL) */
  thumbnail: string
  /** 編集用パスワード */
  password?: string
  /** 元ファイル名 */
  originalFileName?: string
  createdAt: number
  updatedAt: number
}

/** 短手方向の断面積 [mm²] (W × H) */
export function crossSectionAreaMm2(w: Pick<WoodRecord, 'widthMm' | 'thicknessMm'>): number {
  return w.widthMm * w.thicknessMm
}

/** 短手方向の断面積 [cm²] 表記用 */
export function crossSectionAreaCm2(w: Pick<WoodRecord, 'widthMm' | 'thicknessMm'>): number {
  return Math.round((w.widthMm * w.thicknessMm) / 10) / 10
}

export const ORIGIN_PRESETS = [
  '奈良県吉野',
  '長野県木曽',
  '秋田県',
  '静岡県天竜',
  '高知県魚梁瀬',
  '岐阜県東濃',
  '宮崎県飫肥',
  '東京都多摩',
  '北海道',
  '岩手県',
  '国内解体古材',
]

export const STORAGE_PRESETS = [
  '第1倉庫 A棚',
  '第1倉庫 B棚',
  '第2倉庫 C棚',
  '加工場 仮置き場',
  '屋外ストックヤード',
]

export const SUPPLIER_PRESETS = [
  '山田製材所 info@yamada-seizai.example',
  '森の木材店 03-1234-5678',
  '公共施設解体材窓口 https://example.jp/wood-contact',
]
