/** Public timetable evidence is not a permanent hall ID, a seat grid or a reuse grant. */
const chineseDigits = '零一二三四五六七八九'

export function parseLegacyCenturyHallLabels(labels: readonly string[]): number[] {
  const halls = new Set<number>()
  for (const label of labels) {
    const match = /^([一二三四五六七八九]|十[一二三四五六七八九]?)廳(?:\s|$)/.exec(label.trim())
    if (!match) continue
    const n = match[1].startsWith('十')
      ? 10 + (match[1].length === 1 ? 0 : chineseDigits.indexOf(match[1][1]))
      : chineseDigits.indexOf(match[1])
    halls.add(n)
  }
  return [...halls].sort((a, b) => a - b)
}

export function parseTodayHallLocations(labels: readonly string[]) {
  const floors = new Map<string, Set<number>>()
  for (const label of labels) {
    const match = /^(時代廳|[1-9]\d*廳)\s+([1-9]\d*)樓(?:\s|$)/.exec(label.trim())
    if (!match) continue
    const observed = floors.get(match[1]) ?? new Set<number>()
    observed.add(Number(match[2]))
    floors.set(match[1], observed)
  }
  return {
    locations: [...floors].flatMap(([hallLabel, observed]) =>
      observed.size === 1 ? [{ hallLabel, floor: [...observed][0] }] : [],
    ),
    conflictingHallLabels: [...floors]
      .filter(([, observed]) => observed.size > 1)
      .map(([label]) => label),
  }
}

type PublicTimetablePage = {
  url: string
  labels: readonly string[]
}

export type PublicRosterObservation = {
  sourceUrl: string
  checkedAt: string
  scope: 'partial-timetable-page' | 'timetable-pages'
  pages: readonly PublicTimetablePage[]
  hallLabels: number[]
  locations?: ReturnType<typeof parseTodayHallLocations>['locations']
  conflictingHallLabels?: string[]
  seatGridVerified: false
}

function roster(
  pages: readonly PublicTimetablePage[],
  kind: 'chinese' | 'today',
): PublicRosterObservation {
  const labels = pages.flatMap((page) => page.labels)
  const today = kind === 'today' ? parseTodayHallLocations(labels) : undefined
  return {
    sourceUrl: pages[0].url,
    checkedAt: '2026-11-26',
    scope: pages.length === 1 ? 'partial-timetable-page' : 'timetable-pages',
    pages,
    hallLabels: today
      ? today.locations
          .flatMap(({ hallLabel }) =>
            /^\d+廳$/.test(hallLabel) ? [Number(hallLabel.slice(0, -1))] : [],
          )
          .sort((a, b) => a - b)
      : parseLegacyCenturyHallLabels(labels),
    ...(today ?? {}),
    seatGridVerified: false,
  }
}

/** Format-level evidence is not a permanent hall ID. A timetable format can
 * corroborate operation but cannot establish a hall count or seat geometry.
 */
export type PublicFormatObservation = {
  sourceUrl: string
  checkedAt: string
  evidenceDate: string
  sourceKind: 'public-timetable' | 'government-venue-profile'
  formats: string[]
  venueHallCount?: number
  projection?: string
  seatGridVerified: false
}

export function normalisePublicFormatLabels(labels: readonly string[]): string[] {
  const aliases: Readonly<Record<string, string>> = {
    IMAX: 'IMAX',
    MX4D: 'MX4D',
    LUXE: 'LUXE',
    'DOLBY CINEMA': 'Dolby Cinema',
    OSIM天王廳: 'OSIM',
    SEALY席伊麗廳: 'Sealy',
    ACG動漫劇場: 'ACG',
  }
  return [
    ...new Set(
      labels.flatMap((label) => {
        const format = aliases[label.trim().toUpperCase()]
        return format ? [format] : []
      }),
    ),
  ]
}

export const publicFormatObservations: Readonly<
  Record<string, readonly PublicFormatObservation[]>
> = {
  'in89-chiayi': [
    {
      sourceUrl: 'https://origin.atmovies.com.tw/showtime/t05505/a05/20261125/',
      checkedAt: '2026-11-26',
      evidenceDate: '2026-11-25',
      sourceKind: 'public-timetable',
      formats: normalisePublicFormatLabels(['IMAX', 'MX4D']),
      seatGridVerified: false,
    },
    {
      sourceUrl: 'https://atmovies.com.tw/showtime/t05505/a05/20261127/',
      checkedAt: '2026-11-26',
      evidenceDate: '2026-11-27',
      sourceKind: 'public-timetable',
      formats: normalisePublicFormatLabels(['IMAX']),
      seatGridVerified: false,
    },
  ],
  'skcinemas-taoyuan-qingpu': [
    {
      sourceUrl: 'https://travel.tycg.gov.tw/zh-tw/consume/detail/3010',
      checkedAt: '2026-11-26',
      evidenceDate: '2026-09-29',
      sourceKind: 'government-venue-profile',
      formats: normalisePublicFormatLabels([
        'Dolby Cinema',
        'LUXE',
        'ACG動漫劇場',
        'OSIM天王廳',
        'Sealy席伊麗廳',
      ]),
      venueHallCount: 12,
      projection: 'RGB 4K',
      seatGridVerified: false,
    },
  ],
}

/** Facts observed in the operators' public timetable pages. Named halls stay
 * distinct from numerical labels; even all expected labels are not a verified
 * permanent-ID mapping, a full seat roster, or a publication permission.
 */
export const publicRosterObservations: Readonly<Record<string, PublicRosterObservation>> = {
  'centuryasia-kaohsiung': roster(
    [
      {
        url: 'https://ksml.centuryasia.com.tw/ticket_online.aspx',
        labels: [
          '二廳',
          '五廳',
          '八廳',
          '十四廳',
          '九廳',
          '四廳',
          '七廳',
          '三廳',
          '六廳',
          '十三廳',
          '十二廳',
          '一廳',
        ],
      },
      {
        url: 'https://ksml.centuryasia.com.tw/ticket_online.aspx?page=1',
        labels: ['十二廳', '十廳', '十一廳', '六廳', '一廳', '十三廳'],
      },
    ],
    'chinese',
  ),
  'centuryasia-taipei-today': roster(
    [
      {
        url: 'https://ximen.centuryasia.com.tw/ticket_online.aspx',
        labels: [
          '6廳 6樓',
          '8廳 8樓',
          '10廳 8樓',
          '時代廳 4樓',
          '5廳 6樓',
          '3廳 4樓',
          '7廳 8樓',
          '2廳 4樓',
          '4廳 4樓',
        ],
      },
      {
        url: 'https://ximen.centuryasia.com.tw/ticket_online.aspx?page=1',
        labels: ['2廳 4樓', '3廳 4樓', '4廳 4樓', '5廳 6樓', '9廳 8樓', '10廳 8樓'],
      },
      {
        url: 'https://ximen.centuryasia.com.tw/ticket_online.aspx?page=2',
        labels: ['3廳 4樓', '7廳 8樓', '9廳 8樓', '10廳 8樓', '5廳 6樓', '4廳 4樓'],
      },
    ],
    'today',
  ),
}
