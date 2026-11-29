import { readFileSync, mkdirSync, openSync, closeSync, unlinkSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { publishedNamedHallsForCinema } from '../../src/features/cinemas/other-chain-facts'
import archive from '../../src/features/cinemas/data/broadway-public-grids-2026-11-24.json'
import {
  collectBroadwayGrid,
  observedPreviewLinks,
  withPublicBrowser,
  type BroadwayDomContract,
} from './browser'
import { enqueue, hallKey, loadQueue, saveQueue, reconcileHallEvidence, type Result } from './core'

// The approval and DOM contract must be recorded from actual operator evidence.
// No bundled default or synthetic fixture can enable live automated collection.
const approvalPath = process.argv[2]
if (!approvalPath) throw new Error('reviewed-public-source-contract-required')
const approval = JSON.parse(readFileSync(approvalPath, 'utf8')) as {
  origin?: string
  reviewedAt?: string
  evidenceUrl?: string
  automatedReadAllowed?: boolean
  contract?: BroadwayDomContract
}
const origin = 'https://www.broadway-cineplex.com.tw'
if (
  approval.origin !== origin ||
  approval.automatedReadAllowed !== true ||
  !Number.isFinite(Date.parse(approval.reviewedAt ?? '')) ||
  !approval.evidenceUrl ||
  new URL(approval.evidenceUrl).origin !== origin ||
  !approval.contract ||
  ['row', 'cell', 'seat', 'wheelchair', 'gap'].some(
    (key) =>
      typeof approval.contract?.[key as keyof BroadwayDomContract] !== 'string' ||
      !approval.contract[key as keyof BroadwayDomContract].trim(),
  )
)
  throw new Error('reviewed-public-source-contract-required')
const contract = approval.contract
const root = '.tmp/cinema-collector'
const file = root + '/queue.json'
mkdirSync(root, { recursive: true })
const lock = openSync(root + '/run.lock', 'wx')
const start = performance.now()
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
let last = 0
const throttle = async () => {
  await wait(Math.max(0, 1800 - (Date.now() - last)))
  last = Date.now()
}
try {
  const queue = loadQueue(file)
  const known = new Set(archive.layouts.map((item) => item.id))
  const discovery: { url: string; status: string; links: number; ms: number }[] = []
  const outcomes: { hall: string; status: string; ms: number }[] = []
  await withPublicBrowser(origin, async (page) => {
    if (process.argv.includes('--discover')) {
      for (const url of [origin + '/book.html?obj=Taipei', origin + '/book.html?obj=Zhubei']) {
        await throttle()
        const t = performance.now()
        try {
          const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 })
          if (!response) throw new Error('no-grid')
          if ([401, 403, 429].includes(response.status())) {
            discovery.push({
              url,
              status: 'host-denied-or-limited',
              links: 0,
              ms: Math.round(performance.now() - t),
            })
            return
          }
          if (!response.ok() || page.url() !== url) throw new Error('no-public-entry')
          const links = await observedPreviewLinks(page)
          const dedup = enqueue(queue, links, known)
          saveQueue(file, queue)
          discovery.push({
            url,
            status: links.length ? 'observed-public-links' : 'needs-observed-rendered-controls',
            links: dedup.added,
            ms: Math.round(performance.now() - t),
          })
        } catch {
          discovery.push({
            url,
            status: 'no-verified-links',
            links: 0,
            ms: Math.round(performance.now() - t),
          })
        }
      }
    }
    const eligible = Object.values(queue.entries)
      .filter(
        (entry) =>
          entry.screening.brand === 'broadway' &&
          !known.has(hallKey(entry.screening)) &&
          ['pending', 'needs-rendered-dom', 'retry'].includes(entry.result.status) &&
          (entry.result.nextAt ?? 0) <= Date.now(),
      )
      .slice(0, 12)
    for (const entry of eligible) {
      const t = performance.now()
      const attempts = entry.result.attempts + 1
      const capacity = publishedNamedHallsForCinema(entry.screening.cinemaSlug).find(
        (h) => h.label === String(entry.screening.hallNumber),
      )?.publishedSeatCount
      let stop = false
      try {
        if (typeof capacity !== 'number') throw new Error('unknown-capacity')
        await throttle()
        const grid = await collectBroadwayGrid(page, entry.screening, capacity, contract)
        entry.result = {
          status: 'needs-review',
          grid,
          attempts,
          observedAt: new Date().toISOString(),
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'unknown'
        stop = ['deferred-login', 'forbidden', 'retry'].includes(reason)
        const status: Result['status'] =
          reason === 'deferred-login' || reason === 'forbidden'
            ? reason
            : reason === 'retry' && attempts < 3
              ? 'retry'
              : 'needs-review'
        entry.result = {
          status,
          attempts,
          reason: stop ? reason : 'browser-grid-unverified',
          observedAt: new Date().toISOString(),
          ...(status === 'retry' ? { nextAt: Date.now() + 60000 * 2 ** attempts } : {}),
        }
      }
      reconcileHallEvidence(queue)
      saveQueue(file, queue)
      outcomes.push({
        hall: hallKey(entry.screening),
        status: entry.result.status,
        ms: Math.round(performance.now() - t),
      })
      if (stop) break
    }
  })
  console.log(
    JSON.stringify({ discovery, outcomes, ms: Math.round(performance.now() - start) }, null, 2),
  )
} finally {
  closeSync(lock)
  unlinkSync(root + '/run.lock')
}
