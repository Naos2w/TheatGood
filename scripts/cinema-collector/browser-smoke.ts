import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { observedPreviewLinks, readBroadwayRows, withPublicBrowser } from './browser'
import { parseBroadwayRows } from './core'

const start = performance.now()
const url =
  'https://www.broadway-cineplex.com.tw/quick-view.html?obj=Zhubei,0000984,2026-11-26,10-20,0001'
await withPublicBrowser('https://www.broadway-cineplex.com.tw', async (page) => {
  // Synthetic local fixture only; no operator request or login.
  await page.setContent(`
    <a href="${url}">public view</a>
    <a href="${url}">duplicate</a>
    <a hidden href="${url.replace('0001', '0002')}">hidden</a>
    <a href="https://www.broadway-cineplex.com.tw/book.html">booking</a>
    <div class="row"><span>1</span><span class="seat" data-status="fixture-status">01</span><span class="gap"></span><span class="wheelchair"></span><span>1</span></div>
  `)
  assert.deepEqual(await observedPreviewLinks(page), [url])
  const contract = {
    row: '.row',
    cell: 'span',
    seat: '.seat',
    gap: '.gap',
    wheelchair: '.wheelchair',
  }
  const rows = await readBroadwayRows(page, contract)
  assert.deepEqual(parseBroadwayRows(rows, 2), {
    gridRows: 1,
    gridColumns: 3,
    seatPositions: [['1-01', 1, 1]],
    wheelchairPositions: [[1, 3]],
  })
  assert(!JSON.stringify(rows).includes('fixture-status'))
  await page.locator('.gap').evaluate((cell) => cell.classList.add('seat'))
  assert.throws(
    () =>
      parseBroadwayRows(
        rows.map((r) => ({
          ...r,
          cells: r.cells.map((c) => (c.kind === 'gap' ? { kind: 'unknown' } : c)),
        })),
        2,
      ),
    /unknown-seat-kind/,
  )
  const conflict = await readBroadwayRows(page, contract)
  assert.throws(() => parseBroadwayRows(conflict, 2), /unknown-seat-kind/)
})
console.log(
  JSON.stringify({
    fixture: 'isolated-Chrome',
    pass: true,
    ms: Math.round(performance.now() - start),
  }),
)
