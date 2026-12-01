import {
  cinemaDirectory,
  searchCinemaDirectory,
  type DirectoryHall,
} from '../auditoriums/directory'
import {
  chainCinemas,
  searchChainCinemas,
  type ChainBrand,
  type ChainCinema,
} from '../cinemas/chain-directory'
import { vieShowCoverageForCinema } from '../cinemas/vieshow-seat-archive'
import { cinemaPublishedFacts } from '../cinemas/other-chain-facts'
import {
  cinemaHasFormat,
  venuePrimaryLabel,
  type AuditoriumFormatFilter,
} from '../cinemas/cinema-discovery-metadata'

export type CinemaDiscoveryCategory = 'all' | 'chain' | 'cultural'
export type CinemaDiscoveryModelFilter = 'all' | '3d' | 'information'

const chainVenueSlugs = new Set(chainCinemas.map((cinema) => cinema.slug))

/**
 * Keep cultural and independent cinemas in the SAME public discovery flow,
 * without duplicating the historical Hsin Yi Vie Show model as a cultural hall.
 */
export const culturalCinemaHalls: readonly DirectoryHall[] = cinemaDirectory.filter(
  (hall) => !chainVenueSlugs.has(hall.cinemaSlug),
)
/** Venue-only facts from the licensed 2025 MOC directory, corroborated by the
 * dated public evidence in scripts/cinema-collector/source-registry.ts.
 * No current opening, hall count, seat map or geometry is implied.
 * Shanming's operator address supersedes the conflicting historical address;
 * its floor is deliberately omitted. */
export const venueDirectorySource = {
  url: 'https://data.gov.tw/dataset/22213',
  licenseUrl: 'https://data.gov.tw/license',
  attribution: '文化部影視及流行音樂產業局',
  year: 2025,
} as const

const venueOnlyRows = [
  [
    'tainan-madou',
    '麻豆戲院',
    '臺南市',
    '臺南市麻豆區興中路106號',
    'https://www.atmovies.com.tw/showtime/t06625/a06/20261127/',
    '2026-11-27',
  ],
  [
    'changhua-yuanlin',
    '員林大戲院',
    '彰化縣',
    '彰化縣員林市南昌路39號3樓',
    'https://www.atmovies.com.tw/showtime/t04703/a47/20261127/',
    '2026-11-27',
  ],
  [
    'nantou-shanming',
    '山明電影院',
    '南投縣',
    '南投縣埔里鎮中山路二段289號',
    'https://www.shanmingcinema.com.tw/location.php',
    '2026-11-27',
  ],
  [
    'yilan-luodong-rishin',
    '羅東日新大戲院',
    '宜蘭縣',
    '宜蘭縣羅東鎮中山西街17-1號',
    'https://www.atmovies.com.tw/showtime/t03902/a39/',
    '2026-11-27',
  ],
  [
    'taichung-ace',
    '王牌映畫影城',
    '臺中市',
    '臺中市西區臺灣大道二段459號18、19樓',
    'https://www.atmovies.com.tw/showtime/t04428/a04/',
    '2026-11-27',
  ],
  [
    'pingtung-central',
    '中影屏東影城',
    '屏東縣',
    '屏東縣屏東市民生路248號3、4樓',
    'https://ptcinema.movie.com.tw/about',
    '2026-11-27',
  ],
  [
    'chiayi-carnival',
    '嘉義嘉年華戲院',
    '嘉義市',
    '嘉義市中山路617號4樓',
    'https://www.3d-movies.tw/',
    '2026-11-27',
  ],
  [
    'kaohsiung-mld',
    '台鋁影城',
    '高雄市',
    '高雄市前鎮區忠勤路8號',
    'https://mldcinema.com.tw/about.php',
    '2026-11-28',
  ],
  [
    'taichung-srm',
    '日日新大戲院',
    '臺中市',
    '臺中市中區中華路一段58號',
    'https://www.atmovies.com.tw/showtime/t04404/a04/20261126/',
    '2026-11-26',
  ],
  [
    'taoyuan-venice',
    '威尼斯影城',
    '桃園市',
    '桃園市中壢區九和一街48號',
    'https://www.atmovies.com.tw/showtime/t03303/a03/20261126/',
    '2026-11-26',
  ],
  [
    'sanchong-tiantai',
    '三重天台戲院',
    '新北市',
    '新北市三重區重新路二段78號4樓',
    'https://www.t-movies.com.tw/',
    '2026-11-26',
  ],
  [
    'xinzhuang-machi',
    '新莊鴻金寶麻吉影城',
    '新北市',
    '新北市新莊區民安路188巷5號4樓',
    'https://data.ntpc.gov.tw/datasets/61c99f42-8a90-4adc-9c40-ba9e0ea097aa',
    '2026-11-26',
  ],
] as const

