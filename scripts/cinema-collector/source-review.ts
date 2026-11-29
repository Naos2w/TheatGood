/** Explicit operator review evidence is required for automated live requests.
 * This is a guard, not a grant of rights. Reuse/publishing approval is separate.
 */
const supported = new Set([
  'https://www.centuryasia.com.tw',
  'https://www.broadway-cineplex.com.tw',
])

export function reviewedOrigins(input: unknown): Set<string> {
  if (!Array.isArray(input)) throw new Error('invalid-source-review')
  const result = new Set<string>()
  for (const item of input) {
    if (!item || typeof item !== 'object') throw new Error('invalid-source-review')
    const { origin, reviewedAt, evidenceUrl, automatedReadAllowed } = item
    if (
      typeof origin !== 'string' ||
      !supported.has(origin) ||
      typeof reviewedAt !== 'string' ||
      !Number.isFinite(Date.parse(reviewedAt)) ||
      Date.parse(reviewedAt) > Date.now() ||
      typeof evidenceUrl !== 'string' ||
      new URL(evidenceUrl).origin !== origin ||
      automatedReadAllowed !== true
    )
      throw new Error('invalid-source-review')
    result.add(origin)
  }
  return result
}
