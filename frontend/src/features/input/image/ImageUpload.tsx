import { motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { extractImage, type AnalyzeRequest, type Catalog, type ExtractedImage } from '../../../api/client'
import { ApiError } from '../../../api/errors'
import { EASE } from '../../../components/fx'
import { Button, Label } from '../../../components/ui'
import { PersonSection } from '../manual/ManualForm'
import { personFeatures } from '../requestUtils'
import { buildImageRequest, checkImage, mergePerson, prepareImage } from './imageUtils'

interface Props {
  catalog: Catalog
  onChange: (request: AnalyzeRequest | null, notes: string[], blockers: string[]) => void
}

const SAMPLES = [
  { file: 'spine_report_case1.png', label: 'Synthetic report A', hint: 'typical-looking values' },
  { file: 'spine_report_case2.png', label: 'Synthetic report B', hint: 'one vertebra stands out' },
  { file: 'spine_mri_case1.png', label: 'Synthetic MRI A', hint: 'sagittal view with overlay' },
  { file: 'spine_mri_case2.png', label: 'Synthetic MRI B', hint: 'sagittal view with overlay' },
]

type Phase = 'idle' | 'ready' | 'reading' | 'done' | 'failed'

/** Image in, values out. The image is sent only when the user presses Read, and the result still goes through the review step. */
export function ImageUpload({ catalog, onChange }: Props) {
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [problem, setProblem] = useState<string | null>(null)
  const [extracted, setExtracted] = useState<ExtractedImage | null>(null)
  const [person, setPerson] = useState<Record<string, string>>({})
  const [filled, setFilled] = useState<string[]>([])
  const [dragging, setDragging] = useState(false)
  const reading = useRef(false)

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  const built = useMemo(() => (extracted ? buildImageRequest(extracted, person, catalog) : null), [extracted, person, catalog])
  useEffect(() => {
    onChange(built?.request ?? null, built?.notes ?? [], built?.blockers ?? [])
  }, [built, onChange])

  const choose = (f: File | undefined | null) => {
    if (!f) return
    const bad = checkImage(f)
    setExtracted(null)
    setFilled([])
    if (bad) {
      setProblem(bad)
      setFile(null)
      setPreview(null)
      setPhase('idle')
      return
    }
    setProblem(null)
    setFile(f)
    setPreview(URL.createObjectURL(f))
    setPhase('ready')
  }

  const trySample = async (name: string) => {
    try {
      const blob = await (await fetch(`/samples/${name}`)).blob()
      choose(new File([blob], name, { type: 'image/png' }))
    } catch {
      setProblem('The sample image could not be loaded.')
    }
  }

  const read = async () => {
    if (!file || reading.current) return
    reading.current = true
    setPhase('reading')
    setProblem(null)
    try {
      const data = await extractImage(await prepareImage(file))
      if (!data.is_spine) {
        setProblem('This does not look like a spine MRI or a spine report, so nothing was filled in. Try another image, or use the manual or CSV route.')
        setPhase('failed')
      } else if (data.found === 0) {
        setProblem('No measurement values could be read from this image. A report or an MRI screenshot that prints the numbers works best.')
        setPhase('failed')
      } else {
        const m = mergePerson(person, data.person)
        setPerson(m.next)
        setFilled(m.filled)
        setExtracted(data)
        setPhase('done')
      }
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : 'The image could not be read. Please try again.')
      setPhase('failed')
    } finally {
      reading.current = false
    }
  }

  const setPersonValue = (c: string, v: string) => setPerson((p) => ({ ...p, [c]: v }))

  return (
    <div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div>
          <label
            onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); choose(e.dataTransfer.files?.[0]) }}
            className={`flex min-h-56 cursor-pointer flex-col items-center justify-center rounded-sm border border-dashed p-6 text-center transition-colors focus-within:outline focus-within:outline-2 focus-within:outline-accent ${dragging ? 'border-accent bg-accent/5' : 'border-rule hover:border-accent'}`}
          >
            {preview ? (
              <img src={preview} alt="The chosen spine image" className="max-h-72 w-full rounded-sm object-contain" />
            ) : (
              <>
                <span aria-hidden="true" className="font-mono text-3xl text-accent">⇪</span>
                <span className="mt-3 font-mono text-[0.78rem] uppercase tracking-[0.14em]">Drop a spine MRI or report image</span>
                <span className="mt-1 text-sm text-muted">or click to choose · PNG, JPEG or WebP · up to 15 MB</span>
              </>
            )}
            <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="Choose a spine MRI or report image" onChange={(e) => choose(e.target.files?.[0])} />
          </label>
          {file && <p className="mt-2 font-mono text-sm text-muted">{file.name}</p>}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button type="button" onClick={read} disabled={!file || phase === 'reading'}>
              {phase === 'reading' ? 'Reading the image…' : phase === 'done' ? 'Read it again' : 'Read the image'}
            </Button>
            {phase === 'reading' && <span role="status" className="font-mono text-sm text-muted">This takes about 10 to 30 seconds.</span>}
          </div>
          <p className="mt-3 max-w-prose text-xs text-muted">
            Nothing is sent until you press the button. The image goes to Google Gemini only to read the numbers printed on it, and it is not stored. Do not use images that show a name or ID. The app copies printed values; it does not measure the picture itself.
          </p>

          <div className="mt-6">
            <Label>No image handy? Try a synthetic one</Label>
            <ul className="mt-2 grid gap-2 sm:grid-cols-2">
              {SAMPLES.map((s) => (
                <li key={s.file}>
                  <button type="button" onClick={() => trySample(s.file)} className="press flex w-full items-center gap-3 rounded-sm border border-rule p-2 text-left hover:border-accent">
                    <img src={`/samples/${s.file}`} alt="" loading="lazy" className="h-12 w-16 shrink-0 rounded-sm border border-rule object-cover" />
                    <span className="text-sm">
                      {s.label}
                      <span className="block text-xs text-muted">{s.hint}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div aria-live="polite">
          {problem && <p role="alert" className="text-large">▲ {problem}</p>}
          {extracted && (
            <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: EASE }} className="rounded-sm border border-rule p-4" data-testid="image-summary">
              <Label>Read from the image</Label>
              <p className="mt-2 text-sm">{extracted.summary}</p>
              <p className="mt-2 font-mono text-sm tabular-nums">
                {extracted.found} of {catalog.features.filter((f) => f.target_type !== 'person').length} measurements found
                {extracted.kind !== 'other' && <span className="text-muted"> · {extracted.kind === 'mri' ? 'MRI screenshot' : 'report'}</span>}
              </p>
              <button type="button" onClick={() => document.getElementById('review-title')?.scrollIntoView({ behavior: 'smooth', block: 'center' })} className="link-draw mt-3 font-mono text-[0.78rem] uppercase tracking-[0.14em] text-accent">
                Jump to the review ↓
              </button>
              {filled.length > 0 && <p className="mt-2 text-sm text-muted">Also filled in from the image: {filled.join(', ')}. You can change any of it below.</p>}
            </motion.div>
          )}
          {!extracted && !problem && <p className="text-sm text-muted">After the image is read, the values appear in the review step below. The details on this page add context the picture cannot show, such as lifting, past injury and pain.</p>}
        </div>
      </div>

      <PersonSection fields={personFeatures(catalog)} values={person} onChange={setPersonValue} />
    </div>
  )
}
