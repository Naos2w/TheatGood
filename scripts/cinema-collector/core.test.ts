import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  identify,
  enqueue,
  parseCenturyAsia,
  parseBroadwayRows,
  crossCheck,
  reconcileHallEvidence,
  summarizeHallEvidence,
  classifyHttp,
  loadQueue,
  saveQueue,
  centuryAsia,
  broadway,
  type Queue,
} from './core'
const a = 'https://www.centuryasia.com.tw/Movie/GetSeatView/Nangang/0001286/2026-11-26/12-20/0025'
const b = 'https://www.centuryasia.com.tw/Movie/GetSeatView/Nangang/0001286/2026-11-26/19-30/0025'
const c =
  'https://www.broadway-cineplex.com.tw/quick-view.html?obj=Zhubei,0001004,2026-11-27,13-10,0011'
const payload = {
  status: true,
  Data: [
    { row: '', cols: [] },
    {
      row: '1',
      cols: [
        { row: '', colname: '', seatkind: '+' },
        { row: '1', colname: '01', seatkind: '0', choice: 'private-test-value' },
        { row: '1', colname: '02', seatkind: '1' },
        { row: '1', colname: '03', seatkind: '-' },
      ],
    },
  ],
}
describe('public cinema collector', () => {
  it('identifies only exact operator preview routes', () => {
    expect(identify(a).hallNumber).toBe(25)
    expect(identify(c).cinemaSlug).toBe('broadway-zhubei')
    for (const u of [
      a + '?token=secret',
      c + '&member=x',
      a.replace('www.centuryasia.com.tw', 'example.com'),
      a.replace('https:', 'http:'),
    ])
      expect(() => identify(u)).toThrow()
  })
  it('deduplicates exact screenings and already integrated halls', () => {
    const q: Queue = { schema: 1, entries: {} }
    expect(enqueue(q, [a, a, b, c], new Set(['broadway-zhubei-11']))).toEqual({
      added: 2,
      duplicate: 1,
      known: 1,
      rejected: 0,
    })
  })
  it('retains seat geometry only, including gaps and wheelchair markers', () => {
    const grid = parseCenturyAsia(payload, 3)
    expect(grid).toEqual({
      gridRows: 1,
      gridColumns: 4,
      seatPositions: [
        ['1-01', 1, 2],
        ['1-02', 1, 3],
      ],
      wheelchairPositions: [[1, 4]],
    })
    expect(JSON.stringify(grid)).not.toContain('private-test-value')
  })
  it('rejects capacity conflict and unrecognised seat types', () => {
    expect(() => parseCenturyAsia(payload, 4)).toThrow('capacity-mismatch')
    const bad = structuredClone(payload)
    bad.Data[1].cols[1].seatkind = 'X'
    expect(() => parseCenturyAsia(bad, 3)).toThrow('unknown-seat-kind')
  })
  it('rejects numeric seat aliases rather than counting them twice towards capacity', () => {
    for (const alias of ['1', '001']) {
      const bad = structuredClone(payload)
      bad.Data[1].cols[2].colname = alias
      expect(() => parseCenturyAsia(bad, 3)).toThrow('duplicate-label')
    }
    for (const alias of ['01', '001']) {
      const rows = [
        {
          left: '1',
          right: '1',
          cells: [
            { kind: 'seat', label: '1' },
            { kind: 'seat', label: alias },
          ],
        },
      ]
      expect(() => parseBroadwayRows(rows, 2)).toThrow('duplicate-label')
    }
  })
  it('quarantines an unlabelled row with seats even when dropping it would match capacity', () => {
    for (const seatkind of ['0', '1', '-', 'X']) {
      const bad = structuredClone(payload)
      bad.Data[0].cols = [{ row: '', colname: '01', seatkind }]
      expect(() => parseCenturyAsia(bad, 3)).toThrow('unlabelled-seat-row')
    }
    const padding = structuredClone(payload)
    padding.Data[0].cols = [{ row: '', colname: '', seatkind: '+' }]
    expect(parseCenturyAsia(padding, 3)).toEqual(parseCenturyAsia(payload, 3))
  })
  it('requires different screenings and equal grids for dual-source verification', () => {
    const grid = parseCenturyAsia(payload, 3)
    expect(crossCheck({ screening: identify(a), grid }, { screening: identify(b), grid })).toBe(
      true,
    )
    expect(crossCheck({ screening: identify(a), grid }, { screening: identify(a), grid })).toBe(
      false,
    )
  })
  it('does not treat a different movie URL for the same hall and time as independent', () => {
    const alias = a.replace('0001286', '0001234')
    const q: Queue = { schema: 1, entries: {} }
    expect(enqueue(q, [a, alias, b], new Set())).toEqual({
      added: 2,
      duplicate: 1,
      known: 0,
      rejected: 0,
    })
    const grid = parseCenturyAsia(payload, 3)
    expect(crossCheck({ screening: identify(a), grid }, { screening: identify(alias), grid })).toBe(
      false,
    )
  })
  it('quarantines an entire hall when a later observation contradicts a matching pair', () => {
    const q: Queue = { schema: 1, entries: {} }
    const third = a.replace('12-20', '14-20')
    enqueue(q, [a, b, third], new Set())
    const entries = Object.values(q.entries)
    const grid = parseCenturyAsia(payload, 3)
    for (const e of entries.slice(0, 2)) e.result.grid = grid
    reconcileHallEvidence(q)
    expect(entries[0].result.status).toBe('verified-candidate')
    entries[2].result.grid = { ...grid, wheelchairPositions: [[1, 1]] }
    reconcileHallEvidence(q)
    expect(entries.map((e) => e.result.status)).toEqual(Array(3).fill('needs-review'))
    expect(entries.map((e) => e.result.reason)).toEqual(Array(3).fill('conflicting-grid'))
  })
  it('counts physical halls rather than screenings and excludes integrated halls from new candidates', () => {
    const q: Queue = { schema: 1, entries: {} }
    enqueue(q, [a, b, c], new Set())
    const grid = parseCenturyAsia(payload, 3)
    for (const entry of Object.values(q.entries)) entry.result.grid = grid
    expect(summarizeHallEvidence(q, new Set(['centuryasia-nangang-25']))).toEqual({
      observedHalls: 2,
      integratedHalls: 1,
      verifiedUnintegratedHalls: 0,
      awaitingIndependentHalls: 1,
      conflictingHalls: 0,
    })
    expect(summarizeHallEvidence(q, new Set()).verifiedUnintegratedHalls).toBe(1)
  })
  it('classifies access denial and retry without following redirects', async () => {
    expect(classifyHttp(401)).toBe('deferred-login')
    expect(classifyHttp(403)).toBe('forbidden')
    expect(classifyHttp(429)).toBe('retry')
    await expect(
      centuryAsia.collect(identify(a), 3, async () => new Response('', { status: 403 })),
    ).rejects.toThrow('forbidden')
    await expect(broadway.collect(identify(c), 3, fetch)).rejects.toThrow('needs-rendered-dom')
  })
  it('persists and resumes a checkpoint', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cinema-collector-'))
    try {
      const f = join(dir, 'queue.json'),
        q = loadQueue(f)
      enqueue(q, [a], new Set())
      saveQueue(f, q)
      expect(loadQueue(f)).toEqual(q)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
describe('Broadway rendered DOM facts', () => {
  it('ignores only all-gap unlabelled margins and requires matching row labels', () => {
    const rows = [
      { left: '', right: '', cells: [{ kind: 'gap' }, { kind: 'gap' }, { kind: 'gap' }] },
      {
        left: '1',
        right: '1',
        cells: [{ kind: 'seat', label: '1' }, { kind: 'gap' }, { kind: 'wheelchair' }],
      },
    ]
    expect(parseBroadwayRows(rows, 2)).toEqual({
      gridRows: 1,
      gridColumns: 3,
      seatPositions: [['1-01', 1, 1]],
      wheelchairPositions: [[1, 3]],
    })
    expect(() => parseBroadwayRows(rows, 3)).toThrow('capacity-mismatch')
    expect(() => parseBroadwayRows([{ ...rows[1], right: '2' }], 2)).toThrow('nonstandard-row')
  })
})
