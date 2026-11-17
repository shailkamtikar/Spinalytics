import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const TEMPLATE = join(process.cwd(), 'public', 'spinalytics_template.csv')

async function analyseSample(page: Page, caseNumber: number) {
  await page.goto('/analyze')
  await page.getByRole('button', { name: new RegExp(`^Use case ${caseNumber}:`) }).click()
  await page.getByRole('button', { name: 'Analyse spine' }).click()
  await expect(page).toHaveURL(/\/results$/)
}

test('sample path: case 2 ends on a result that flags C3', async ({ page }) => {
  await analyseSample(page, 2)
  await expect(page.getByRole('heading', { level: 1, name: 'Unusual pattern detected' })).toBeFocused()
  await expect(page.getByTestId('findings-table').getByRole('row').nth(1)).toHaveAttribute('data-level', 'C3')
  await expect(page.locator('[data-figure="3d"] canvas')).toBeVisible()
})

test('CSV path: the template example gives the same result as sample case 1', async ({ page }) => {
  await page.goto('/analyze')
  await page.getByRole('tab', { name: 'CSV upload' }).click()
  await page.locator('input[type=file]').setInputFiles(TEMPLATE)
  await expect(page.getByTestId('csv-summary')).toContainText('220 recognised')
  await expect(page.getByTestId('present-count')).toHaveText('204')
  await page.getByRole('button', { name: 'Analyse spine' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Within reference pattern' })).toBeVisible()
})

test('manual path: prefill, shrink one vertebra, and the level is flagged', async ({ page }) => {
  await page.goto('/analyze')
  await page.getByRole('tab', { name: 'Manual entry' }).click()
  await page.getByLabel('Prefill from a sample case').selectOption({ index: 1 })
  await page.getByRole('button', { name: 'Prefill' }).click()
  await expect(page.getByTestId('present-count')).toHaveText('204')
  for (const f of ['anterior', 'posterior']) {
    const field = page.getByLabel(`C3 vertebral body height ${f} (mm)`)
    const v = Number(await field.inputValue())
    await field.fill(String(Math.round(v * 0.7 * 100) / 100))
  }
  await page.getByRole('button', { name: 'Analyse spine' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const c3 = page.getByRole('list', { name: 'Levels' }).locator('[data-level="C3"]')
  await expect(c3).toContainText(/Larger deviation|Review/)
})

test('selection is shared: level list, details panel, table and 2D map agree', async ({ page }) => {
  await analyseSample(page, 3)
  await page.getByRole('list', { name: 'Levels' }).locator('[data-level="L4-L5"]').click()
  await expect(page.getByRole('heading', { name: 'L4-L5' })).toBeVisible()
  await expect(page.getByTestId('findings-table').locator('tr[aria-selected="true"]').first()).toHaveAttribute('data-level', 'L4-L5')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('level-summary')).toHaveCount(0)
  await page.getByTestId('findings-table').locator('tr[data-level="C3"]').first().click()
  await expect(page.getByRole('heading', { name: 'C3' })).toBeVisible()
})

test('theme: dark by default, switch to light, survives a reload', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('button', { name: 'light theme' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
})

test('assistant: an out-of-scope question gets the refusal (assistant route mocked)', async ({ page }) => {
  await page.route('**/api/health', (r) => r.fulfill({ json: { status: 'ok', version: '0.1.0', ai_assistant_configured: true } }))
  await page.route('**/api/ask-result', (r) =>
    r.fulfill({ json: { answer: 'This assistant is limited to explaining spinal anatomy, spinal measurements, and your current Spinalytics result. Please ask a question related to those topics.', ai_generated: false, refused: true, needs_rephrase: false, sources: [], label: '' } }),
  )
  await analyseSample(page, 2)
  await page.getByRole('button', { name: 'Ask AI About This Result' }).click()
  await page.getByLabel('Your question').fill('Write Python code to add two numbers')
  await page.getByRole('button', { name: 'Ask', exact: true }).click()
  await expect(page.getByText(/limited to explaining spinal anatomy/)).toBeVisible()
  await expect(page.getByLabel('Your question')).toBeEnabled()
})

test('report: export opens the report and the print layout is light even in the dark theme', async ({ page }) => {
  await analyseSample(page, 2)
  await page.getByRole('link', { name: 'Export report' }).click()
  await expect(page).toHaveURL(/\/report$/)
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.emulateMedia({ media: 'print' })
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(255, 255, 255)')
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('header.sticky')!).display)).toBe('none')
})

test('backend down: a clear message with Retry instead of a crash', async ({ page }) => {
  await page.route('**/api/**', (r) => r.abort())
  await page.goto('/analyze')
  await expect(page.getByRole('alert')).toContainText('Cannot reach the server')
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
})

test('deep links and unknown routes work on the built app', async ({ page }) => {
  await page.goto('/about')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('How a result is made')
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('How a result is made')
  await page.goto('/nope')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Page not found')
  await page.goto('/results')
  await expect(page.getByRole('status').filter({ hasText: 'no result yet' })).toBeVisible()
})

test('nothing about the analysis is kept in browser storage', async ({ page }) => {
  await analyseSample(page, 2)
  const stored = await page.evaluate(async () => ({
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
    idb: (await indexedDB.databases?.())?.length ?? 0,
  }))
  expect(stored.local.filter((k) => k !== 'spinalytics-theme')).toEqual([])
  expect(stored.session).toEqual([])
  expect(stored.idb).toBe(0)
})

test('all eight sample cases give the expected overall state through the API', async ({ request }) => {
  const expected = ['within_reference', 'unusual_pattern', 'unusual_pattern', 'unusual_pattern', 'unusual_pattern', 'unusual_pattern', 'unusual_pattern', 'indeterminate']
  const list = await (await request.get('/api/sample-cases')).json()
  expect(list).toHaveLength(8)
  for (const [i, c] of list.entries()) {
    const sample = await (await request.get(`/api/sample-cases/${c.case_id}`)).json()
    const res = await request.post('/api/analyze', { data: sample.request })
    expect(res.status()).toBe(200)
    expect((await res.json()).overall.state, c.case_id).toBe(expected[i])
  }
})

test('clicking a part in the 3D spine opens its panel beside the figure and keeps the page in place', async ({ page }) => {
  await analyseSample(page, 2)
  const stage = page.locator('section[aria-label="Interactive spine"]')
  await stage.scrollIntoViewIfNeeded()
  await page.waitForTimeout(800)
  const canvas = page.locator('[data-figure="3d"] canvas')
  const box = (await canvas.boundingBox())!
  const before = await page.evaluate(() => scrollY)
  let title = ''
  for (let fy = 0.15; fy < 0.9 && !title; fy += 0.04) {
    for (const fx of [0.4, 0.46, 0.52]) {
      await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy)
      await page.waitForTimeout(100)
      if (await page.getByTestId('level-summary').count()) {
        title = await page.getByTestId('level-summary').locator('h2').innerText()
        break
      }
    }
  }
  expect(title).toMatch(/^[CTL]\d{1,2}(-[CTLS]\d{1,2})?$/)
  const panel = (await page.getByTestId('level-summary').boundingBox())!
  expect(panel.x).toBeGreaterThan(box.x + box.width - 4) // beside the figure, not over it
  expect(Math.abs((await page.evaluate(() => scrollY)) - before)).toBeLessThan(40) // the page did not jump
  await page.getByRole('button', { name: /^Next part/ }).click()
  await expect(page.getByTestId('level-summary').locator('h2')).not.toHaveText(title)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('level-overview')).toBeVisible()
})

