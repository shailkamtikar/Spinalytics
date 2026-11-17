import { motion } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { measureImage, readContext, type AnalyzeRequest, type Catalog, type MeasuredImage, type ReadContext } from '../../../api/client'
import { ApiError } from '../../../api/errors'
import { CountUp, EASE, Stagger, StaggerItem } from '../../../components/fx'
import { Label } from '../../../components/ui'
import { PersonSection } from '../manual/ManualForm'
import { personFeatures } from '../requestUtils'
import type { ScanEvidence } from './evidence'
import { buildImageRequest, checkImage, combine, mergePerson, prepareImage, type SlotResult } from './imageUtils'
import { MeasuredTable } from './MeasuredTable'
import { ScanView } from './ScanView'

interface Props {
  catalog: Catalog
  onChange: (request: AnalyzeRequest | null, notes: string[], blockers: string[], evidence?: ScanEvidence) => void
}

const SETS = [
  { id: 'a', title: 'Case A', note: 'Typical-looking spine', files: ['mri_case1.png', 'report_case1.png'] },
  { id: 'b', title: 'Case B', note: 'One vertebra stands out', files: ['mri_case2.png', 'report_case2.png'] },
  { id: 'c', title: 'Case C', note: 'One report page with the scan inside it', files: ['report_with_scan_case6.png'] },
]

const SLOT_COPY = [
  { title: 'Spine scan', step: '1', hint: 'An MRI viewer screenshot with sagittal and coronal views and a 1 cm ruler.' },
  { title: 'Clinical report', step: '2', hint: 'A report with age, history and symptoms. It can contain the spine pictures too.' },
]

interface Slot {
  file: File | null
  url: string | null
  measuring: boolean
  measured: MeasuredImage | null
  error: string | null
  ctxState: 'off' | 'reading' | 'done' | 'failed'
  context: ReadContext | null
  ctxError: string | null
  token: number
}
const EMPTY: Slot = { file: null, url: null, measuring: false, measured: null, error: null, ctxState: 'off', context: null, ctxError: null, token: 0 }

const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback)

