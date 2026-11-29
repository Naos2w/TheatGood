import { describe, expect, it } from 'vitest'
import { reviewedOrigins } from './source-review'

describe('static collector source review guard', () => {
  it('defaults to no automated origins', () => {
    expect(reviewedOrigins([]).size).toBe(0)
  })
  it('rejects unsupported, incomplete and unapproved evidence', () => {
    const fixture = {
      origin: 'https://www.centuryasia.com.tw',
      reviewedAt: '2026-01-01',
      evidenceUrl: 'https://www.centuryasia.com.tw/fixture',
      automatedReadAllowed: true,
    }
    for (const item of [
      {},
      { ...fixture, automatedReadAllowed: false },
      { ...fixture, evidenceUrl: 'https://example.com' },
      { ...fixture, origin: 'https://example.com' },
      { ...fixture, reviewedAt: 'invalid' },
      { ...fixture, reviewedAt: '2999-01-01' },
    ])
      expect(() => reviewedOrigins([item])).toThrow()
    // Synthetic fixture validates the schema only; does not authorise a live request.
    expect([...reviewedOrigins([fixture])]).toEqual([fixture.origin])
  })
})
