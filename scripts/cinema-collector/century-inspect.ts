import { performance } from 'node:perf_hooks'
import { withPublicBrowser, observedPreviewLinks } from './browser'
import { visibleCenturyScreenings, observeCenturyPreview } from './century-browser'

const origin = 'https://www.centuryasia.com.tw'
const venue = process.argv.includes('--yonghe') ? 'Beyond' : 'Nangang'
const branch = process.argv.includes('--kaohsiung')
  ? '高雄店'
  : process.argv.includes('--today')
    ? '今日店'
    : undefined
const cinema = venue === 'Beyond' ? 'centuryasia-yonghe' : 'centuryasia-nangang'
const url = origin + '/book.html?sid=' + venue
const start = performance.now()
await withPublicBrowser(origin, async (page) => {
  const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 })
  if (!response?.ok() || page.url() !== url) throw new Error('public-entry-unavailable')
  if (branch) {
    // Discover the actual public branch navigation, not a guessed branch ID.
    const before = await visibleCenturyScreenings(page)
    const control = page
      .getByRole('button', { name: branch, exact: true })
      .filter({ visible: true })
    if ((await control.count()) !== 1) {
      const observed = await page
        .getByText(branch, { exact: true })
        .filter({ visible: true })
        .evaluateAll((nodes) =>
          nodes.map((node) => ({
            tag: node.tagName,
            role: node.getAttribute('role'),
            className: node.getAttribute('class'),
            href: node.getAttribute('href'),
          })),
        )
      console.log(JSON.stringify({ branch, controls: observed }))
      throw new Error('ambiguous-public-branch-control')
    }
    await control.click({ timeout: 5000 })
    // The operator can change the branch in place without navigation.
    // Require both a selected branch control and a changed timetable.
    let confirmed = false
    for (let attempt = 0; attempt < 10; attempt++) {
      await page.waitForTimeout(500)
      const [selected] = await control.evaluateAll((nodes) =>
        nodes.map((node) => ({
          pressed: node.getAttribute('aria-pressed'),
          selected: node.getAttribute('aria-selected'),
          active: node.classList.contains('active') || node.classList.contains('selected'),
          className: node.getAttribute('class'),
        })),
      )
      if (!selected) throw new Error('branch-control-disappeared')
      const current = await visibleCenturyScreenings(page)
      if (
        (selected.pressed === 'true' || selected.selected === 'true' || selected.active) &&
        JSON.stringify(current) !== JSON.stringify(before)
      ) {
        confirmed = true
        break
      }
      if (attempt === 9)
        console.log(
          JSON.stringify({
            branch,
            selected,
            changed: JSON.stringify(current) !== JSON.stringify(before),
          }),
        )
    }
    if (!confirmed) throw new Error('unverified-branch-switch')
  }
  const candidates = await visibleCenturyScreenings(page)
  const unresolved = branch
    ? candidates
    : venue === 'Nangang'
      ? candidates.filter((c) => [14, 15, 17, 19].includes(c.hallNumber))
      : []
  const halls = [...new Set(candidates.map((c) => c.hallNumber))].sort((a, b) => a - b)
  const links = await observedPreviewLinks(page)
  const previewControls = await page
    .getByText('場次座位預覽', { exact: true })
    .filter({ visible: true })
    .evaluateAll((nodes) =>
      nodes.slice(0, 3).map((n) => ({
        tag: n.tagName,
        target: n.getAttribute('target'),
        hasHref: n.hasAttribute('href'),
        hasInlineHandler: n.hasAttribute('onclick'),
        disabled: n.hasAttribute('disabled'),
      })),
    )
  // Optional one-screening UI research only; never batch or save source data here.
  if (!branch && process.argv.includes('--preview-one') && unresolved.length) {
    const requestedHall = Number(process.argv.find((arg) => arg.startsWith('--hall='))?.slice(7))
    const selected = Number.isFinite(requestedHall)
      ? unresolved.find((candidate) => candidate.hallNumber === requestedHall)
      : unresolved[0]
    if (!selected) throw new Error('requested-hall-not-visible')
    // Diagnose response ownership without retaining URLs, bodies, cookies or ticket state.
    // The existing public-browser guard still blocks non-GET/HEAD, foreign origins and booking.
    const outcomes: Record<string, number> = {}
    const count = (key: string) => {
      outcomes[key] = (outcomes[key] ?? 0) + 1
    }
    page.context().on('requestfailed', (request) => {
      count('failed:' + request.method() + ':' + request.resourceType())
    })
    page.context().on('response', (response) => {
      count(
        'response:' +
          response.request().method() +
          ':' +
          response.request().resourceType() +
          ':' +
          response.status(),
      )
    })
    const visibleSurfaces = async () => ({
      pages: page.context().pages().length,
      dialogs: await page
        .locator('[role="dialog"]:visible, dialog:visible, .modal:visible')
        .count(),
      canvases: await page.locator('canvas:visible').count(),
      frames: await page.locator('iframe:visible').count(),
    })
    const before = await visibleSurfaces()
    const previewStart = performance.now()
    try {
      const screening = await observeCenturyPreview(page, selected, cinema)
      links.push(screening.url)
    } catch (error) {
      console.log(
        JSON.stringify({
          preview: 'unverified',
          selected,
          error:
            error instanceof Error ? error.name + ': ' + error.message.split('\n')[0] : 'unknown',
        }),
      )
    }
    console.log(
      JSON.stringify({
        diagnostic: 'public-preview-response-ownership',
        selected,
        outcomes,
        before,
        after: await visibleSurfaces(),
        ms: Math.round(performance.now() - previewStart),
      }),
    )
  }
  console.log(
    JSON.stringify(
      {
        status: response.status(),
        venue: branch ?? venue,
        entry: page.url(),
        previewControls,
        candidates: candidates.length,
        halls,
        unresolved: unresolved.length,
        links: [...new Set(links)],
        ms: Math.round(performance.now() - start),
      },
      null,
      2,
    ),
  )
})