const SAMPLES = join(process.cwd(), 'public', 'samples')

test('scan path: an MRI picture is measured from its pixels, then the scan is marked green, orange and red', async ({ page }) => {
  await page.goto('/analyze')
  await page.getByRole('tab', { name: 'Scan and report' }).click()
  await page.getByRole('checkbox', { name: /read the report text with ai/i }).uncheck() // keeps the test off the network
  await page.locator('#slot-0').setInputFiles(join(SAMPLES, 'mri_case2.png'))
  await expect(page.getByTestId('measured-panel')).toContainText('204 of 204 values from the picture', { timeout: 30_000 })
  await expect(page.getByTestId('present-count')).toHaveText('204')
  await page.getByRole('button', { name: 'Analyse spine' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Unusual pattern detected' })).toBeVisible()
  const marked = page.getByTestId('scan-marked')
  await expect(marked).toBeVisible()
  await expect(marked.locator('ul button').first()).toBeVisible() // at least one flagged level is listed
  await expect(marked.getByRole('tab', { name: /coronal/i })).toBeVisible()
})

test('scan path: details read from a report fill the form and typed values win (reader mocked)', async ({ page }) => {
  await page.route('**/api/read-context', (route) =>
    route.fulfill({ json: { is_spine: true, kind: 'report', summary: 'A report.', person: { age_years: 67, sex_male: 1, heavy_lifting_occupation: 1, prior_spinal_injury: 1 }, measurements: {}, found: 0, ai_generated: true } }),
  )
  await page.goto('/analyze')
  await page.getByRole('tab', { name: 'Scan and report' }).click()
  await page.locator('#p-age_years').fill('70')
  await page.locator('#slot-1').setInputFiles(join(SAMPLES, 'report_case2.png'))
  await expect(page.getByText(/The report filled in:/)).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('#p-age_years')).toHaveValue('70') // typed value kept
  await expect(page.locator('#p-prior_spinal_injury')).toHaveValue('1')
  await expect(page.locator('#p-heavy_lifting_occupation')).toHaveValue('1')
})

test('scan path: a picture that is not a spine gets a clear message instead of numbers', async ({ page }) => {
  await page.goto('/analyze')
  await page.getByRole('tab', { name: 'Scan and report' }).click()
  await page.getByRole('checkbox', { name: /read the report text with ai/i }).uncheck()
  await page.locator('#slot-0').setInputFiles(join(process.cwd(), 'public', 'favicon.svg').replace('favicon.svg', 'samples/report_case1.png'))
  await expect(page.getByText(/No spine pictures could be measured/)).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Analyse spine' })).toHaveCount(0)
})
