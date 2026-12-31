import { createContext, useContext } from 'react'
import type { PhotoInput } from '../db/db'
import type { WoodRecord } from '../types/wood'

export interface AppState {
  woods: WoodRecord[]
  ready: boolean
  initError: string | null
  /** 設計リスト（フェーズ2のシミュレーターで利用）: 部材名の配列 */
  designList: string[]
  saveWood: (
    record: WoodRecord,
    model?: { blob: Blob; format: 'glb' | 'obj' } | null,
    photos?: PhotoInput[],
  ) => Promise<void>
  updateWood: (
    record: WoodRecord,
    model?: { blob: Blob; format: 'glb' | 'obj' } | null,
    photos?: PhotoInput[],
  ) => Promise<void>
  updateWoods: (list: { id: string; patch: Partial<WoodRecord> }[]) => Promise<number>
  removeWood: (id: string) => Promise<void>
  addToDesign: (id: string) => void
  removeFromDesign: (id: string) => void
  toast: (message: string) => void
}

export const AppContext = createContext<AppState | null>(null)

export function useApp(): AppState {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used within AppProvider')
  return ctx
}
