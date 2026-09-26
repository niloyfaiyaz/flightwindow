import { afterEach, expect, it, vi } from 'vitest'
import { comparison, comparisonId, insightResponse } from '../test/insightFixtures'
import { isComparison, requestInsight } from './insightsApi'

afterEach(() => vi.unstubAllGlobals())
const request = () => requestInsight(comparisonId, 'fewest_stops', 'Prefer fewer connections.', comparison, new AbortController().signal)
it('sends only a server reference and preferences, never client facts or credentials', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(insightResponse)))
  vi.stubGlobal('fetch', fetcher)
  expect(await request()).toEqual(insightResponse)
  const [url, options] = fetcher.mock.calls[0]
  expect(url).toBe('http://127.0.0.1:8000/api/insights')
  expect(JSON.parse(options.body)).toEqual({ comparison_id: comparisonId, preference: 'fewest_stops', preference_text: 'Prefer fewer connections.' })
  expect(options.headers).toEqual({ 'Content-Type': 'application/json' })
})
it.each([410, 422, 502, 503, 504, 500])('sanitizes HTTP %s errors', async status => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('private upstream response', { status })))
  await expect(request()).rejects.not.toThrow('private upstream response')
})
it('rejects unrecognized candidate, evidence and comparison references', async () => {
  for (const response of [
    { ...insightResponse, comparison_id: 'another' },
    { ...insightResponse, insight: { ...insightResponse.insight, points: [{ candidate_id: 'invented', explanation: 'x', difference_ids: ['D2'] }] } },
    { ...insightResponse, insight: { ...insightResponse.insight, points: [{ candidate_id: 'off_fast', explanation: 'x', difference_ids: ['D1'] }] } },
  ]) {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(response))))
    await expect(request()).rejects.toThrow('unexpected explanation')
  }
})
it('handles invalid JSON and network failure', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('invalid')))
  await expect(request()).rejects.toThrow('unexpected explanation')
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('private details')))
  await expect(request()).rejects.toThrow('could not be reached or timed out')
})
it('validates deterministic response shapes, including null comparisons', () => {
  expect(isComparison(comparison)).toBe(true)
  expect(isComparison({ ...comparison, differences: [{ ...comparison.differences[0], price_difference: null, currency: null }] })).toBe(true)
  expect(isComparison({ ...comparison, candidates: [{}] })).toBe(false)
  expect(isComparison({ ...comparison, differences: [{ ...comparison.differences[0], offer_id: 'invented' }] })).toBe(false)
})
it('identifies expired snapshots for recovery without exposing upstream details', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('private', { status: 410 })))
  await expect(request()).rejects.toMatchObject({ expired: true, message: 'This comparison expired. Refresh flight offers to compare again.' })
})
