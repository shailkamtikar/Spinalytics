import type { AnalyzeRequest, Catalog, MeasuredImage, ReadContext } from '../../../api/client'
import { fieldIssue } from '../manual/useManualForm'

export const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp']
export const MAX_INPUT_BYTES = 15 * 1024 * 1024
const MAX_SEND_BYTES = 3.9 * 1024 * 1024
const MAX_SIDE = 3200

/** Plain-language problem with a chosen file, or null when it can be read. */
export function checkImage(file: { type: string; size: number }): string | null {
  if (!ACCEPTED.includes(file.type)) return 'Use a PNG, JPEG or WebP image. PDFs and other files are not supported here.'
  if (file.size > MAX_INPUT_BYTES) return 'That image is larger than 15 MB. Use a smaller export or a screenshot.'
  if (file.size === 0) return 'That file is empty.'
  return null
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
    r.onerror = () => reject(new Error('read failed'))
    r.readAsDataURL(blob)
  })
}

/** Natural size of an image file, so overlays can use the image's own pixel space. */
export async function imageSize(file: Blob): Promise<{ width: number; height: number }> {
  const bmp = await createImageBitmap(file)
  const size = { width: bmp.width, height: bmp.height }
  bmp.close()
  return size
}

/** Images go as they are unless they are very large; then they are scaled down in the browser so the upload stays light. */
export async function prepareImage(file: File): Promise<{ base64: string; width: number; height: number }> {
  const size = await imageSize(file)
  if (file.size <= MAX_SEND_BYTES && Math.max(size.width, size.height) <= MAX_SIDE) return { base64: await toBase64(file), ...size }
  const bmp = await createImageBitmap(file)
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * k)
  canvas.height = Math.round(bmp.height * k)
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  bmp.close()
  const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', 0.95))
  // the engine reports outlines in the pixels it was sent; the preview shows the original, so coordinates are scaled back
  return { base64: await toBase64(blob), ...size }
}

export const PERSON_LABELS: Record<string, string> = {
  age_years: 'age',
  sex_male: 'sex',
  height_cm: 'height',
  weight_kg: 'weight',
  bmi: 'BMI',
  bone_density_t_score: 'bone density',
  smoker: 'smoking',
  physical_activity_level: 'activity level',
  heavy_lifting_occupation: 'heavy lifting',
  family_history_spinal_condition: 'family history',
  prior_spinal_injury: 'past injury',
  prior_spinal_surgery: 'past surgery',
  osteoporosis_diagnosis: 'osteoporosis',
  back_pain_score_0_10: 'back pain',
  neck_pain_score_0_10: 'neck pain',
  limb_numbness_or_tingling: 'numbness',
}

/** Values the user typed always win; the report only fills fields that are still empty. Returns the new form and what was filled. */
export function mergePerson(form: Record<string, string>, fromReport: Record<string, number>): { next: Record<string, string>; filled: string[] } {
  const next = { ...form }
  const filled: string[] = []
  for (const [k, v] of Object.entries(fromReport)) {
    if ((next[k] ?? '').trim() === '') {
      next[k] = String(v)
      filled.push(PERSON_LABELS[k] ?? k)
    }
  }
  return { next, filled }
}

export interface SlotResult {
  measured: MeasuredImage | null
  context: ReadContext | null
}

export interface Combined {
  measurements: Record<string, number>
  measuredCount: number
  printedCount: number
  /** Both images contained measurable views: the first image's values were used. */
  overlap: number
}

/** The first image's measured values win; a later image only adds what is missing. Printed numbers (from the AI reader) fill only what no image measured. */
export function combine(slots: SlotResult[]): Combined {
  const out: Record<string, number> = {}
  let overlap = 0
  for (const s of slots) {
    for (const [k, v] of Object.entries(s.measured?.measurements ?? {})) {
      if (k in out) overlap += 1
      else out[k] = v
    }
  }
  const measuredCount = Object.keys(out).length
  let printedCount = 0
  for (const s of slots) {
    for (const [k, v] of Object.entries(s.context?.measurements ?? {})) {
      if (!(k in out)) {
        out[k] = v
        printedCount += 1
      }
    }
  }
  return { measurements: out, measuredCount, printedCount, overlap }
}

export function buildImageRequest(c: Combined, person: Record<string, string>, catalog: Catalog): { request: AnalyzeRequest; notes: string[]; blockers: string[] } {
  const feats = new Map(catalog.features.map((f) => [f.column, f]))
  const out: Record<string, number> = {}
  const notes: string[] = []
  for (const [col, raw] of Object.entries(person)) {
    const f = feats.get(col)
    if (!f || raw.trim() === '') continue
    const issue = fieldIssue(raw, f)
    if (issue?.kind === 'error') continue
    if (issue?.kind === 'warning') notes.push(`${col.replace(/_/g, ' ')}: ${issue.message}`)
    out[col] = Number(raw)
  }
  // BMI is worked out only when both inputs are given and BMI itself was not.
  if (out.bmi === undefined && out.height_cm && out.weight_kg) {
    const bmi = Math.round((out.weight_kg / (out.height_cm / 100) ** 2) * 10) / 10
    if (bmi >= 10 && bmi <= 70) out.bmi = bmi
  }
  const parts = [`${c.measuredCount} values were measured from the picture pixels`]
  if (c.printedCount) parts.push(`${c.printedCount} were read from printed numbers`)
  notes.unshift(`${parts.join(' and ')}. Anything not measurable stays empty and nothing is filled in.`)
  if (c.overlap) notes.push('Both images showed measurable spine views; the first image was used for the overlap.')
  return { request: { source: 'image', units: { length: 'mm', angle: 'deg' }, person: out, measurements: c.measurements } as AnalyzeRequest, notes, blockers: [] }
}
