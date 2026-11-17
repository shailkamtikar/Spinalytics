import { describe, expect, it } from 'vitest'
import type { Catalog, MeasuredImage, ReadContext } from '../../../api/client'
import { buildImageRequest, checkImage, combine, mergePerson } from './imageUtils'

const catalog = {
  features: [
    { column: 'height_cm', target_type: 'person', unit: 'cm', min_supported: 120, max_supported: 220 },
    { column: 'weight_kg', target_type: 'person', unit: 'kg', min_supported: 30, max_supported: 250 },
    { column: 'bmi', target_type: 'person', unit: 'kg/m2', min_supported: 10, max_supported: 70 },
    { column: 'heavy_lifting_occupation', target_type: 'person', unit: '0/1', min_supported: 0, max_supported: 1 },
  ],
} as unknown as Catalog
const measured = (m: Record<string, number>): MeasuredImage => ({ width: 10, height: 10, views: [], measurements: m, found: Object.keys(m).length, issues: [], elapsed_ms: 1 })
const context = (m: Record<string, number>, person: Record<string, number> = {}): ReadContext => ({ is_spine: true, kind: 'report', summary: '', person, measurements: m, found: Object.keys(m).length })

describe('image input', () => {
  it('rejects files that are not images or are too big', () => {
    expect(checkImage({ type: 'application/pdf', size: 10 })).toMatch(/PNG, JPEG or WebP/)
    expect(checkImage({ type: 'image/png', size: 16 * 1024 * 1024 })).toMatch(/15 MB/)
    expect(checkImage({ type: 'image/png', size: 1000 })).toBeNull()
  })

  it('lets typed values win over values read from the report', () => {
    const { next, filled } = mergePerson({ height_cm: '170' }, { height_cm: 181.7, weight_kg: 80.2, smoker: 0 })
    expect(next).toEqual({ height_cm: '170', weight_kg: '80.2', smoker: '0' })
    expect(filled).toEqual(['weight', 'smoking'])
  })

  it('uses the first image for overlapping values and adds what only the second one measured', () => {
    const c = combine([{ measured: measured({ a: 1, b: 2 }), context: null }, { measured: measured({ b: 9, c: 3 }), context: null }])
    expect(c.measurements).toEqual({ a: 1, b: 2, c: 3 })
    expect(c.overlap).toBe(1)
    expect(c.measuredCount).toBe(3)
  })

  it('uses printed numbers only where no image measured the value', () => {
    const c = combine([{ measured: measured({ a: 1 }), context: context({ a: 5, z: 7 }) }])
    expect(c.measurements).toEqual({ a: 1, z: 7 })
    expect(c.printedCount).toBe(1)
  })

  it('builds an image request with the context fields and a computed BMI', () => {
    const c = combine([{ measured: measured({ L3_vertebral_body_width_mm: 46 }), context: null }])
    const { request, notes } = buildImageRequest(c, { height_cm: '180', weight_kg: '81', heavy_lifting_occupation: '1' }, catalog)
    expect(request.source).toBe('image')
    expect(request.person).toEqual({ height_cm: 180, weight_kg: 81, heavy_lifting_occupation: 1, bmi: 25 })
    expect(request.measurements).toEqual({ L3_vertebral_body_width_mm: 46 })
    expect(notes[0]).toMatch(/1 values were measured from the picture pixels/)
  })

  it('never invents a BMI when one input is missing', () => {
    const c = combine([{ measured: measured({ a: 1 }), context: null }])
    expect(buildImageRequest(c, { height_cm: '180' }, catalog).request.person).toEqual({ height_cm: 180 })
  })
})
