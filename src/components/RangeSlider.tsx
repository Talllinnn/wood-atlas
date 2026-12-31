import type { Range } from '../lib/filter'

interface Props {
  label: string
  unit: string
  bounds: [number, number]
  value: Range
  onChange: (r: Range) => void
}

/** 二重つまみレンジスライダー。境界値に一致した側は「制限なし(null)」として扱う */
export function RangeSlider({ label, unit, bounds, value, onChange }: Props) {
  const [b0, b1] = bounds
  const disabled = b1 <= b0
  const lo = Math.max(b0, Math.min(value.min ?? b0, b1))
  const hi = Math.min(b1, Math.max(value.max ?? b1, b0))
  const span = Math.max(b1 - b0, 1)
  const left = ((lo - b0) / span) * 100
  const right = ((hi - b0) / span) * 100
  const mid = (b0 + b1) / 2

  const emit = (nl: number, nh: number) =>
    onChange({ min: nl <= b0 ? null : nl, max: nh >= b1 ? null : nh })

  // 両端で上下限つまみが重なっても操作不能にならないよう z-index を動的に制御
  const loZ = lo >= b1 - span * 0.05 || lo > mid ? 5 : 3
  const hiZ = hi <= b0 + span * 0.05 ? 6 : 4

  return (
    <div className={disabled ? 'opacity-50' : ''}>
      <div className="mb-1 flex items-baseline justify-between text-xs">
        <span className="font-medium text-stone-700">{label}</span>
        <span className="tabular-nums text-stone-600">
          {lo} – {hi} {unit}
        </span>
      </div>
      <div className="relative h-5">
        <div className="absolute left-0 right-0 top-1/2 h-1.5 -translate-y-1/2 rounded bg-stone-200" />
        <div
          className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded bg-amber-600"
          style={{ left: `${left}%`, width: `${Math.max(right - left, 0)}%` }}
        />
        <input
          type="range"
          className="dual-range"
          aria-label={`${label} 下限`}
          min={b0}
          max={b1}
          step={1}
          value={lo}
          disabled={disabled}
          style={{ zIndex: loZ }}
          onChange={(e) => emit(Math.min(Number(e.target.value), hi), hi)}
        />
        <input
          type="range"
          className="dual-range"
          aria-label={`${label} 上限`}
          min={b0}
          max={b1}
          step={1}
          value={hi}
          disabled={disabled}
          style={{ zIndex: hiZ }}
          onChange={(e) => emit(lo, Math.max(Number(e.target.value), lo))}
        />
      </div>
    </div>
  )
}
