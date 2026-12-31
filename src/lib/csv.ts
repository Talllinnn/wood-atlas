import { SPECIES, type Species, type WoodRecord } from '../types/wood'

/** 引用符・改行・BOM 対応の簡易 CSV パーサ */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else quoted = false
      } else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      cell = ''
      if (row.some((c) => c.trim() !== '')) rows.push(row)
      row = []
    } else cell += ch
  }
  row.push(cell)
  if (row.some((c) => c.trim() !== '')) rows.push(row)
  return rows
}

/** UTF-8 を試し、失敗したら Shift_JIS（Excel 日本語CSV）として復号 */
export async function readCsvFile(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    return new TextDecoder('shift_jis').decode(buf)
  }
}

type Field =
  | 'id'
  | 'species'
  | 'density'
  | 'weight'
  | 'young'
  | 'origin'
  | 'acquiredYear'
  | 'structuralSoundness'
  | 'moistureContent'
  | 'conditionNote'
  | 'storage'
  | 'storageMap'
  | 'supplier'
  | 'password'

const HEADER_ALIASES: Record<string, Field> = {
  id: 'id',
  部材名: 'id',
  部材: 'id',
  名称: 'id',
  通し番号: 'id',
  番号: 'id',
  樹種: 'species',
  密度: 'density',
  比重: 'density',
  density: 'density',
  重さ: 'weight',
  重量: 'weight',
  weight: 'weight',
  ヤング係数: 'young',
  ヤング率: 'young',
  e: 'young',
  産地: 'origin',
  原産地: 'origin',
  産出地: 'origin',
  origin: 'origin',
  入手年: 'acquiredYear',
  取得年: 'acquiredYear',
  伐採年: 'acquiredYear',
  入手時期: 'acquiredYear',
  year: 'acquiredYear',
  acquiredyear: 'acquiredYear',
  構造健全率: 'structuralSoundness',
  健全率: 'structuralSoundness',
  健全度: 'structuralSoundness',
  構造健全度: 'structuralSoundness',
  soundness: 'structuralSoundness',
  structuralsoundness: 'structuralSoundness',
  含水率: 'moistureContent',
  水分率: 'moistureContent',
  mc: 'moistureContent',
  moisture: 'moistureContent',
  moisturecontent: 'moistureContent',
  状態メモ: 'conditionNote',
  状態: 'conditionNote',
  備考: 'conditionNote',
  メモ: 'conditionNote',
  note: 'conditionNote',
  conditionnote: 'conditionNote',
  保管場所: 'storage',
  保管: 'storage',
  位置メモ: 'storageMap',
  位置情報: 'storageMap',
  座標: 'storageMap',
  storagemap: 'storageMap',
  問い合わせ先: 'supplier',
  問合せ先: 'supplier',
  入手先: 'supplier',
  連絡先: 'supplier',
  パスワード: 'password',
  編集パスワード: 'password',
  password: 'password',
}

function normalizeHeader(h: string): string {
  return h
    .replace(/[\s\u3000]/g, '')
    .replace(/[[(（［].*?[\])）］]/g, '')
    .toLowerCase()
}

const SPECIES_ALIASES: Record<string, Species> = {
  杉: 'スギ',
  すぎ: 'スギ',
  檜: 'ヒノキ',
  桧: 'ヒノキ',
  ひのき: 'ヒノキ',
  落葉松: 'カラマツ',
  からまつ: 'カラマツ',
  唐松: 'カラマツ',
  赤松: 'アカマツ',
  あかまつ: 'アカマツ',
  松: 'アカマツ',
  欅: 'ケヤキ',
  けやき: 'ケヤキ',
  楢: 'ナラ',
  なら: 'ナラ',
}

export function normalizeSpecies(raw: string): Species {
  const s = raw.trim()
  if ((SPECIES as readonly string[]).includes(s)) return s as Species
  return SPECIES_ALIASES[s] ?? 'その他'
}

export interface CsvPatch {
  id: string
  patch: Partial<WoodRecord>
}

