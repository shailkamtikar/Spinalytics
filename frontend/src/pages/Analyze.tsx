import { motion } from 'motion/react'
import { useCallback, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import type { AnalyzeRequest, SampleCase } from '../api/client'
import { ErrorPanel } from '../components/feedback/Feedback'
import { EASE, RevealWords } from '../components/fx'
import { Label } from '../components/ui'
import { CsvUpload } from '../features/input/csv/CsvUpload'
import type { ScanEvidence } from '../features/input/image/evidence'
import { ImageWorkbench } from '../features/input/image/ImageWorkbench'
import { ManualForm } from '../features/input/manual/ManualForm'
import { useCatalog } from '../features/input/requestUtils'
import { ReviewPanel } from '../features/input/ReviewPanel'
import { SampleCasePicker } from '../features/input/SampleCasePicker'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useAnalysisStore } from '../state/analysisStore'

type Tab = 'sample' | 'csv' | 'image' | 'manual'
const TABS: { id: Tab; label: string }[] = [
  { id: 'sample', label: 'Sample case' },
  { id: 'csv', label: 'CSV upload' },
  { id: 'image', label: 'Scan and report' },
  { id: 'manual', label: 'Manual entry' },
]

interface Pending {
  request: AnalyzeRequest
  notes: string[]
  blockers: string[]
  evidence?: ScanEvidence
}

export default function Analyze() {
  const notice = (useLocation().state as { notice?: string } | null)?.notice
  useDocumentTitle('Analyse')
  const navigate = useNavigate()
  const { catalog, error: catalogError, retry } = useCatalog()
  const run = useAnalysisStore((s) => s.run)
  const error = useAnalysisStore((s) => s.error)
  const status = useAnalysisStore((s) => s.status)
  const [tab, setTab] = useState<Tab>('sample')
  const [pending, setPending] = useState<Pending | null>(null)

  const onCsv = useCallback((request: AnalyzeRequest | null, notes: string[]) => setPending(request ? { request, notes, blockers: [] } : null), [])
  const onImage = useCallback((request: AnalyzeRequest | null, notes: string[], blockers: string[], evidence?: ScanEvidence) => setPending(request ? { request, notes, blockers, evidence } : null), [])
  const onManual = useCallback((request: AnalyzeRequest, notes: string[], blockers: string[]) => setPending({ request, notes, blockers }), [])
  const onSample = useCallback((c: SampleCase) => setPending({ request: c.request, notes: c.incomplete_note ? [c.incomplete_note] : [], blockers: [] }), [])

  const switchTab = (t: Tab) => {
    setTab(t)
    setPending(null)
  }
  const submitted = useRef(false)
  const analyse = async () => {
    if (!pending || submitted.current) return // a second click before the page changes must not send again
    submitted.current = true
    if (await run(pending.request, pending.evidence)) navigate('/results')
    else submitted.current = false
  }

  return (
    <div className="mx-auto max-w-[1280px] px-6 py-14 lg:px-10">
      <Label>Step 1 of 2 · Input</Label>
      <h1 className="mt-4 text-5xl">
        <RevealWords parts={[{ text: 'Bring in a' }, { text: 'spine', accent: true }, { text: '.' }]} />
      </h1>
      <p className="mt-4 max-w-prose text-muted">Choose how to provide measurements: a sample case, a CSV, images of a spine MRI and a clinical report, or manual entry. Every route ends in the same review step before anything is analysed.</p>
      {notice && (
        <p role="status" className="mt-4 text-sm text-review">
          ◐ {notice}
        </p>
      )}

      <div role="tablist" aria-label="Input method" className="mt-10 flex gap-1 overflow-x-auto border-b border-rule sm:gap-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            onClick={() => switchTab(t.id)}
            className={`press relative -mb-px shrink-0 px-2.5 py-2.5 font-mono text-[0.7rem] uppercase tracking-[0.1em] transition-colors sm:px-4 sm:text-[0.78rem] sm:tracking-[0.14em] ${tab === t.id ? 'text-text' : 'text-muted hover:text-text'}`}
          >
            {t.label}
            {tab === t.id && <motion.span layoutId="input-tab" className="absolute inset-x-0 -bottom-px h-0.5 bg-accent" transition={{ duration: 0.35, ease: EASE }} />}
          </button>
        ))}
      </div>

      <motion.div key={tab} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: EASE }} role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="mt-8">
        {tab === 'sample' && <SampleCasePicker onPick={onSample} />}
        {tab !== 'sample' && catalogError && <ErrorPanel error={catalogError as never} onRetry={retry} />}
        {tab !== 'sample' && !catalog && !catalogError && <p role="status" className="font-mono text-sm text-muted">Loading the measurement catalog…</p>}
        {tab === 'csv' && catalog && <CsvUpload catalog={catalog} onChange={onCsv} />}
        {tab === 'image' && catalog && <ImageWorkbench catalog={catalog} onChange={onImage} />}
        {tab === 'manual' && catalog && <ManualForm catalog={catalog} onChange={onManual} />}
      </motion.div>

      {catalog && pending && <ReviewPanel request={pending.request} catalog={catalog} notes={pending.notes} blockers={pending.blockers} onAnalyse={analyse} />}
      {!catalog && tab === 'sample' && pending && <p className="mt-6 font-mono text-sm text-muted">Preparing the review…</p>}
      {status === 'error' && error && (
        <div className="mt-6">
          <ErrorPanel error={error} onRetry={pending ? analyse : undefined} />
        </div>
      )}
    </div>
  )
}
