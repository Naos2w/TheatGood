import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { type Queue } from './core'

describe('Broadway offline batch import', () => {
  it('isolates malformed observations and checkpoints subsequent valid candidates', () => {
    const tempRoot = resolve('.tmp/cinema-collector')
    mkdirSync(tempRoot, { recursive: true })
    const dir = mkdtempSync(join(tempRoot, 'import-test-'))
    try {
      const checkpoint = join(dir, '.tmp/cinema-collector')
      mkdirSync(checkpoint, { recursive: true })
      const input = join(dir, 'synthetic.json')
      const prefix =
        'https://www.broadway-cineplex.com.tw/quick-view.html?obj=Zhubei,0001004,2026-01-01,'
      const valid = prefix + '13-10,0012'
      // Synthetic geometry, deliberately not a real auditorium or a live request.
      const rows = [
        {
          left: '1',
          right: '1',
          cells: Array.from({ length: 89 }, (_, i) => ({ kind: 'seat', label: String(i + 1) })),
        },
      ]
      writeFileSync(
        input,
        JSON.stringify([
          null,
          { url: 'not-a-url' },
          { url: valid + '&token=synthetic-secret' },
          {
            url: 'https://www.centuryasia.com.tw/Movie/GetSeatView/Nangang/0001286/2026-01-01/12-20/0025',
          },
          { url: prefix + '10-10,0012', observedAt: { malformed: true }, rows },
          { url: valid, observedAt: '2026-01-01T00:00:00Z', rows },
        ]),
      )
      const output = JSON.parse(
        execFileSync(
          process.execPath,
          ['--import', 'tsx', resolve('scripts/cinema-collector/import-broadway.ts'), input],
          { cwd: dir, encoding: 'utf8', timeout: 20_000 },
        ),
      )
      expect(output.dedup).toEqual({ added: 2, duplicate: 0, known: 0, rejected: 4 })
      expect(output.outcomes.map((o: { status: string }) => o.status)).toEqual([
        'missing-provenance-or-capacity',
        'capacity-verified',
      ])
      const raw = readFileSync(join(checkpoint, 'queue.json'), 'utf8')
      const queue = JSON.parse(raw) as Queue
      expect(Object.keys(queue.entries)).toHaveLength(2)
      expect(Object.values(queue.entries).filter((e) => e.result.grid)).toHaveLength(1)
      expect(raw).not.toContain('synthetic-secret')
      expect(raw).not.toContain('malformed')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)
})
