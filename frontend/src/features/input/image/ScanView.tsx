import { motion } from 'motion/react'
import { useMemo } from 'react'
import type { ScanViewResult } from '../../../api/client'
import type { Status } from '../../../components/ui'
import { useThemeColors, type ColorKey } from '../../spine3d/statusColor'

interface Props {
  image: { url: string; width: number; height: number }
  view: ScanViewResult
  /** Status per level ("L3", "L4-L5"). Without it the outlines stay neutral (before the decision). */
  statuses?: Record<string, Status>
  selected?: string | null
  onSelect?: (level: string) => void
  /** Called with a level name while the pointer rests on it (for a caption). */
  onHover?: (level: string | null) => void
  label: string
}

const pts = (q: number[][]) => q.map((p) => `${p[0]},${p[1]}`).join(' ')

/** The uploaded picture with the engine's outlines on top. The SVG shares the image's pixel space, so the outlines sit exactly where the engine measured. */
export function ScanView({ image, view, statuses, selected, onSelect, onHover, label }: Props) {
  const colors = useThemeColors()
  // zoom to the spine itself (with a margin) so the outlines are as large as possible
  const all = view.vertebrae.flatMap((v) => v.quad)
  const pad = 0.07 * Math.max(...all.map((p) => p[1])) // vertical extent sets the margin
  const [bx0, by0, bx1, by1] = view.bbox
  const x0 = Math.max(bx0, Math.min(...all.map((p) => p[0])) - pad)
  const y0 = Math.max(by0, Math.min(...all.map((p) => p[1])) - pad * 0.6)
  const x1 = Math.min(bx1, Math.max(...all.map((p) => p[0])) + pad)
  const y1 = Math.min(by1, Math.max(...all.map((p) => p[1])) + pad * 0.6)
  const w = x1 - x0
  const h = y1 - y0
  const byLevel = useMemo(() => Object.fromEntries(view.vertebrae.map((v) => [v.level, v.quad])), [view])
  const order = view.vertebrae.map((v) => v.level)
  const colour = (status?: Status): string => (status ? colors[status as ColorKey] ?? colors.muted : colors.accent)
  const font = h / 62
  const decided = Boolean(statuses)
  const counts = decided ? Object.values(statuses!).filter((s) => s === 'review' || s === 'large_deviation').length : 0

  return (
    <svg viewBox={`${x0} ${y0} ${w} ${h}`} role="img" aria-label={decided ? `${label}. ${counts} levels are marked review or larger deviation.` : `${label}. Outlines show what was measured.`} className="block h-auto w-full rounded-sm bg-black" style={{ aspectRatio: `${w} / ${h}` }}>
      <image href={image.url} x={0} y={0} width={image.width} height={image.height} />
      {order.slice(0, -1).map((lv, i) => {
        const a = byLevel[lv]
        const b = byLevel[order[i + 1]]
        const name = `${lv}-${order[i + 1]}`
        const st = statuses?.[name]
        const active = selected === name
        return (
          <motion.polygon
            key={name}
            points={pts([a[3], a[2], b[1], b[0]])}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.25 + i * 0.025, duration: 0.4 }}
            fill={decided ? colour(st) : 'transparent'}
            fillOpacity={decided ? (st === 'within' ? 0.4 : 0.7) : 0}
            stroke={active ? colors.bone : decided ? colour(st) : 'transparent'}
            strokeWidth={active ? 3 : 1}
            vectorEffect="non-scaling-stroke"
            className={onSelect ? 'cursor-pointer' : undefined}
            onClick={() => onSelect?.(name)}
            onPointerEnter={() => onHover?.(name)}
            onPointerLeave={() => onHover?.(null)}
          />
        )
      })}
      {order.map((lv, i) => {
        const q = byLevel[lv]
        const st = statuses?.[lv]
        const active = selected === lv
        const c = [(q[0][0] + q[2][0]) / 2, (q[0][1] + q[2][1]) / 2]
        const measured = lv !== 'C2' && lv !== 'S1'
        return (
          <g key={lv}>
            <motion.polygon
              points={pts(q)}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.15 + i * 0.03, duration: 0.45 }}
              fill={decided && measured ? colour(st) : 'transparent'}
              fillOpacity={decided && measured ? (st === 'within' ? 0.5 : 0.78) : 0}
              stroke={active ? colors.bone : decided && measured ? colour(st) : colors.accent}
              strokeWidth={active ? 3.5 : 1.5}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              className={onSelect && measured ? 'cursor-pointer' : undefined}
              onClick={() => measured && onSelect?.(lv)}
              onPointerEnter={() => onHover?.(lv)}
              onPointerLeave={() => onHover?.(null)}
            />
            <text x={c[0]} y={c[1]} fontSize={font} textAnchor="middle" dominantBaseline="central" fill="#fff" stroke="#000" strokeWidth={font / 6} paintOrder="stroke" pointerEvents="none" fontFamily="ui-monospace, monospace">
              {lv}
              {decided && measured && st === 'large_deviation' ? ' ▲' : decided && measured && st === 'review' ? ' ◐' : ''}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
