import { chromium, type Browser, type Page } from 'playwright-core'
import { identify, classifyHttp, parseBroadwayRows, type BroadwayRow, type Screening } from './core'

/** Browser is always a fresh ephemeral context; no member or shared browser profile. */
export async function withPublicBrowser<T>(origin: string, task: (page: Page) => Promise<T>) {
  if (!['https://www.broadway-cineplex.com.tw', 'https://www.centuryasia.com.tw'].includes(origin))
    throw new Error('unapproved-origin')
  let browser: Browser | undefined
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true })
    const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false })
    await context.route('**/*', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (
        url.origin !== origin ||
        !['GET', 'HEAD'].includes(request.method()) ||
        /\/(?:login|member|payment|checkout|buy-ticket|reserve|seat-select)(?:[/.?]|$)/i.test(
          url.pathname,
        ) ||
        (request.isNavigationRequest() && request.redirectedFrom())
      ) {
        await route.abort()
        return
      }
      await route.continue()
    })
    return await task(await context.newPage())
  } finally {
    await browser?.close()
  }
}

/** Extract only visible links already exposed by the operator, never build a screening URL. */
export async function observedPreviewLinks(page: Page): Promise<string[]> {
  const urls = await page
    .locator('a[href]:visible')
    .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href))
  return [
    ...new Set(
      urls.flatMap((url) => {
        try {
          return [identify(url).url]
        } catch {
          return []
        }
      }),
    ),
  ]
}

/**
 * Selector contract must come from an observed public DOM, not capacity guesses.
 * Only facts are returned; class names, HTML and live availability are not retained.
 */
export type BroadwayDomContract = {
  row: string
  cell: string
  seat: string
  wheelchair: string
  gap: string
}

export async function readBroadwayRows(
  page: Page,
  contract: BroadwayDomContract,
): Promise<BroadwayRow[]> {
  await page.locator(contract.row).first().waitFor({ state: 'visible', timeout: 10000 })
  return page.locator(contract.row).evaluateAll(
    (rows, selectors) =>
      rows.map((row) => {
        const cells = Array.from(row.querySelectorAll(selectors.cell))
        return {
          left: cells[0]?.textContent?.trim() ?? '',
          right: cells[cells.length - 1]?.textContent?.trim() ?? '',
          cells: cells.slice(1, -1).map((cell) => {
            const matches = [
              ['wheelchair', selectors.wheelchair],
              ['seat', selectors.seat],
              ['gap', selectors.gap],
            ].filter(([, selector]) => cell.matches(selector) || cell.querySelector(selector))
            if (matches.length !== 1) return { kind: 'unknown' }
            const kind = matches[0][0]
            return kind === 'seat' ? { kind, label: cell.textContent?.trim() ?? '' } : { kind }
          }),
        }
      }),
    contract,
  )
}

/** Navigate only to a previously observed public preview, never to booking controls. */
export async function collectBroadwayGrid(
  page: Page,
  screening: Screening,
  capacity: number,
  contract: BroadwayDomContract,
) {
  const confirmed = identify(screening.url)
  if (confirmed.brand !== 'broadway' || confirmed.url !== screening.url)
    throw new Error('unapproved-url')
  const response = await page.goto(confirmed.url, { waitUntil: 'domcontentloaded', timeout: 15000 })
  if (!response) throw new Error('no-grid')
  if (!response.ok()) throw new Error(classifyHttp(response.status()))
  if (page.url() !== confirmed.url) throw new Error('forbidden')
  return parseBroadwayRows(await readBroadwayRows(page, contract), capacity)
}
