import type { Page, Response } from 'playwright-core'
import { identify, classifyHttp, parseCenturyAsia, type Screening, type Grid } from './core'

export type VisibleCenturyScreening = {
  card: number
  row: number
  timeIndex: number
  dateLabel: string
  hallNumber: number
  time: string
}

/** Observed 2026-11-26 on the public Nangang booking timetable.
 * Read only the visible date, hall and time controls. Do not infer a preview URL.
 */
export async function visibleCenturyScreenings(page: Page): Promise<VisibleCenturyScreening[]> {
  const cards = page.locator('.row-right.row-6:visible')
  await cards
    .first()
    .locator('.booktime.active:visible')
    .waitFor({ state: 'visible', timeout: 10000 })
  return cards.evaluateAll((elements) => {
    return elements.flatMap((card, cardIndex) => {
      const active = card.querySelector('.booktime.active')
      const dateLabel = (active as HTMLElement | null)?.innerText.trim().split(/\s+/)[0] ?? ''
      if (!/^\d{2}\.\d{2}$/.test(dateLabel)) return []
      return Array.from(card.querySelectorAll('.hallandtime'))
        .filter(
          (node) =>
            (node as HTMLElement).getClientRects().length > 0 &&
            getComputedStyle(node).visibility !== 'hidden',
        )
        .flatMap((row, rowIndex) => {
          const label = (row.querySelector('.hall') as HTMLElement | null)?.innerText.trim() ?? ''
          const hall = /^(\d+)廳(?:｜|$)/.exec(label)
          if (!hall) return []
          return Array.from(row.querySelectorAll('.time'))
            .filter(
              (node) =>
                (node as HTMLElement).getClientRects().length > 0 &&
                getComputedStyle(node).visibility !== 'hidden',
            )
            .flatMap((time, timeIndex) => {
              const text = (time as HTMLElement).innerText.trim()
              return /^([01]\d|2[0-3]):[0-5]\d$/.test(text)
                ? [
                    {
                      card: cardIndex,
                      row: rowIndex,
                      timeIndex,
                      dateLabel,
                      hallNumber: Number(hall[1]),
                      time: text,
                    },
                  ]
                : []
            })
        })
    })
  })
}

/** Select a public screening and click the explicit read-only preview, not the booking action.
 * Return only an observed successful GET preview response with matching visible identity.
 * Never manufacture the URL, read the raw body here, click a seat or follow a login.
 */
async function matchingCenturyResponse(
  page: Page,
  candidate: VisibleCenturyScreening,
  expectedCinema: string,
): Promise<Response> {
  const live = await visibleCenturyScreenings(page)
  if (!live.some((item) => JSON.stringify(item) === JSON.stringify(candidate)))
    throw new Error('stale-visible-screening')
  const card = page.locator('.row-right.row-6:visible').nth(candidate.card)
  const time = card
    .locator('.hallandtime:visible')
    .nth(candidate.row)
    .locator('.time:visible')
    .nth(candidate.timeIndex)
  const preview = card.getByText('場次座位預覽', { exact: true }).filter({ visible: true })
  if ((await preview.count()) !== 1) throw new Error('ambiguous-preview-control')
  // Some timetables preload the read-only preview on screening selection.
  // Register before either action so an early response cannot be lost.
  const response = await Promise.all([
    page.context().waitForEvent('response', {
      predicate: (response) => {
        if (response.request().method() !== 'GET') return false
        try {
          const observed = identify(response.url())
          return (
            observed.brand === 'centuryasia' &&
            observed.cinemaSlug === expectedCinema &&
            observed.hallNumber === candidate.hallNumber &&
            observed.date.slice(5).replace('-', '.') === candidate.dateLabel &&
            observed.time.replace('-', ':') === candidate.time
          )
        } catch {
          return false
        }
      },
      timeout: 10000,
    }),
    (async () => {
      await time.click({ timeout: 5000 })
      await preview.click({ timeout: 5000 })
    })(),
  ]).then(([result]) => result)
  if (!response.ok()) throw new Error(classifyHttp(response.status()))
  return response
}

export async function observeCenturyPreview(
  page: Page,
  candidate: VisibleCenturyScreening,
  expectedCinema: string,
): Promise<Screening> {
  return identify((await matchingCenturyResponse(page, candidate, expectedCinema)).url())
}

/** Consume the exact observed response once; keep only validated geometry.
 * The caller must establish source review before live collection.
 */
export async function observeCenturyGrid(
  page: Page,
  candidate: VisibleCenturyScreening,
  expectedCinema: string,
  capacity: number,
): Promise<{ screening: Screening; grid: Grid }> {
  const response = await matchingCenturyResponse(page, candidate, expectedCinema)
  if (!response.headers()['content-type']?.includes('application/json')) throw new Error('no-grid')
  return {
    screening: identify(response.url()),
    grid: parseCenturyAsia(await response.json(), capacity),
  }
}
