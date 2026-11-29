import { readFileSync, writeFileSync, mkdirSync, openSync, closeSync, unlinkSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { JSDOM } from 'jsdom'
import { reviewedOrigins } from './source-review'
import {
  additionalSourceVenues,
  nationalDirectoryAudit,
  sourceAuditForVenue,
} from './source-registry'
import { publicFormatObservations, publicRosterObservations } from './public-roster'
import { chainCinemas } from '../../src/features/cinemas/chain-directory'
import { cinemaDirectory } from '../../src/features/auditoriums/directory'
import { pendingChainSeatSourceWorklist } from '../../src/features/cinemas/chain-seat-evidence'
import { publishedNamedHallsForCinema } from '../../src/features/cinemas/other-chain-facts'
import centuryArchive from '../../src/features/cinemas/data/centuryasia-public-grids-2026-11-24.json'
import broadwayArchive from '../../src/features/cinemas/data/broadway-public-grids-2026-11-24.json'
import {
  broadway,
  centuryAsia,
  classifyHttp,
  enqueue,
  identify,
  hallKey,
  loadQueue,
  saveQueue,
  reconcileHallEvidence,
  summarizeHallEvidence,
  type Result,
} from './core'

const root = '.tmp/cinema-collector'
const file = root + '/queue.json'
mkdirSync(root, { recursive: true })
const lock = openSync(root + '/run.lock', 'wx')
const start = performance.now()
const reviewArg = process.argv.find((x) => x.startsWith('--source-review='))
const known = new Set([...centuryArchive.layouts, ...broadwayArchive.layouts].map((x) => x.id))

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
let lastRequest = 0
const blockedHosts = new Set<string>()
const request: typeof fetch = async (input, init) => {
  const host = new URL(String(input)).hostname
  if (blockedHosts.has(host)) throw new Error('host-cooldown')
  await wait(Math.max(0, 1800 - (Date.now() - lastRequest)))
  lastRequest = Date.now()
  const response = await fetch(input, {
    ...init,
    redirect: 'manual',
    credentials: 'omit',
    signal: AbortSignal.timeout(15000),
  })
  if ([401, 403, 429].includes(response.status)) blockedHosts.add(host)
  return response
}

try {
  const approved = reviewedOrigins(
    reviewArg ? JSON.parse(readFileSync(reviewArg.slice('--source-review='.length), 'utf8')) : [],
  )
  const queue = loadQueue(file)
  const worklist = pendingChainSeatSourceWorklist()
  // These five pre-existing directory slugs identify the same venues as the census.
  const existingDirectorySlug: Record<string, string> = {
    'independent-xinzhuang-tfai': 'tfai',
    'independent-taipei-spot': 'spot-taipei',
    'independent-taipei-spot-huashan': 'spot-huashan',
    'independent-kaohsiung-film-archive': 'kaohsiung-film-archive',
    'independent-kaohsiung-neiwei': 'neiwei-art-center',
  }
  const census = [...chainCinemas, ...additionalSourceVenues].map((c) => ({
    slug: c.slug,
    brand: c.brand,
    sourceUrl: c.sourceUrl,
    sourceAudit: sourceAuditForVenue(c.slug, c.brand, c.sourceUrl),
    publicRosterObservation: publicRosterObservations[c.slug],
    publicFormatObservations: publicFormatObservations[c.slug],
    applicationBasicHallLabels: cinemaDirectory
      .filter(
        (hall) => hall.cinemaSlug === (existingDirectorySlug[c.slug] ?? c.slug) && !hall.modelId,
      )
      .map((hall) => ({
        label: hall.hallName,
        capacity: hall.seatCount,
        sourceCheckedAt: hall.checkedAt,
      })),
    status: ['ambassador', 'showtime'].includes(c.brand) ? 'deferred_login' : 'needs-public-audit',
    pendingRecordedHalls: worklist
      .filter((t) => t.cinemaSlug === c.slug)
      .map((t) => ({
        hallLabel: t.hallLabel,
        publishedSeatCount: t.publishedSeatCount,
        sourceUrl: t.sourceUrl,
      })),
  }))
  writeFileSync(
    root + '/venue-inventory.json',
    JSON.stringify(
      { generatedAt: new Date().toISOString(), venues: census, nationalDirectoryAudit },
      null,
      2,
    ) + '\n',
  )
  const discovery: { url: string; status: string; links: number; ms: number }[] = []
  const urls: string[] = []
  // Import URLs copied from visible, signed-out public preview links only.
  const input = process.argv.find((x) => x.startsWith('--observed-links='))
  if (input) {
    const observed = JSON.parse(readFileSync(input.slice('--observed-links='.length), 'utf8'))
    if (!Array.isArray(observed) || observed.some((x) => typeof x !== 'string'))
      throw new Error('expected-observed-url-array')
    urls.push(...observed)
  }
  if (process.argv.includes('--discover')) {
    for (const url of [
      'https://www.centuryasia.com.tw/book.html?sid=Nangang',
      'https://www.centuryasia.com.tw/book.html?sid=Beyond',
      'https://www.broadway-cineplex.com.tw/book.html?obj=Taipei',
      'https://www.broadway-cineplex.com.tw/book.html?obj=Zhubei',
    ]) {
      const t = performance.now()
      let status = 'needs-rendered-dom',
        links = 0
      try {
        if (!approved.has(new URL(url).origin)) {
          discovery.push({ url, status: 'blocked_source_review', links: 0, ms: 0 })
          continue
        }
        const response = await request(url)
        if (!response.ok) status = classifyHttp(response.status)
        else {
          const dom = new JSDOM(await response.text(), { url })
          for (const a of dom.window.document.querySelectorAll('a[href]')) {
            try {
              const s = identify((a as HTMLAnchorElement).href)
              urls.push(s.url)
              links++
            } catch {
              /* unrelated public link */
            }
          }
          dom.window.close()
          if (links) status = 'observed-public-links'
        }
      } catch (error) {
        status =
          error instanceof Error && error.message === 'host-cooldown' ? 'host-cooldown' : 'retry'
      }
      discovery.push({ url, status, links, ms: Math.round(performance.now() - t) })
    }
  }
  const dedup = enqueue(queue, urls, known)
  saveQueue(file, queue)
  let blockedSourceReview = 0
  const collected: { hall: string; status: string; ms: number }[] = []
  const collectStart = performance.now()
  // Only approved public routes discovered from the operator are requested. No member state.
  if (process.argv.includes('--collect')) {
    const pending = Object.values(queue.entries).filter(
      (e) =>
        ['pending', 'retry'].includes(e.result.status) &&
        !known.has(hallKey(e.screening)) &&
        (e.result.nextAt ?? 0) <= Date.now(),
    )
    const eligible = pending.filter((entry) => approved.has(new URL(entry.screening.url).origin))
    blockedSourceReview = pending.length - eligible.length
    for (const entry of eligible.slice(0, 12)) {
      const t = performance.now(),
        s = entry.screening
      const attempts = entry.result.attempts + 1
      const capacity = publishedNamedHallsForCinema(s.cinemaSlug).find(
        (h) => h.label === String(s.hallNumber),
      )?.publishedSeatCount
      try {
        if (typeof capacity !== 'number') throw new Error('unknown-capacity')
        const grid = await (s.brand === 'centuryasia' ? centuryAsia : broadway).collect(
          s,
          capacity,
          request,
        )
        entry.result = {
          status: 'needs-review',
          attempts,
          observedAt: new Date().toISOString(),
          grid,
        }
        reconcileHallEvidence(queue)
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'unknown'
        const statuses: Result['status'][] = [
          'deferred-login',
          'forbidden',
          'no-grid',
          'needs-rendered-dom',
        ]
        const retry =
          ['retry', 'host-cooldown'].includes(reason) ||
          error instanceof TypeError ||
          (error instanceof Error && error.name === 'TimeoutError')
        const status: Result['status'] = statuses.includes(reason as Result['status'])
          ? (reason as Result['status'])
          : retry && attempts < 3
            ? 'retry'
            : 'needs-review'
        entry.result = {
          status,
          attempts,
          reason: retry ? 'temporary-http-or-network' : reason,
          observedAt: new Date().toISOString(),
          ...(status === 'retry' ? { nextAt: Date.now() + 60000 * 2 ** attempts } : {}),
        }
      }
      saveQueue(file, queue)
      collected.push({
        hall: hallKey(s),
        status: entry.result.status,
        ms: Math.round(performance.now() - t),
      })
    }
  }
  const hallEvidence = summarizeHallEvidence(queue, known)
  saveQueue(file, queue)
  const summary = {
    generatedAt: new Date().toISOString(),
    venues: census.length,
    sourceCensus: {
      firstPass: census.filter((v) => v.sourceAudit.censusPass === 'first_pass_recorded').length,
      pending: census.filter((v) => v.sourceAudit.censusPass === 'pending').length,
      basicOnly: census.filter((v) => v.sourceAudit.status === 'basic_verified').length,
      priorGrid: census.filter((v) => v.sourceAudit.status === 'grid_verified').length,
      reusable: census.filter((v) => v.sourceAudit.reusable).length,
    },
    deferredVenues: census.filter((x) => x.status === 'deferred_login').length,
    recordedMissing: worklist.length,
    knownPublicHalls: known.size,
    discovery,
    dedup,
    collected,
    blockedSourceReview,
    collectMs: Math.round(performance.now() - collectStart),
    hallEvidence,
    queueEntries: Object.keys(queue.entries).length,
    statuses: Object.values(queue.entries).reduce<Record<string, number>>(
      (a, e) => ((a[e.result.status] = (a[e.result.status] ?? 0) + 1), a),
      {},
    ),
    totalMs: Math.round(performance.now() - start),
  }
  writeFileSync(root + '/latest-run.json', JSON.stringify(summary, null, 2) + '\n')
  console.log(JSON.stringify(summary, null, 2))
} finally {
  closeSync(lock)
  unlinkSync(root + '/run.lock')
}
