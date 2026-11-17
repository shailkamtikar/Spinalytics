import { describe, expect, it } from 'vitest'
import type { Catalog, ExtractedImage } from '../../../api/client'
import { buildImageRequest, checkImage, mergePerson } from './imageUtils'

const catalog = {
  features: [
    { column: 'height_cm', target_type: 'person', unit: 'cm', min_supported: 120, max_supported: 220 },
    { column: 'weight_kg', target_type: 'person', unit: 'kg', min_supported: 30, max_supported: 250 },
    { column: 'bmi', target_type: 'person', unit: 'kg/m2', min_supported: 10, max_supported: 70 },
    { column: 'heavy_lifting_occupation', target_type: 'person', unit: '0/1', min_supported: 0, max_supported: 1 },
  ],
} as unknown as Catalog
const extracted: ExtractedImage = { is_spine: true, kind: 'report', summary: '', measurements: { L3_vertebral_body_width_mm: 46 }, person: {}, found: 1, ignored: 0 }

describe('image input', () => {
  it('rejects files that are not images or are too big', () => {
    expect(checkImage({ type: 'application/pdf', size: 10 })).toMatch(/PNG, JPEG or WebP/)
    expect(checkImage({ type: 'image/png', size: 16 * 1024 * 1024 })).toMatch(/15 MB/)
    expect(checkImage({ type: 'image/png', size: 1000 })).toBeNull()
  })

  it('lets typed values win over values read from the image', () => {
    const { next, filled } = mergePerson({ height_cm: '170' }, { height_cm: 181.7, weight_kg: 80.2 })
    expect(next).toEqual({ height_cm: '170', weight_kg: '80.2' })
    expect(filled).toEqual(['weight'])
  })

  it('builds an image request with the context fields and a computed BMI', () => {
    const { request, notes } = buildImageRequest(extracted, { height_cm: '180', weight_kg: '81', heavy_lifting_occupation: '1' }, catalog)
    expect(request.source).toBe('image')
    expect(request.person).toEqual({ height_cm: 180, weight_kg: 81, heavy_lifting_occupation: 1, bmi: 25 })
    expect(request.measurements).toEqual({ L3_vertebral_body_width_mm: 46 })
    expect(notes[0]).toMatch(/1 values were read/)
  })

  it('never invents a BMI when one input is missing', () => {
    expect(buildImageRequest(extracted, { height_cm: '180' }, catalog).request.person).toEqual({ height_cm: 180 })
  })
})
