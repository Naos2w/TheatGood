import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export type Brand = 'centuryasia' | 'broadway'
export type Screening = {
  brand: Brand
  cinemaSlug: string
  hallNumber: number
  date: string
  time: string
  url: string
}
export type Grid = {
  gridRows: number
  gridColumns: number
  seatPositions: [string, number, number][]
  wheelchairPositions: [number, number][]
}
export type Result = {
  status:
    | 'pending'
    | 'verified-candidate'
    | 'needs-review'
    | 'deferred-login'
    | 'forbidden'
    | 'no-grid'
    | 'retry'
    | 'needs-rendered-dom'
  attempts: number
  nextAt?: number
  reason?: string
  observedAt?: string
  grid?: Grid
}
export type Queue = { schema: 1; entries: Record<string, { screening: Screening; result: Result }> }

const branches = {
  Nangang: 'centuryasia-nangang',
  Beyond: 'centuryasia-yonghe',
  Zhubei: 'broadway-zhubei',
  Taipei: 'broadway-gongguan',
} as const

/** Only accept exact observed public preview URLs, never construct a new screening. */
export function identify(raw: string): Screening {
  const u = new URL(raw)
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash)
    throw new Error('unapproved-url')
  let fields: string[]
  let brand: Brand
  if (
    u.hostname === 'www.centuryasia.com.tw' &&
    u.pathname.startsWith('/Movie/GetSeatView/') &&
    !u.search
  ) {
    brand = 'centuryasia'
    fields = u.pathname.split('/').slice(3)
  } else if (
    u.hostname === 'www.broadway-cineplex.com.tw' &&
    u.pathname === '/quick-view.html' &&
    [...u.searchParams.keys()].join(',') === 'obj'
  ) {
    brand = 'broadway'
    fields = (u.searchParams.get('obj') ?? '').split(',')
  } else throw new Error('unapproved-url')
  const [branch, movie, date, time, hall] = fields
  const cinemaSlug = branches[branch as keyof typeof branches]
  if (
    fields.length !== 5 ||
    !cinemaSlug?.startsWith(brand + '-') ||
    !/^\d+$/.test(movie) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !/^\d{2}-\d{2}$/.test(time) ||
    !/^\d+$/.test(hall) ||
    Number(hall) < 1
  )
    throw new Error('unapproved-screening-identity')
  return { brand, cinemaSlug, hallNumber: Number(hall), date, time, url: u.href }
}
export const hallKey = (s: Screening) => s.cinemaSlug + '-' + s.hallNumber
export const screeningKey = (s: Screening) => createHash('sha256').update(s.url).digest('hex')
const screeningTimeKey = (s: Screening) => JSON.stringify([hallKey(s), s.date, s.time])
export function enqueue(queue: Queue, urls: string[], knownHalls: Set<string>) {
  let duplicate = 0,
    known = 0,
    rejected = 0,
    added = 0
  for (const url of urls) {
    try {
      const screening = identify(url)
      const id = screeningKey(screening)
      if (knownHalls.has(hallKey(screening))) known++
      else if (
        queue.entries[id] ||
        Object.values(queue.entries).some(
          (entry) => screeningTimeKey(entry.screening) === screeningTimeKey(screening),
        )
      )
        duplicate++
      else {
        queue.entries[id] = { screening, result: { status: 'pending', attempts: 0 } }
        added++
      }
    } catch {
      rejected++
    }
  }
  return { added, duplicate, known, rejected }
}
export function loadQueue(file: string): Queue {
  try {
    const q = JSON.parse(readFileSync(file, 'utf8')) as Queue
    if (q.schema !== 1 || !q.entries) throw new Error('invalid-checkpoint')
    return q
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { schema: 1, entries: {} }
    throw error
  }
}
export function saveQueue(file: string, queue: Queue) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file + '.new', JSON.stringify(queue, null, 2) + '\n', { mode: 0o600 })
  renameSync(file + '.new', file)
}
type RawCell = { row: string; colname: string; seatkind: string }
type RawRow = { row: string; cols: RawCell[] }
/** Retains only numbered seats, wheelchair markers and relative grid gaps. */
export function parseCenturyAsia(payload: unknown, publishedCapacity: number): Grid {
  const data = payload as { status?: boolean; Data?: RawRow[] }
  if (data?.status !== true || !Array.isArray(data.Data)) throw new Error('no-grid')
  const rows = data.Data.filter((r) => {
    if (!r || !Array.isArray(r.cols)) throw new Error('invalid-row')
    if (String(r.row).trim() !== '') return true
    // Blank-label padding is not evidence that occupied cells can be discarded.
    if (r.cols.some((cell) => !cell || String(cell.seatkind) !== '+'))
      throw new Error('unlabelled-seat-row')
    return false
  })
  if (rows.length < 1 || rows.length > 120) throw new Error('invalid-rows')
  const gridColumns = rows[0].cols.length
  if (gridColumns < 1 || gridColumns > 160) throw new Error('invalid-columns')
  const seatPositions: Grid['seatPositions'] = [],
    wheelchairPositions: Grid['wheelchairPositions'] = []
  const labels = new Set<string>()
  rows.forEach((row, ri) => {
    if (Number(row.row) !== ri + 1 || row.cols.length !== gridColumns)
      throw new Error('nonstandard-row')
    row.cols.forEach((cell, ci) => {
      const kind = String(cell.seatkind)
      if (kind === '+') return
      if (Number(cell.row) !== ri + 1 || !/^\d{1,3}$/.test(String(cell.colname)))
        throw new Error('unrecognised-cell')
      if (kind === '-') wheelchairPositions.push([ri + 1, ci + 1])
      else if (kind === '0' || kind === '1') {
        const id = row.row + '-' + cell.colname
        const numericLabel = `${ri + 1}-${Number(cell.colname)}`
        if (labels.has(numericLabel)) throw new Error('duplicate-label')
        labels.add(numericLabel)
        seatPositions.push([id, ri + 1, ci + 1])
      } else throw new Error('unknown-seat-kind')
    })
  })
  if (
    !Number.isInteger(publishedCapacity) ||
    seatPositions.length + wheelchairPositions.length !== publishedCapacity
  )
    throw new Error('capacity-mismatch')
  return { gridRows: rows.length, gridColumns, seatPositions, wheelchairPositions }
}
export const fingerprint = (grid: Grid) =>
  createHash('sha256').update(JSON.stringify(grid)).digest('hex')
