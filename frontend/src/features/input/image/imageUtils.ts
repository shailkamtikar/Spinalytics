import type { AnalyzeRequest, Catalog, ExtractedImage } from '../../../api/client'
import { fieldIssue } from '../manual/useManualForm'

export const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp']
export const MAX_INPUT_BYTES = 15 * 1024 * 1024
const MAX_SEND_BYTES = 3.5 * 1024 * 1024
const MAX_SIDE = 2600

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

/** Small images go as they are; large ones are scaled down in the browser first so the upload stays light. */
export async function prepareImage(file: File): Promise<string> {
  if (file.size <= MAX_SEND_BYTES) {
    try {
      const bmp = await createImageBitmap(file)
      const ok = Math.max(bmp.width, bmp.height) <= MAX_SIDE
      bmp.close()
      if (ok) return toBase64(file)
    } catch {
      return toBase64(file)
    }
  }
  const bmp = await createImageBitmap(file)
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * k)
  canvas.height = Math.round(bmp.height * k)
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  bmp.close()
  const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', 0.92))
  return toBase64(blob)
}

export const PERSON_LABELS: Record<string, string> = {
  age_years: 'age',
  sex_male: 'sex',
  height_cm: 'height',
  weight_kg: 'weight',
  bmi: 'BMI',
  bone_density_t_score: 'bone density',
}

/** Values the user typed always win; the image only fills fields that are still empty. Returns the new form and what was filled. */
export function mergePerson(form: Record<string, string>, fromImage: Record<string, number>): { next: Record<string, string>; filled: string[] } {
  const next = { ...form }
  const filled: string[] = []
  for (const [k, v] of Object.entries(fromImage)) {
    if ((next[k] ?? '').trim() === '') {
      next[k] = String(v)
      filled.push(PERSON_LABELS[k] ?? k)
    }
  }
  return { next, filled }
}

export function buildImageRequest(extracted: ExtractedImage, person: Record<string, string>, catalog: Catalog): { request: AnalyzeRequest; notes: string[]; blockers: string[] } {
  const feats = new Map(catalog.features.map((f) => [f.column, f]))
  const out: Record<string, number> = {}
  const notes: string[] = []
  for (const [c, raw] of Object.entries(person)) {
    const f = feats.get(c)
    if (!f || raw.trim() === '') continue
    const issue = fieldIssue(raw, f)
    if (issue?.kind === 'error') continue
    if (issue?.kind === 'warning') notes.push(`${c.replace(/_/g, ' ')}: ${issue.message}`)
    out[c] = Number(raw)
  }
  // BMI is worked out only when both inputs are given and BMI itself was not.
  if (out.bmi === undefined && out.height_cm && out.weight_kg) {
    const bmi = Math.round((out.weight_kg / (out.height_cm / 100) ** 2) * 10) / 10
    if (bmi >= 10 && bmi <= 70) out.bmi = bmi
  }
  notes.unshift(`${extracted.found} values were read from the image. Anything not printed on it stays empty and nothing is filled in.`)
  return { request: { source: 'image', units: { length: 'mm', angle: 'deg' }, person: out, measurements: extracted.measurements } as AnalyzeRequest, notes, blockers: [] }
}
