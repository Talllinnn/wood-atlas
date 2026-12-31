import { getMeta, putWood, setMeta } from './db'
import { syncPublishedCatalog } from '../lib/catalog'
import { buildProceduralWood, exportGlb } from '../lib/procedural'
import { analyzeModel } from '../lib/analyze'
import { disposeObject3D, loadModel } from '../lib/modelLoader'
import { renderThumbnail } from '../lib/thumbnail'
import { SPECIES_DEFAULT_DENSITY, type Species, type WoodRecord } from '../types/wood'

interface SeedDef {
  id: string
  species: Species
  l: number
  w: number
  h: number
  color: string
  weight: number
  young: number
  origin: string
  acquiredYear: number
  soundness: number
  moisture: number
  note: string
  storage: string
  map: string
  supplier: string
}

const YAMADA = '山田製材所 info@yamada-seizai.example'
const MORI = '森の木材店 03-1234-5678'
const PUBLIC = '公共施設解体材窓口 https://example.jp/wood-contact'

export const SEEDS: SeedDef[] = [
  { id: 'A1', species: 'スギ', l: 1800, w: 105, h: 105, color: '#C9A06C', weight: 7.9, young: 7.2, origin: '奈良県吉野', acquiredYear: 2024, soundness: 92, moisture: 14.5, note: '正角柱材・乾燥良好', storage: '第1倉庫 A棚', map: '35.6895,139.6917', supplier: YAMADA },
  { id: 'A2', species: 'ヒノキ', l: 2000, w: 120, h: 120, color: '#E3C79A', weight: 11.8, young: 9.4, origin: '長野県木曽', acquiredYear: 2025, soundness: 96, moisture: 13.8, note: '四方無地に近い良材', storage: '第1倉庫 A棚', map: '35.6895,139.6917', supplier: YAMADA },
  { id: 'A3', species: 'スギ', l: 1500, w: 90, h: 90, color: '#B98A5E', weight: 4.6, young: 6.8, origin: '秋田県', acquiredYear: 2023, soundness: 85, moisture: 15.2, note: '軽微な干割れあり', storage: '第1倉庫 B棚', map: '第1倉庫 奥から2列目', supplier: MORI },
  { id: 'A5', species: 'ケヤキ', l: 1200, w: 150, h: 60, color: '#A8693A', weight: 8.1, young: 10.2, origin: '東京都多摩', acquiredYear: 2022, soundness: 88, moisture: 12.6, note: '古民家解体梁端材', storage: '第1倉庫 B棚', map: '第1倉庫 奥から3列目', supplier: MORI },
  { id: 'A8', species: 'ナラ', l: 900, w: 200, h: 45, color: '#8B6A47', weight: 5.2, young: 11.3, origin: '北海道', acquiredYear: 2025, soundness: 94, moisture: 11.9, note: '広葉樹厚板・反り少', storage: '第2倉庫 C棚', map: '35.6586,139.7454', supplier: PUBLIC },
  { id: 'C1', species: 'ヒノキ', l: 3000, w: 105, h: 45, color: '#DDBE8C', weight: 5.7, young: 9.8, origin: '静岡県天竜', acquiredYear: 2026, soundness: 95, moisture: 14.0, note: '長尺間柱・垂木用', storage: '第2倉庫 C棚', map: '35.6586,139.7454', supplier: YAMADA },
  { id: 'C2', species: 'スギ', l: 2400, w: 240, h: 30, color: '#C58E5E', weight: 6.9, young: 7.0, origin: '宮崎県飫肥', acquiredYear: 2024, soundness: 82, moisture: 16.0, note: '幅広板材・節あり', storage: '加工場 仮置き場', map: '加工場 入口右', supplier: PUBLIC },
  { id: 'D1', species: 'ケヤキ', l: 1600, w: 300, h: 50, color: '#5E3C25', weight: 14.4, young: 11.0, origin: '岩手県', acquiredYear: 2021, soundness: 78, moisture: 13.4, note: '片側に仕口跡あり', storage: '屋外ストックヤード', map: '35.6812,139.7671', supplier: MORI },
  { id: 'B2', species: 'その他', l: 1000, w: 100, h: 100, color: '#2E2018', weight: 5.0, young: 8.5, origin: '国内解体古材', acquiredYear: 2020, soundness: 74, moisture: 15.8, note: '古材特有の風合い・ほぞ穴1箇所', storage: '加工場 仮置き場', map: '加工場 奥の棚', supplier: PUBLIC },
]

let seeding: Promise<void> | null = null

/**
 * 1. `public/catalog/catalog.json` に公開カタログが存在すればそれを優先同期（GitHub Pages公開対応）
 * 2. 無ければ初回のみダミー木材9件のGLBを生成して登録
 */
export function ensureSeeded(): Promise<void> {
  seeding ??= (async () => {
    const seedIds = SEEDS.map((s) => s.id)
    const hasPublished = await syncPublishedCatalog(seedIds)
    if (hasPublished) return

    if (await getMeta<boolean>('seeded')) return
    const now = Date.now()
    for (const s of SEEDS) {
      const mesh = buildProceduralWood(s.id, s.l, s.w, s.h, s.color)
      const blob = await exportGlb(mesh)
      disposeObject3D(mesh)
      const obj = await loadModel(blob, 'glb')
      const a = analyzeModel(obj)
      const density = SPECIES_DEFAULT_DENSITY[s.species] ?? 450
      const thumb = renderThumbnail(obj)
      disposeObject3D(obj)
      const record: WoodRecord = {
        id: s.id,
        species: s.species,
        densityKgM3: density,
        lengthMm: a.lengthMm,
        widthMm: a.widthMm,
        thicknessMm: a.thicknessMm,
        actualVolumeM3: a.actualVolumeM3,
        approxShape: a.approxShapeInfo.shape,
        approxVolumeM3: a.approxShapeInfo.volumeM3,
        approxDimensionsText: a.approxShapeInfo.dimensionsText,
        cachedPoly: a.serializedPoly,
        weightKg: s.weight,
        youngGPa: s.young,
        origin: s.origin,
        acquiredYear: s.acquiredYear,
        structuralSoundness: s.soundness,
        moistureContent: s.moisture,
        conditionNote: s.note,
        storage: s.storage,
        storageMap: s.map,
        supplier: s.supplier,
        colorHex: a.colorHex,
        colorFamily: a.colorFamily,
        format: 'glb',
        hasModel: true,
        photoCount: 0,
        unitScale: a.unitScale,
        thumbnail: thumb,
        password: '',
        originalFileName: `${s.id}.glb`,
        createdAt: now,
        updatedAt: now,
      }
      await putWood(record, { blob, format: 'glb' })
    }
    await setMeta('seeded', true)
    await setMeta('dummySeedOnly', true)
  })()
  return seeding
}
