import type { ScanViewResult } from '../../../api/client'

/** What the results page needs to draw the uploaded scan again with its decision colours. Memory only. */
export interface ScanEvidence {
  images: { name: string; url: string; width: number; height: number; views: ScanViewResult[] }[]
  measurements: Record<string, number>
}
