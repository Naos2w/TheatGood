import { describe, expect, it } from 'vitest'
import {
  normalisePublicFormatLabels,
  publicFormatObservations,
  parseLegacyCenturyHallLabels,
  parseTodayHallLocations,
  publicRosterObservations,
} from './public-roster'

describe('public format evidence', () => {
  it('normalises exact display format labels without treating film text as evidence', () => {
    expect(
      normalisePublicFormatLabels([
        ' IMAX ',
        'imax',
        'MX4D',
        '電影 IMAX',
        '12廳',
        'Dolby Cinema',
        'Sealy席伊麗廳',
      ]),
    ).toEqual(['IMAX', 'MX4D', 'Dolby Cinema', 'Sealy'])
  })
  it('preserves independent screening dates without inventing hall numbers or counts', () => {
    const records = publicFormatObservations['in89-chiayi']
    expect(records.map((record) => record.evidenceDate)).toEqual(['2026-11-25', '2026-11-27'])
    expect(records[0].formats).toEqual(['IMAX', 'MX4D'])
    expect(records[1].formats).toEqual(['IMAX'])
    expect(
      records.every((record) => !record.seatGridVerified && record.venueHallCount === undefined),
    ).toBe(true)
  })
  it('preserves the government profile count separately from named formats', () => {
    const [record] = publicFormatObservations['skcinemas-taoyuan-qingpu']
    expect(record.venueHallCount).toBe(12)
    expect(record.formats).toEqual(['Dolby Cinema', 'LUXE', 'ACG', 'OSIM', 'Sealy'])
    expect(record.projection).toBe('RGB 4K')
    expect(record.seatGridVerified).toBe(false)
  })
})

describe('public legacy timetable roster', () => {
  it('normalises Chinese hall labels and deduplicates screenings, not films', () => {
    expect(
      parseLegacyCenturyHallLabels([
        '十四廳 數位英語',
        '二廳 數位英語',
        '二廳 數位國語',
        '十廳',
        '十一廳',
      ]),
    ).toEqual([2, 10, 11, 14])
  })
  it('does not infer halls from other numbers, film titles or capacities', () => {
    expect(
      parseLegacyCenturyHallLabels([
        '11/26 THU 0002010',
        '140席',
        '電影 三廳',
        '十四廳設備',
        '一百廳',
      ]),
    ).toEqual([])
  })
  it('deduplicates Kaohsiung labels across source pages without claiming geometry', () => {
    const evidence = publicRosterObservations['centuryasia-kaohsiung']
    expect(evidence.hallLabels).toEqual(Array.from({ length: 14 }, (_, i) => i + 1))
    expect(evidence.scope).toBe('timetable-pages')
    expect(evidence.pages).toHaveLength(2)
    expect(evidence.seatGridVerified).toBe(false)
  })
  it('preserves Today named hall and public floor labels without assuming numeric ID', () => {
    const evidence = publicRosterObservations['centuryasia-taipei-today']
    expect(evidence.hallLabels).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(evidence.locations).toHaveLength(10)
    expect(evidence.locations).toContainEqual({ hallLabel: '時代廳', floor: 4 })
    expect(evidence.locations).toContainEqual({ hallLabel: '9廳', floor: 8 })
    expect(evidence.pages).toHaveLength(3)
    expect(evidence.seatGridVerified).toBe(false)
  })
  it('does not invent floors or keep contradictory location observations', () => {
    expect(
      parseTodayHallLocations([
        '時代廳 4樓 數位英語',
        '時代廳 4樓',
        '9廳 8樓',
        '9廳 6樓',
        '1廳',
        '電影 2廳 4樓',
        '3廳 0樓',
        '12席 4樓',
      ]),
    ).toEqual({
      locations: [{ hallLabel: '時代廳', floor: 4 }],
      conflictingHallLabels: ['9廳'],
    })
  })
})