/** Two images in, numbers out. The picture is measured from its pixels on our server at once; a report's text is read by AI if the user leaves that on. */
export function ImageWorkbench({ catalog, onChange }: Props) {
  const [slots, setSlots] = useState<Slot[]>([EMPTY, EMPTY])
  const [aiOn, setAiOn] = useState(true)
  const [person, setPerson] = useState<Record<string, string>>({})
  const [filled, setFilled] = useState<string[]>([])
  const [dragging, setDragging] = useState<number | null>(null)
  const [view, setView] = useState<{ slot: number; kind: string }>({ slot: 0, kind: 'sagittal' })
  const [hover, setHover] = useState<string | null>(null)
  const [setLoading, setSetLoading] = useState<string | null>(null)
  const tokens = useRef([0, 0])
  const aiRef = useRef(aiOn)
  aiRef.current = aiOn

  const patch = useCallback((i: number, p: Partial<Slot>, token?: number) => {
    setSlots((all) => all.map((s, k) => (k === i && (token === undefined || s.token === token) ? { ...s, ...p } : s)))
  }, [])

  const run = useCallback(
    async (i: number, file: File) => {
      const bad = checkImage(file)
      const token = ++tokens.current[i]
      if (bad) {
        setSlots((all) => all.map((s, k) => (k === i ? { ...EMPTY, error: bad, token } : s)))
        return
      }
      const url = URL.createObjectURL(file)
      setSlots((all) => all.map((s, k) => (k === i ? { ...EMPTY, file, url, measuring: true, ctxState: 'off', token } : s)))
      try {
        const { base64 } = await prepareImage(file)
        // both calls start together: the numbers do not wait for the AI
        const measuring = measureImage(base64).then(
          (m) => {
            patch(i, { measuring: false, measured: m }, token)
            return m
          },
          (e) => {
            patch(i, { measuring: false, error: message(e, 'The image could not be measured. Please try again.') }, token)
            return null
          },
        )
        if (aiRef.current) {
          const m = await measuring
          // the scan slot only needs the AI as a fallback, when the picture itself gave (almost) nothing to measure
          if (i === 0 && m && m.found >= 100) return
          patch(i, { ctxState: 'reading' }, token)
          readContext(base64).then(
            (c) => patch(i, { ctxState: 'done', context: c }, token),
            (e) => patch(i, { ctxState: 'failed', ctxError: message(e, 'The report text could not be read.') }, token),
          )
        }
      } catch {
        patch(i, { measuring: false, error: 'This image could not be opened.' }, token)
      }
    },
    [patch],
  )

  const clear = (i: number) => {
    tokens.current[i] += 1
    setSlots((all) => all.map((s, k) => (k === i ? { ...EMPTY, token: tokens.current[i] } : s)))
  }

  // details read from a report fill the form where it is still empty; typed values always win
  const appliedContext = useRef(new Set<ReadContext>())
  useEffect(() => {
    for (const s of slots) {
      if (s.context && !appliedContext.current.has(s.context)) {
        appliedContext.current.add(s.context)
        const m = mergePerson(person, s.context.person)
        setPerson(m.next)
        setFilled((f) => [...new Set([...f, ...m.filled])])
      }
    }
  }, [slots, person])

  const results: SlotResult[] = slots.map((s) => ({ measured: s.measured, context: s.context }))
  const combined = useMemo(() => combine(results), [slots]) // eslint-disable-line react-hooks/exhaustive-deps
  const built = useMemo(() => (combined.measuredCount + combined.printedCount > 0 ? buildImageRequest(combined, person, catalog) : null), [combined, person, catalog])
  const evidence = useMemo<ScanEvidence | undefined>(() => {
    const images = slots.flatMap((s) => (s.file && s.url && s.measured && s.measured.views.some((v) => v.vertebrae.length) ? [{ name: s.file.name, url: s.url, width: s.measured.width, height: s.measured.height, views: s.measured.views.filter((v) => v.vertebrae.length) }] : []))
    return images.length ? { images, measurements: combined.measurements } : undefined
  }, [slots, combined])
  useEffect(() => {
    onChange(built?.request ?? null, built?.notes ?? [], built?.blockers ?? [], evidence)
  }, [built, evidence, onChange])

  const loadSet = async (id: string) => {
    const set = SETS.find((s) => s.id === id)!
    setSetLoading(id)
    try {
      const files = await Promise.all(set.files.map(async (name) => new File([await (await fetch(`/samples/${name}`)).blob()], name, { type: 'image/png' })))
      clear(0)
      clear(1)
      setPerson({})
      setFilled([])
      appliedContext.current.clear()
      files.forEach((f, k) => void run(files.length === 1 ? 1 : k, f))
    } finally {
      setSetLoading(null)
    }
  }

  // which picture/view is shown in the measured panel
  const shown = slots.flatMap((s, i) => (s.measured && s.url && s.file ? s.measured.views.filter((v) => v.vertebrae.length).map((v) => ({ slot: i, v })) : []))
  const current = shown.find((x) => x.slot === view.slot && x.v.kind === view.kind) ?? shown[0]
  const cslot = current ? slots[current.slot] : null
  const hoverText = (() => {
    if (!hover) return null
    const m = combined.measurements
    const a = m[`${hover}_vertebral_body_height_anterior_mm`]
    const p = m[`${hover}_vertebral_body_height_posterior_mm`]
    if (a !== undefined && p !== undefined) return `${hover}: front height ${a.toFixed(1)} mm, back height ${p.toFixed(1)} mm, wedge ratio ${(a / p).toFixed(2)}`
    const d = m[`${hover.replace('-', '_')}_disc_height_mm`]
    return d !== undefined ? `${hover}: disc height ${d.toFixed(1)} mm` : hover
  })()
  const expected = catalog.features.filter((f) => f.target_type !== 'person').length

  return (
    <div>
      <div className="rounded-sm border border-rule p-4 sm:p-5">
        <Label>How this works</Label>
        <ol className="mt-2 grid gap-3 text-sm sm:grid-cols-3">
          <li><b className="font-mono text-accent">1</b> Our measurement engine finds the spine pictures and measures every vertebra and disc from the pixels, using the 1 cm ruler for scale. No AI is involved in any number.</li>
          <li><b className="font-mono text-accent">2</b> If you add a clinical report, AI reads its written details (age, lifting, injury, pain) into the form below.</li>
          <li><b className="font-mono text-accent">3</b> You review everything, then the decision colours appear: green, orange or red for each level.</li>
        </ol>
        <label className="mt-4 flex cursor-pointer items-start gap-3 text-sm">
          <input type="checkbox" checked={aiOn} onChange={(e) => setAiOn(e.target.checked)} className="mt-1 h-4 w-4 accent-[var(--accent)]" />
          <span>
            Read the report text with AI <span className="text-muted">(sends that image to Google Gemini to read the written details; it is not stored. Turn off to keep everything on this server. Avoid images that show a name or ID.)</span>
          </span>
        </label>
      </div>

      <div className="mt-6 grid gap-5 md:grid-cols-2">
        {slots.map((s, i) => (
          <SlotCard key={i} index={i} slot={s} dragging={dragging === i} setDragging={(d) => setDragging(d ? i : null)} onFile={(f) => void run(i, f)} onClear={() => clear(i)} expected={expected} aiOn={aiOn} />
        ))}
      </div>

      <div className="mt-6">
        <Label>No images handy? Load a synthetic set</Label>
        <ul className="mt-2 grid gap-3 sm:grid-cols-3">
          {SETS.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => loadSet(s.id)} disabled={setLoading !== null} className="press group flex w-full items-center gap-3 rounded-sm border border-rule p-2 text-left transition-colors hover:border-accent disabled:opacity-60">
                <span className="flex shrink-0 gap-1">
                  {s.files.map((f) => (
                    <img key={f} src={`/samples/${f}`} alt="" loading="lazy" className="h-14 w-11 rounded-sm border border-rule object-cover object-top transition-transform group-hover:-translate-y-0.5" />
                  ))}
                </span>
                <span className="text-sm">
                  {setLoading === s.id ? 'Loading…' : s.title}
                  <span className="block text-xs text-muted">{s.note}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      {current && cslot?.measured && cslot.url && (
        <motion.section initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: EASE }} aria-labelledby="measured-title" className="mt-10" data-testid="measured-panel">
          <Label>What the engine measured</Label>
          <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
            <h2 id="measured-title" className="text-2xl">
              <CountUp value={combined.measuredCount} /> of {expected} values from the picture
            </h2>
            {shown.length > 1 && (
              <div role="tablist" aria-label="Spine view" className="flex gap-1">
                {shown.map((x) => {
                  const on = x === current
                  return (
                    <button key={`${x.slot}-${x.v.kind}`} role="tab" aria-selected={on} type="button" onClick={() => setView({ slot: x.slot, kind: x.v.kind })} className={`press rounded-sm border px-3 py-1.5 font-mono text-[0.72rem] uppercase tracking-[0.14em] ${on ? 'border-accent text-text' : 'border-rule text-muted hover:text-text'}`}>
                      {x.v.kind}
                      {shown.some((y) => y.slot !== x.slot) ? ` · image ${x.slot + 1}` : ''}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
          <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
            <div className="mx-auto w-full max-w-md lg:max-w-none">
              <ScanView key={`${current.slot}-${current.v.kind}`} image={{ url: cslot.url, width: cslot.measured.width, height: cslot.measured.height }} view={current.v} onHover={setHover} label={`The ${current.v.kind} view with each measured vertebra outlined`} />
              <p aria-live="polite" className="mt-2 min-h-5 font-mono text-xs text-muted">{hoverText ?? 'Point at a vertebra or disc to see its numbers.'}</p>
            </div>
            <div>
              <Stagger className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {[
                  ['Vertebrae outlined', String(current.v.vertebrae.length)],
                  ['Scale', `${current.v.px_per_mm.toFixed(2)} px per mm`],
                  ['Engine time', `${(cslot.measured.elapsed_ms / 1000).toFixed(1)} s`],
                ].map(([k, v]) => (
                  <StaggerItem key={k} className="rounded-sm border border-rule p-3">
                    <p className="font-mono text-[0.68rem] uppercase tracking-[0.14em] text-muted">{k}</p>
                    <p className="mt-1 font-mono text-lg tabular-nums">{v}</p>
                  </StaggerItem>
                ))}
              </Stagger>
              <p className="mt-3 text-sm text-muted">
                Each outline is the four corners the engine found for that vertebra. Heights, widths, depths, disc heights and angles are worked out from those corners and the ruler. The numbers are exact to a few tenths of a millimetre on these synthetic images; they are not a clinical measurement.
              </p>
              {cslot.measured.issues.length > 0 && (
                <ul className="mt-3 space-y-1 text-sm text-review">
                  {cslot.measured.issues.map((t) => <li key={t}>◐ {t}</li>)}
                </ul>
              )}
              <MeasuredTable measurements={combined.measurements} />
            </div>
          </div>
        </motion.section>
      )}

      {filled.length > 0 && (
        <p role="status" className="mt-8 rounded-sm border border-rule p-3 text-sm">
          <span className="text-accent">✓</span> The report filled in: {filled.join(', ')}. Check them below; anything you type replaces what was read.
        </p>
      )}
      <PersonSection fields={personFeatures(catalog)} values={person} onChange={(c, v) => setPerson((p) => ({ ...p, [c]: v }))} />
    </div>
  )
}

function SlotCard({ index, slot, dragging, setDragging, onFile, onClear, expected, aiOn }: { index: number; slot: Slot; dragging: boolean; setDragging: (d: boolean) => void; onFile: (f: File) => void; onClear: () => void; expected: number; aiOn: boolean }) {
  const copy = SLOT_COPY[index]
  const id = `slot-${index}`
  const m = slot.measured
  return (
    <div className="rounded-sm border border-rule p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <Label>
            Image {copy.step} · {copy.title}
          </Label>
          <p className="mt-1 text-xs text-muted">{copy.hint}</p>
        </div>
        {slot.file && (
          <button type="button" onClick={onClear} className="font-mono text-[0.72rem] uppercase tracking-[0.14em] text-muted hover:text-text">
            Remove
          </button>
        )}
      </div>
      <label
        htmlFor={id}
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files?.[0]; if (f) onFile(f) }}
        className={`relative mt-3 flex min-h-48 cursor-pointer flex-col items-center justify-center overflow-hidden rounded-sm border border-dashed p-3 text-center transition-colors focus-within:outline focus-within:outline-2 focus-within:outline-accent ${dragging ? 'border-accent bg-accent/5' : 'border-rule hover:border-accent'}`}
      >
        {slot.url ? (
          <>
            <img src={slot.url} alt={`Image ${copy.step}: ${slot.file?.name ?? ''}`} className="max-h-64 w-full rounded-sm object-contain" />
            {slot.measuring && <span aria-hidden="true" className="scan-sweep pointer-events-none absolute inset-x-0 top-0 h-16" />}
          </>
        ) : (
          <>
            <span aria-hidden="true" className="font-mono text-2xl text-accent">⇪</span>
            <span className="mt-2 font-mono text-[0.76rem] uppercase tracking-[0.14em]">Drop an image or click</span>
            <span className="mt-1 text-xs text-muted">PNG, JPEG or WebP · up to 15 MB</span>
          </>
        )}
        <input id={id} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label={`Choose image ${copy.step}, ${copy.title}`} onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = '' }} />
      </label>
      <ul aria-live="polite" className="mt-3 space-y-1 text-sm">
        {slot.measuring && <li className="font-mono text-muted">Measuring from the pixels…</li>}
        {slot.error && <li role="alert" className="text-large">▲ {slot.error}</li>}
        {m && m.found > 0 && (
          <li>
            <span className="text-within">✓</span> {m.views.filter((v) => v.vertebrae.length).map((v) => v.kind).join(' and ')} view{m.views.filter((v) => v.vertebrae.length).length > 1 ? 's' : ''} measured · <span className="font-mono tabular-nums">{m.found}</span> of {expected} values
          </li>
        )}
        {m && m.found === 0 && !slot.error && (
          <li className="text-muted">
            No spine pictures could be measured in this image{aiOn ? '; its written details are read instead' : ''}.
            {m.issues.map((t) => <span key={t} className="block text-xs text-review">◐ {t}</span>)}
          </li>
        )}
        {slot.ctxState === 'reading' && <li className="font-mono text-muted">AI is reading the written details…</li>}
        {slot.ctxState === 'done' && slot.context && (
          <li>
            {slot.context.is_spine ? <span className="text-within">✓</span> : <span className="text-review">◐</span>} {slot.context.is_spine ? `Read ${Object.keys(slot.context.person).length} details` : 'This does not look like a spine document'}
            {slot.context.measurements && Object.keys(slot.context.measurements).length > 0 && ` and ${Object.keys(slot.context.measurements).length} printed values`}
          </li>
        )}
        {slot.ctxState === 'failed' && <li className="text-review">◐ {slot.ctxError}</li>}
        {!slot.file && !slot.error && !aiOn && index === 1 && <li className="text-xs text-muted">AI reading is off, so a report's text will not be read; enter details by hand below.</li>}
      </ul>
    </div>
  )
}