export interface CsvParseResult {
  patches: CsvPatch[]
  warnings: string[]
}

export function csvToPatches(rows: string[][]): CsvParseResult {
  const warnings: string[] = []
  if (rows.length < 2) return { patches: [], warnings: ['データ行がありません'] }
  const colIndex = new Map<Field, number>()
  rows[0].forEach((h, i) => {
    const f = HEADER_ALIASES[normalizeHeader(h)]
    if (f && !colIndex.has(f)) colIndex.set(f, i)
  })
  if (!colIndex.has('id')) return { patches: [], warnings: ['「部材名（またはID）」列が見つかりません'] }

  const patches: CsvPatch[] = []
  rows.slice(1).forEach((r, n) => {
    const line = n + 2
    const get = (f: Field) => (colIndex.has(f) ? (r[colIndex.get(f)!] ?? '').trim() : '')
    const id = get('id')
    if (!id) {
      warnings.push(`${line}行目: 部材名が空のためスキップ`)
      return
    }
    const patch: Partial<WoodRecord> = {}
    const species = get('species')
    if (species) {
      patch.species = normalizeSpecies(species)
      if (patch.species === 'その他' && species !== 'その他')
        warnings.push(`${line}行目(${id}): 樹種「${species}」は「その他」として登録`)
    }
    for (const [f, key] of [
      ['density', 'densityKgM3'],
      ['weight', 'weightKg'],
      ['young', 'youngGPa'],
    ] as const) {
      const v = get(f)
      if (!v) continue
      const num = Number(v.replace(/[,，]/g, ''))
      if (Number.isFinite(num) && num >= 0) patch[key] = num
      else warnings.push(`${line}行目(${id}): 数値として解釈できないためスキップ: ${v}`)
    }

    const yearRaw = get('acquiredYear').replace(/年$/, '').trim()
    if (yearRaw) {
      const yr = Math.round(Number(yearRaw))
      if (Number.isFinite(yr) && yr >= 1500 && yr <= 2100) patch.acquiredYear = yr
      else warnings.push(`${line}行目(${id}): 入手年が不正なためスキップ: ${yearRaw}`)
    }

    const soundRaw = get('structuralSoundness').replace(/[%％]$/, '').trim()
    if (soundRaw) {
      const snd = Number(soundRaw)
      if (Number.isFinite(snd) && snd >= 0 && snd <= 100) patch.structuralSoundness = snd
      else warnings.push(`${line}行目(${id}): 構造健全率(0〜100)が不正なためスキップ: ${soundRaw}`)
    }

    const moistRaw = get('moistureContent').replace(/[%％]$/, '').trim()
    if (moistRaw) {
      const mc = Number(moistRaw)
      if (Number.isFinite(mc) && mc >= 0 && mc <= 300) patch.moistureContent = mc
      else warnings.push(`${line}行目(${id}): 含水率が不正なためスキップ: ${moistRaw}`)
    }

    if (get('origin')) patch.origin = get('origin')
    if (get('conditionNote')) patch.conditionNote = get('conditionNote')
    if (get('storage')) patch.storage = get('storage')
    if (get('storageMap')) patch.storageMap = get('storageMap')
    if (get('supplier')) patch.supplier = get('supplier')
    if (get('password')) patch.password = get('password')
    patches.push({ id, patch })
  })
  return { patches, warnings }
}

export const CSV_TEMPLATE =
  '\uFEFF部材名,樹種,産地,入手年,構造健全率[%],含水率[%],密度[kg/m³],重さ[kg],ヤング係数[GPa],保管場所,状態メモ,問い合わせ先\r\n' +
  'A1,スギ,奈良県吉野,2024,92,14.5,380,7.9,7.2,第1倉庫 A棚,正角柱材・乾燥良好,山田製材所 info@yamada-seizai.example\r\n' +
  'C1,ヒノキ,静岡県天竜,2026,95,14.0,410,5.7,9.8,第2倉庫 C棚,長尺間柱・垂木用,森の木材店 03-1234-5678\r\n'
