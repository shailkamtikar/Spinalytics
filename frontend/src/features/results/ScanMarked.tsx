import { useMemo, useState } from 'react'
import type { AnalyzeResponse } from '../../api/client'
import { Label, StatusBadge, statusWord, type Status } from '../../components/ui'
import type { ScanEvidence } from '../input/image/evidence'
import { ScanView } from '../input/image/ScanView'
import { describeLevel } from './describeLevel'
import { statusMap } from './selectors'

interface Props {
  result: AnalyzeResponse
  evidence: ScanEvidence
  selected: string | null
  onSelect: (level: string) => void
  onOpenStage: () => void
}

const LEGEND: { status: Status; word: string }[] = [
  { status: 'within', word: 'Within the reference range' },
  { status: 'review', word: 'Review (somewhat outside)' },
  { status: 'large_deviation', word: 'Larger deviation' },
]

/** The user's own images with every measured vertebra and disc coloured by the decision: green, orange or red. */
export function ScanMarked({ result, evidence, selected, onSelect, onOpenStage }: Props) {
  const statuses = useMemo(() => statusMap(result), [result])
  const options = evidence.images.flatMap((img, i) => img.views.map((v) => ({ key: `${i}-${v.kind}`, img, v, i })))
  const [key, setKey] = useState(options[0]?.key)
  const [hover, setHover] = useState<string | null>(null)
  const cur = options.find((o) => o.key === key) ?? options[0]
  if (!cur) return null
  const focus = hover ?? selected
  const status = focus ? statuses[focus] : undefined
  const desc = focus ? describeLevel(focus, result.statistical.findings, result.model) : null
  const flagged = result.statistical.flagged_levels

  return (
    <section aria-labelledby="scan-marked-title" data-testid="scan-marked">
      <Label>Your scan, marked</Label>
      <h2 id="scan-marked-title" className="mt-1 text-3xl">Where the result sits on your own images</h2>
      <p className="mt-2 max-w-prose text-sm text-muted">The same outlines the engine measured, now coloured by the comparison with the synthetic reference. Click a vertebra or disc to select it in the panel above.</p>
      <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {LEGEND.map((l) => (
          <li key={l.status} className="flex items-center gap-2">
            <span aria-hidden="true" className="inline-block h-3 w-3 rounded-sm" style={{ background: `var(--${l.status === 'large_deviation' ? 'large' : l.status})` }} />
            <StatusBadge status={l.status} compact /> {l.word}
          </li>
        ))}
      </ul>

      <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <div>
          {options.length > 1 && (
            <div role="tablist" aria-label="Image and view" className="mb-3 flex flex-wrap gap-1">
              {options.map((o) => (
                <button key={o.key} role="tab" type="button" aria-selected={o.key === cur.key} onClick={() => setKey(o.key)} className={`press rounded-sm border px-3 py-1.5 font-mono text-[0.72rem] uppercase tracking-[0.14em] ${o.key === cur.key ? 'border-accent text-text' : 'border-rule text-muted hover:text-text'}`}>
                  {o.v.kind}{evidence.images.length > 1 ? ` · image ${o.i + 1}` : ''}
                </button>
              ))}
            </div>
          )}
          <ScanView key={cur.key} image={cur.img} view={cur.v} statuses={statuses} selected={selected} onSelect={onSelect} onHover={setHover} label={`Your ${cur.v.kind} scan with every level coloured by its result`} />
        </div>
        <div aria-live="polite">
          {focus && desc ? (
            <div className="rounded-sm border border-rule p-4">
              <p className="font-mono text-[0.72rem] uppercase tracking-[0.14em] text-muted">{focus}</p>
              <p className="mt-1 flex items-center gap-2 text-lg">{status && <StatusBadge status={status} />} <span className="sr-only">{status ? statusWord(status) : ''}</span></p>
              <p className="mt-2 text-sm">{desc.headline}</p>
              {desc.reasons.slice(0, 2).map((r) => <p key={r} className="mt-1 text-sm text-muted">{r}</p>)}
              <button type="button" onClick={onOpenStage} className="link-draw mt-3 font-mono text-[0.78rem] uppercase tracking-[0.14em] text-accent">Open in the 3D view ↑</button>
            </div>
          ) : (
            <p className="text-sm text-muted">Point at or click a vertebra or disc to see how it compares.</p>
          )}
          <div className="mt-5">
            <p className="font-mono text-[0.72rem] uppercase tracking-[0.14em] text-muted">Levels flagged ({flagged.length})</p>
            {flagged.length === 0 ? (
              <p className="mt-2 text-sm">None. Every measured level is within the reference range.</p>
            ) : (
              <ul className="mt-2 flex flex-wrap gap-2">
                {flagged.map((l) => (
                  <li key={l.level}>
                    <button type="button" onClick={() => onSelect(l.level)} className="press inline-flex items-center gap-2 rounded-sm border border-rule px-2.5 py-1 font-mono text-sm hover:border-accent">
                      {l.level} <StatusBadge status={l.status as Status} compact />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