export function crossCheck(
  a: { screening: Screening; grid: Grid },
  b: { screening: Screening; grid: Grid },
) {
  return (
    hallKey(a.screening) === hallKey(b.screening) &&
    screeningTimeKey(a.screening) !== screeningTimeKey(b.screening) &&
    fingerprint(a.grid) === fingerprint(b.grid)
  )
}

/** Re-evaluate all observed grids, not just the first matching pair. */
export function reconcileHallEvidence(queue: Queue) {
  const groups = new Map<string, (typeof queue.entries)[string][]>()
  for (const entry of Object.values(queue.entries)) {
    if (!entry.result.grid) continue
    const key = hallKey(entry.screening)
    const group = groups.get(key) ?? []
    group.push(entry)
    groups.set(key, group)
  }
  for (const group of groups.values()) {
    const conflict = new Set(group.map((e) => fingerprint(e.result.grid!))).size > 1
    const distinct = new Set(group.map((e) => screeningTimeKey(e.screening))).size
    for (const entry of group) {
      entry.result.status = !conflict && distinct >= 2 ? 'verified-candidate' : 'needs-review'
      if (conflict) entry.result.reason = 'conflicting-grid'
      else if (distinct < 2) entry.result.reason = 'awaiting-independent-screening'
      else delete entry.result.reason
    }
  }
  return groups
}

