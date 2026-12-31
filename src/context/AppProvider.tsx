import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AppContext, type AppState } from './AppContext'
import { deleteWood, getAllWoods, getMeta, patchWoods, putWood, setMeta } from '../db/db'
import { ensureSeeded } from '../db/seed'
import type { WoodRecord } from '../types/wood'

export function AppProvider({ children }: { children: ReactNode }) {
  const [woods, setWoods] = useState<WoodRecord[]>([])
  const [ready, setReady] = useState(false)
  const [initError, setInitError] = useState<string | null>(null)
  const [designList, setDesignList] = useState<string[]>([])
  const [toastMsg, setToastMsg] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)

  const reload = useCallback(async () => setWoods(await getAllWoods()), [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        await ensureSeeded()
        const [all, dl] = await Promise.all([getAllWoods(), getMeta<string[]>('designList')])
        if (cancelled) return
        setWoods(all)
        setDesignList(dl ?? [])
      } catch (e) {
        console.error(e)
        if (!cancelled) setInitError(e instanceof Error ? e.message : String(e))
      } finally {
        if (!cancelled) setReady(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const toast = useCallback((m: string) => {
    setToastMsg(m)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToastMsg(null), 3200)
  }, [])

  const persistDesign = useCallback((next: string[]) => {
    setDesignList(next)
    void setMeta('designList', next)
  }, [])

  const value = useMemo<AppState>(
    () => ({
      woods,
      ready,
      initError,
      designList,
      saveWood: async (record, model, photos) => {
        await setMeta('dummySeedOnly', false)
        await putWood(record, model, photos)
        await reload()
      },
      updateWood: async (record: WoodRecord, model, photos) => {
        await setMeta('dummySeedOnly', false)
        await putWood(record, model, photos)
        await reload()
      },
      updateWoods: async (list) => {
        await setMeta('dummySeedOnly', false)
        const n = await patchWoods(list)
        await reload()
        return n
      },
      removeWood: async (id) => {
        await deleteWood(id)
        persistDesign(designList.filter((d) => d !== id))
        await reload()
      },
      addToDesign: (id) => {
        if (designList.includes(id)) return toast(`${id} は既に設計リストに入っています`)
        persistDesign([...designList, id])
        toast(`${id} を設計リストに追加しました`)
      },
      removeFromDesign: (id) => persistDesign(designList.filter((d) => d !== id)),
      toast,
    }),
    [woods, ready, initError, designList, reload, persistDesign, toast],
  )

  return (
    <AppContext.Provider value={value}>
      {children}
      {toastMsg && (
        <div className="fixed bottom-6 left-1/2 z-[100] -translate-x-1/2 rounded-full bg-stone-900/90 px-5 py-2.5 text-sm text-white shadow-lg">
          {toastMsg}
        </div>
      )}
    </AppContext.Provider>
  )
}