export const venueOnlyCinemas = venueOnlyRows.map(
  ([id, name, city, address, sourceUrl, checkedAt]) => ({
    slug: 'independent-' + id,
    name,
    city,
    address,
    sourceUrl,
    checkedAt,
    addressUncertain: id === 'nantou-shanming',
    operatingNowVerified: false as const,
  }),
)

export function searchVenueOnlyCinemas(
  query: string,
  city: string,
  modelFilter: CinemaDiscoveryModelFilter,
) {
  if (modelFilter === '3d') return []
  const normalise = (value: string) =>
    value
      .normalize('NFKC')
      .toLocaleLowerCase()
      .replace(/[\\s\\p{P}\\p{S}]+/gu, '')
      .replace(/台/g, '臺')
  const term = normalise(query)
  return venueOnlyCinemas.filter(
    (venue) =>
      (city === 'all' || venue.city === city) &&
      [venue.name, venue.city, venue.address].some((field) => normalise(field).includes(term)),
  )
}

export const culturalCinemaVenueCount =
  new Set(culturalCinemaHalls.map((hall) => hall.cinemaSlug)).size + venueOnlyCinemas.length

export function searchCulturalCinemaHalls(
  query: string,
  city: string,
  modelFilter: CinemaDiscoveryModelFilter,
): DirectoryHall[] {
  return searchCinemaDirectory(query).filter(
    (hall) =>
      !chainVenueSlugs.has(hall.cinemaSlug) &&
      (city === 'all' || hall.city === city) &&
      (modelFilter === 'all' || (modelFilter === '3d' ? Boolean(hall.modelId) : !hall.modelId)),
  )
}

export function cinemaHasVerifiedSeatMap(slug: string): boolean {
  return (vieShowCoverageForCinema(slug)?.observedLabels ?? 0) > 0
}

function cinemaMatchesVerifiedFormat(slug: string, format: AuditoriumFormatFilter): boolean {
  if (cinemaHasFormat(slug, format)) return true
  // The other operators have branch-level format facts, not a numbered seat map.
  // "Giant" stays limited to explicitly sourced TITAN, not other giant-screen brands.
  const advertised = cinemaPublishedFacts[slug]?.namedFormats ?? []
  if (format === 'imax') return advertised.some((name) => name.toUpperCase() === 'IMAX')
  if (format === '4dx') return advertised.some((name) => name.toUpperCase().includes('4DX'))
  return false
}

/** Discover every sourced chain venue. Availability of a 2D/3D seating
 * model is an explicit filter, never a prerequisite for appearing in search. */
export function searchChainCinemaVenues(
  query: string,
  city: string,
  format: AuditoriumFormatFilter,
  brand: ChainBrand | 'all' = 'all',
  modelFilter: CinemaDiscoveryModelFilter = 'all',
): ChainCinema[] {
  const term = query
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
  return searchChainCinemas('', brand, city).filter((cinema) => {
    const modelled = cinemaHasVerifiedSeatMap(cinema.slug)
    if (modelFilter === '3d' && !modelled) return false
    if (modelFilter === 'information' && modelled) return false
    if (!cinemaMatchesVerifiedFormat(cinema.slug, format)) return false
    const fields = [
      cinema.name,
      cinema.address,
      cinema.city,
      cinema.brand,
      venuePrimaryLabel(cinema),
      ...(cinemaPublishedFacts[cinema.slug]?.namedFormats ?? []),
    ]
    return (
      !term ||
      fields.some((field) =>
        field
          .normalize('NFKC')
          .toLocaleLowerCase()
          .replace(/[\s\p{P}\p{S}]+/gu, '')
          .includes(term),
      )
    )
  })
}

export function includesCinemaCategory(
  selected: CinemaDiscoveryCategory,
  candidate: Exclude<CinemaDiscoveryCategory, 'all'>,
): boolean {
  return selected === 'all' || selected === candidate
}