export function summarizeHallEvidence(queue: Queue, knownHalls: ReadonlySet<string>) {
  const groups = reconcileHallEvidence(queue)
  const summary = {
    observedHalls: groups.size,
    integratedHalls: 0,
    verifiedUnintegratedHalls: 0,
    awaitingIndependentHalls: 0,
    conflictingHalls: 0,
  }
  for (const [hall, entries] of groups) {
    const result = entries[0].result
    if (result.reason === 'conflicting-grid') summary.conflictingHalls++
    else if (knownHalls.has(hall)) summary.integratedHalls++
    else if (result.status === 'verified-candidate') summary.verifiedUnintegratedHalls++
    else if (result.reason === 'awaiting-independent-screening') summary.awaitingIndependentHalls++
  }
  return summary
}

export function classifyHttp(status: number): Result['status'] {
  if (status === 401) return 'deferred-login'
  if (status === 403 || (status >= 300 && status < 400)) return 'forbidden'
  if (status === 429 || status >= 500) return 'retry'
  return 'no-grid'
}
export interface Adapter {
  brand: Brand
  collect(screening: Screening, capacity: number, request: typeof fetch): Promise<Grid>
}
export const centuryAsia: Adapter = {
  brand: 'centuryasia',
  async collect(screening, capacity, request) {
    const confirmed = identify(screening.url)
    if (confirmed.brand !== 'centuryasia' || hallKey(confirmed) !== hallKey(screening))
      throw new Error('unapproved-url')
    const response = await request(screening.url, {
      redirect: 'manual',
      credentials: 'omit',
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) throw new Error(classifyHttp(response.status))
    if (!response.headers.get('content-type')?.includes('application/json'))
      throw new Error('no-grid')
    return parseCenturyAsia(await response.json(), capacity)
  },
}
/** Broadway QUICK VIEW is rendered; do not guess hidden requests. */
export const broadway: Adapter = {
  brand: 'broadway',
  async collect() {
    throw new Error('needs-rendered-dom')
  },
}
export type BroadwayRow = {
  left: string
  right: string
  cells: { kind: string; label?: string }[]
}
/** Accept only sanitised facts extracted from the actual rendered public QUICK VIEW DOM. */
export function parseBroadwayRows(input: unknown, capacity: number): Grid {
  if (!Array.isArray(input) || !input.length) throw new Error('no-grid')
  const rows = (input as BroadwayRow[]).filter((r) => {
    if (!Array.isArray(r.cells)) throw new Error('invalid-row')
    if (!r.left && !r.right) {
      if (r.cells.some((c) => c.kind !== 'gap')) throw new Error('unlabelled-seat-row')
      return false
    }
    return true
  })
  const gridColumns = rows[0]?.cells.length ?? 0
  if (!rows.length || rows.length > 120 || !gridColumns || gridColumns > 160)
    throw new Error('invalid-grid')
  const seatPositions: Grid['seatPositions'] = [],
    wheelchairPositions: Grid['wheelchairPositions'] = []
  const labels = new Set<string>()
  rows.forEach((r, ri) => {
    if (r.left !== r.right || Number(r.left) !== ri + 1 || r.cells.length !== gridColumns)
      throw new Error('nonstandard-row')
    r.cells.forEach((c, ci) => {
      if (c.kind === 'gap') return
      if (c.kind === 'wheelchair') {
        wheelchairPositions.push([ri + 1, ci + 1])
        return
      }
      if (c.kind !== 'seat' || !/^\d{1,3}$/.test(c.label ?? ''))
        throw new Error('unknown-seat-kind')
      const id = r.left + '-' + c.label!.padStart(2, '0')
      const numericLabel = `${ri + 1}-${Number(c.label)}`
      if (labels.has(numericLabel)) throw new Error('duplicate-label')
      labels.add(numericLabel)
      seatPositions.push([id, ri + 1, ci + 1])
    })
  })
  if (!Number.isInteger(capacity) || seatPositions.length + wheelchairPositions.length !== capacity)
    throw new Error('capacity-mismatch')
  return { gridRows: rows.length, gridColumns, seatPositions, wheelchairPositions }
}
