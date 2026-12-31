import { crossSectionAreaMm2, type ColorFamily, type WoodRecord } from '../types/wood'

export interface Range {
  min: number | null
  max: number | null
}

export type MediaFilter = 'all' | 'hasPhotos' | 'has3d' | 'photoOnly'

export interface Filters {
  keyword: string
  length: Range
  width: Range
  thickness: Range
  weight: Range
  young: Range
  soundness: Range
  acquiredYear: Range
  moisture: Range
  origin: string
  media: MediaFilter
  families: ColorFamily[]
}

const none = (): Range => ({ min: null, max: null })

export const emptyFilters = (): Filters => ({
  keyword: '',
  length: none(),
  width: none(),
  thickness: none(),
  weight: none(),
  young: none(),
  soundness: none(),
  acquiredYear: none(),
  moisture: none(),
  origin: '',
  media: 'all',
  families: [],
})

export function isRangeActive(r: Range): boolean {
  return r.min !== null || r.max !== null
}

export function activeFilterCount(f: Filters): number {
  return (
    (f.keyword.trim() ? 1 : 0) +
    [
      f.length,
      f.width,
      f.thickness,
      f.weight,
      f.young,
      f.soundness,
      f.acquiredYear,
      f.moisture,
    ].filter(isRangeActive).length +
    (f.origin.trim() ? 1 : 0) +
    (f.media !== 'all' ? 1 : 0) +
    (f.families.length ? 1 : 0)
  )
}

function inRange(v: number | null, r: Range): boolean {
  if (!isRangeActive(r)) return true
  if (v === null || v === undefined) return false
  return (r.min === null || v >= r.min) && (r.max === null || v <= r.max)
}

export function applyFilters(woods: WoodRecord[], f: Filters): WoodRecord[] {
  const kw = f.keyword.trim().toLowerCase()
  const org = f.origin.trim()
  return woods.filter((w) => {
    if (
      kw &&
      !`${w.id} ${w.species} ${w.origin} ${w.storage} ${w.storageMap} ${w.supplier} ${w.conditionNote} ${w.acquiredYear ?? ''}`
        .toLowerCase()
        .includes(kw)
    ) {
      return false
    }
    if (org && w.origin !== org) return false
    if (f.media === 'hasPhotos' && !(w.photoCount > 0)) return false
    if (f.media === 'has3d' && !w.hasModel) return false
    if (f.media === 'photoOnly' && w.hasModel) return false
    if (!inRange(w.lengthMm, f.length)) return false
    if (!inRange(w.widthMm, f.width)) return false
    if (!inRange(w.thicknessMm, f.thickness)) return false
    if (!inRange(w.weightKg, f.weight)) return false
    if (!inRange(w.youngGPa, f.young)) return false
    if (!inRange(w.structuralSoundness, f.soundness)) return false
    if (!inRange(w.acquiredYear, f.acquiredYear)) return false
    if (!inRange(w.moistureContent, f.moisture)) return false
    if (f.families.length && !f.families.includes(w.colorFamily)) return false
    return true
  })
}

export interface Bounds {
  length: [number, number]
  width: [number, number]
  thickness: [number, number]
}

/** スライダーの上下限（登録データから算出） */
export function dataBounds(woods: WoodRecord[]): Bounds {
  const b = (pick: (w: WoodRecord) => number): [number, number] => {
    if (!woods.length) return [0, 1]
    const vals = woods.map(pick)
    return [Math.floor(Math.min(...vals)), Math.ceil(Math.max(...vals))]
  }
  return {
    length: b((w) => w.lengthMm),
    width: b((w) => w.widthMm),
    thickness: b((w) => w.thicknessMm),
  }
}

export type SortKey =
  | 'id'
  | 'crossSection'
  | 'length'
  | 'width'
  | 'thickness'
  | 'volume'
  | 'soundness'
  | 'acquiredYear'
  | 'origin'
  | 'species'
  | 'moisture'
  | 'weight'
  | 'density'
  | 'young'
  | 'recent'

export type SortDirection = 'asc' | 'desc'

export const DEFAULT_SORT_DIRECTION: Record<SortKey, SortDirection> = {
  id: 'asc',
  crossSection: 'desc',
  length: 'desc',
  width: 'desc',
  thickness: 'desc',
  volume: 'desc',
  soundness: 'desc',
  acquiredYear: 'desc',
  origin: 'asc',
  species: 'asc',
  moisture: 'asc',
  weight: 'desc',
  density: 'desc',
  young: 'desc',
  recent: 'desc',
}

