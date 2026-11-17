import { useMemo } from 'react'

const LEVELS = ['C3', 'C4', 'C5', 'C6', 'C7', ...Array.from({ length: 12 }, (_, i) => `T${i + 1}`), ...Array.from({ length: 5 }, (_, i) => `L${i + 1}`)]
const COLS: [string, string][] = [
  ['vertebral_body_height_anterior_mm', 'Front h'],
  ['vertebral_body_height_posterior_mm', 'Back h'],
  ['vertebral_body_height_left_mm', 'Left h'],
  ['vertebral_body_height_right_mm', 'Right h'],
  ['vertebral_body_width_mm', 'Width'],
  ['vertebral_body_depth_mm', 'Depth'],
]

/** Every number the engine produced, in a table the user can open and check against the picture. */
export function MeasuredTable({ measurements }: { measurements: Record<string, number> }) {
  const rows = useMemo(
    () =>
      LEVELS.map((lv) => ({
        lv,
        cells: COLS.map(([k]) => measurements[`${lv}_${k}`]),
      })),
    [measurements],
  )
  return (
    <details className="mt-4 rounded-sm border border-rule">
      <summary className="cursor-pointer px-3 py-2 font-mono text-[0.78rem] uppercase tracking-[0.14em]">All measured vertebra values (mm)</summary>
      <div className="scroll-fade-y max-h-72 overflow-auto px-3 pb-3" tabIndex={0} role="region" aria-label="Measured vertebra values">
        <table className="w-full border-collapse text-right font-mono text-xs tabular-nums">
          <thead className="sticky top-0 bg-surface">
            <tr className="border-b border-rule text-muted">
              <th scope="col" className="py-1.5 text-left font-normal">Level</th>
              {COLS.map(([, label]) => (
                <th key={label} scope="col" className="py-1.5 font-normal">{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.lv} className="border-b border-rule/60">
                <th scope="row" className="py-1 text-left font-normal">{r.lv}</th>
                {r.cells.map((v, i) => (
                  <td key={i} className="py-1">{v === undefined ? '–' : v.toFixed(2)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}
