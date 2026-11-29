import { readFileSync, openSync, closeSync, unlinkSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { publishedNamedHallsForCinema } from '../../src/features/cinemas/other-chain-facts'
import archive from '../../src/features/cinemas/data/broadway-public-grids-2026-11-24.json'
import {
  identify,
  enqueue,
  parseBroadwayRows,
  loadQueue,
  saveQueue,
  screeningKey,
  hallKey,
  reconcileHallEvidence,
} from './core'

const root = '.tmp/cinema-collector'
const lock = openSync(root + '/run.lock', 'wx')
const start = performance.now()
try {
  const file = process.argv[2]
  if (!file) throw new Error('Provide the sanitised public DOM observations JSON')
  const observations: unknown = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  if (!Array.isArray(observations)) throw new Error('expected-observation-array')
  // Reject malformed or unrelated candidates individually, before touching the queue.
  const accepted = observations.flatMap((o: unknown) => {
    if (!o || typeof o !== 'object' || !('url' in o) || typeof o.url !== 'string') return []
    try {
      const screening = identify(o.url)
      if (screening.brand !== 'broadway') return []
      return [{ screening, observation: o as { observedAt?: unknown; rows?: unknown } }]
    } catch {
      return []
    }
  })
  const queue = loadQueue(root + '/queue.json')
  const known = new Set(archive.layouts.map((x) => x.id))
  const dedup = enqueue(
    queue,
    accepted.map(({ screening }) => screening.url),
    known,
  )
  dedup.rejected += observations.length - accepted.length
  const outcomes = []
  for (const { screening: s, observation: o } of accepted) {
    if (known.has(hallKey(s))) continue
    const entry = queue.entries[screeningKey(s)]
    if (!entry || entry.result.grid) continue
    const capacity = publishedNamedHallsForCinema(s.cinemaSlug).find(
      (x) => x.label === String(s.hallNumber),
    )?.publishedSeatCount
    const observedAt =
      typeof o.observedAt === 'string' && Number.isFinite(Date.parse(o.observedAt))
        ? o.observedAt
        : undefined
    try {
      if (!observedAt || typeof capacity !== 'number')
        throw new Error('missing-provenance-or-capacity')
      const grid = parseBroadwayRows(o.rows, capacity)
      entry.result = {
        status: 'needs-review',
        attempts: entry.result.attempts + 1,
        observedAt,
        grid,
      }
      outcomes.push({
        hall: hallKey(s),
        status: 'capacity-verified',
        ordinary: grid.seatPositions.length,
        wheelchair: grid.wheelchairPositions.length,
      })
    } catch (e) {
      entry.result = {
        status: 'needs-review',
        attempts: entry.result.attempts + 1,
        reason: e instanceof Error ? e.message : 'invalid-observation',
        observedAt,
      }
      outcomes.push({ hall: hallKey(s), status: entry.result.reason })
    }
    saveQueue(root + '/queue.json', queue)
  }
  const groups = reconcileHallEvidence(queue)
  saveQueue(root + '/queue.json', queue)
  console.log(
    JSON.stringify(
      {
        dedup,
        outcomes,
        groups: [...groups].map(([hall, g]) => ({
          hall,
          sources: g.length,
          status: g[0].result.status,
          seatCount: g[0].result.grid!.seatPositions.length,
          wheelchairs: g[0].result.grid!.wheelchairPositions.length,
          gridRows: g[0].result.grid!.gridRows,
          gridColumns: g[0].result.grid!.gridColumns,
        })),
        ms: Math.round(performance.now() - start),
      },
      null,
      2,
    ),
  )
} finally {
  closeSync(lock)
  unlinkSync(root + '/run.lock')
}