export const SORT_OPTIONS: { value: SortKey; label: string; group: string }[] = [
  { value: 'id', label: '部材名順', group: '基本・産地・履歴' },
  { value: 'origin', label: '産地順（五十音）', group: '基本・産地・履歴' },
  { value: 'species', label: '樹種順', group: '基本・産地・履歴' },
  { value: 'acquiredYear', label: '入手年順', group: '基本・産地・履歴' },
  { value: 'soundness', label: '構造健全率順', group: '基本・産地・履歴' },
  { value: 'moisture', label: '含水率順', group: '基本・産地・履歴' },
  { value: 'crossSection', label: '短手断面積（太さ W×H）順', group: '寸法・断面・体積' },
  { value: 'length', label: '長さ L 順', group: '寸法・断面・体積' },
  { value: 'width', label: '幅 W 順', group: '寸法・断面・体積' },
  { value: 'thickness', label: '厚み H 順', group: '寸法・断面・体積' },
  { value: 'volume', label: '実体積順', group: '寸法・断面・体積' },
  { value: 'weight', label: '重さ順', group: '物性・登録日' },
  { value: 'density', label: '密度順', group: '物性・登録日' },
  { value: 'young', label: 'ヤング係数順', group: '物性・登録日' },
  { value: 'recent', label: '更新日時順', group: '物性・登録日' },
]

/** 未設定(null / 空文字)は昇順・降順にかかわらず常に末尾へ配置する比較ヘルパ */
function compareNullableNumber(
  a: number | null | undefined,
  b: number | null | undefined,
  dir: SortDirection,
): number {
  const aValid = a !== null && a !== undefined && Number.isFinite(a)
  const bValid = b !== null && b !== undefined && Number.isFinite(b)
  if (!aValid && !bValid) return 0
  if (!aValid) return 1
  if (!bValid) return -1
  return dir === 'asc' ? a - b : b - a
}

function compareNullableString(
  a: string | undefined,
  b: string | undefined,
  dir: SortDirection,
): number {
  const sa = (a ?? '').trim()
  const sb = (b ?? '').trim()
  if (!sa && !sb) return 0
  if (!sa) return 1
  if (!sb) return -1
  const cmp = sa.localeCompare(sb, 'ja', { numeric: true })
  return dir === 'asc' ? cmp : -cmp
}

export function sortWoods(
  woods: WoodRecord[],
  key: SortKey,
  dir: SortDirection = DEFAULT_SORT_DIRECTION[key],
): WoodRecord[] {
  const arr = [...woods]
  const tieBreak = (a: WoodRecord, b: WoodRecord) =>
    a.id.localeCompare(b.id, 'ja', { numeric: true })

  return arr.sort((a, b) => {
    let cmp = 0
    switch (key) {
      case 'id':
        cmp = compareNullableString(a.id, b.id, dir)
        break
      case 'species':
        cmp = compareNullableString(a.species, b.species, dir)
        break
      case 'origin':
        cmp = compareNullableString(a.origin, b.origin, dir)
        break
      case 'acquiredYear':
        cmp = compareNullableNumber(a.acquiredYear, b.acquiredYear, dir)
        break
      case 'soundness':
        cmp = compareNullableNumber(a.structuralSoundness, b.structuralSoundness, dir)
        break
      case 'moisture':
        cmp = compareNullableNumber(a.moistureContent, b.moistureContent, dir)
        break
      case 'crossSection':
        cmp = compareNullableNumber(crossSectionAreaMm2(a), crossSectionAreaMm2(b), dir)
        break
      case 'length':
        cmp = compareNullableNumber(a.lengthMm, b.lengthMm, dir)
        break
      case 'width':
        cmp = compareNullableNumber(a.widthMm, b.widthMm, dir)
        break
      case 'thickness':
        cmp = compareNullableNumber(a.thicknessMm, b.thicknessMm, dir)
        break
      case 'volume':
        cmp = compareNullableNumber(a.actualVolumeM3, b.actualVolumeM3, dir)
        break
      case 'weight':
        cmp = compareNullableNumber(a.weightKg, b.weightKg, dir)
        break
      case 'density':
        cmp = compareNullableNumber(a.densityKgM3, b.densityKgM3, dir)
        break
      case 'young':
        cmp = compareNullableNumber(a.youngGPa, b.youngGPa, dir)
        break
      case 'recent':
        cmp = compareNullableNumber(a.updatedAt, b.updatedAt, dir)
        break
    }
    return cmp !== 0 ? cmp : tieBreak(a, b)
  })
}
