import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { withPublicBrowser } from './browser'
import {
  visibleCenturyScreenings,
  observeCenturyPreview,
  observeCenturyGrid,
} from './century-browser'
import { enqueue, reconcileHallEvidence, type Queue } from './core'

const origin = 'https://www.centuryasia.com.tw'
const url = origin + '/Movie/GetSeatView/Nangang/0000001/2026-11-27/12-20/0014'
const payload = {
  status: true,
  Data: [{ row: '1', cols: [{ row: '1', colname: '01', seatkind: '0' }] }],
}
const start = performance.now()
await withPublicBrowser(origin, async (page) => {
  // Synthetic response, never reaches the operator.
  await page.route(url, (route) =>
    route.fulfill({ json: payload, headers: { 'access-control-allow-origin': '*' } }),
  )
  await page.setContent(`
    <div class="row-right row-6">
      <div class="booktime active">11.27</div>
      <div class="hallandtime"><div class="hall">14廳｜2D</div><div class="time">12:20</div></div>
      <div class="hallandtime" hidden><div class="hall">15廳｜2D</div><div class="time">13:00</div></div>
      <button id="preview">場次座位預覽</button>
    </div>
    <script>document.querySelector('#preview').onclick = () => fetch('${url}')</script>
  `)
  const candidates = await visibleCenturyScreenings(page)
  assert.equal(candidates.length, 1)
  const { screening, grid } = await observeCenturyGrid(
    page,
    candidates[0],
    'centuryasia-nangang',
    1,
  )
  assert.equal(screening.url, url)
  const q: Queue = { schema: 1, entries: {} }
  assert.equal(enqueue(q, [screening.url, screening.url], new Set()).added, 1)
  const entry = Object.values(q.entries)[0]
  entry.result.grid = grid
  reconcileHallEvidence(q)
  assert.equal(entry.result.status, 'needs-review')
  assert.equal(entry.result.grid.seatPositions.length, 1)
  // A preview can open in a separate page. Context-level routing and response
  // observation must still require the exact hall/date/time identity.
  const popupUrl = url.replace('12-20', '14-30')
  await page.context().route(popupUrl, (route) => route.fulfill({ json: payload }))
  await page.setContent(`
    <div class="row-right row-6">
      <div class="booktime active">11.27</div>
      <div class="hallandtime"><div class="hall">14廳｜2D</div><div class="time">14:30</div></div>
      <a href="${popupUrl}" target="_blank">場次座位預覽</a>
    </div>
  `)
  const popupCandidates = await visibleCenturyScreenings(page)
  assert.equal(popupCandidates.length, 1)
  const popup = await observeCenturyGrid(page, popupCandidates[0], 'centuryasia-nangang', 1)
  assert.equal(popup.screening.url, popupUrl)
  assert.equal(enqueue(q, [popup.screening.url], new Set()).added, 1)
  Object.values(q.entries)[1].result.grid = popup.grid
  reconcileHallEvidence(q)
  assert.deepEqual(
    Object.values(q.entries).map((item) => item.result.status),
    ['verified-candidate', 'verified-candidate'],
  )
  // A screening selection may preload the preview before the preview click.
  const preloadUrl = url.replace('12-20', '16-30')
  await page.route(preloadUrl, (route) =>
    route.fulfill({ json: payload, headers: { 'access-control-allow-origin': '*' } }),
  )
  await page.setContent(`
    <div class="row-right row-6">
      <div class="booktime active">11.27</div>
      <div class="hallandtime"><div class="hall">14廳｜2D</div><div class="time" id="time">16:30</div></div>
      <button id="preview" disabled>場次座位預覽</button>
    </div>
    <script>
      document.querySelector('#time').onclick = async () => {
        await fetch('${preloadUrl}');
        document.querySelector('#preview').disabled = false;
      };
    </script>
  `)
  const preloaded = await visibleCenturyScreenings(page)
  assert.equal(preloaded.length, 1)
  assert.equal(
    (await observeCenturyPreview(page, preloaded[0], 'centuryasia-nangang')).url,
    preloadUrl,
  )
  await assert.rejects(
    observeCenturyPreview(page, { ...candidates[0], hallNumber: 999 }, 'centuryasia-nangang'),
    /stale-visible-screening/,
  )
})
console.log(
  JSON.stringify({
    fixture: 'century-public-preview',
    pass: true,
    ms: Math.round(performance.now() - start),
  }),
)
