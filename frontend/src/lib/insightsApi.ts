import { API_BASE } from './apiBase'
import type { Comparison, InsightResponse, TravelPreference } from '../types'
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown): value is string => typeof value === 'string'
const nullableNumber = (value: unknown) => value === null || (typeof value === 'number' && Number.isFinite(value))
const list = (value: unknown, check: (item: unknown) => boolean) => Array.isArray(value) && value.every(check)

export function isComparison(value: unknown): value is Comparison {
  if (!record(value) || typeof value.can_explain !== 'boolean' || typeof value.total_offer_count !== 'number'
    || !list(value.notes, text) || !Array.isArray(value.candidates) || value.candidates.length > 5) return false
  if (!value.candidates.every(candidate => record(candidate) && text(candidate.offer_id) && text(candidate.label)
    && text(candidate.airline) && text(candidate.currency) && /^[A-Z]{3}$/.test(candidate.currency)
    && text(candidate.total_amount) && /^\d+(\.\d+)?$/.test(candidate.total_amount) && Number.isFinite(Number(candidate.total_amount))
    && nullableNumber(candidate.total_duration_minutes) && nullableNumber(candidate.total_stops) && list(candidate.categories, text))) return false
  const ids = new Set(value.candidates.map(candidate => candidate.offer_id))
  return list(value.differences, difference => record(difference) && text(difference.id)
    && ids.has(difference.offer_id) && ids.has(difference.relative_to_id)
    && (difference.currency === null || text(difference.currency))
    && (difference.price_difference === null || (text(difference.price_difference) && /^-?\d+(\.\d+)?$/.test(difference.price_difference)))
    && nullableNumber(difference.duration_difference_minutes) && nullableNumber(difference.stop_difference)
    && text(difference.price_text) && text(difference.duration_text) && text(difference.stops_text))
}

export async function requestInsight(comparisonId: string, preference: TravelPreference, preferenceText: string,
  comparison: Comparison, signal: AbortSignal): Promise<InsightResponse> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}/api/insights`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ comparison_id: comparisonId, preference, preference_text: preferenceText }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(40_000)]),
    })
  } catch {
    throw new Error('AI insight could not be reached or timed out. Your factual comparison is still available.')
  }
  if (!response.ok) {
    const messages: Record<number, string> = {
      410: 'This comparison expired. Refresh flight offers to compare again.',
      422: 'There are not enough comparable offers, or a preference is missing. Check the comparison below.',
      503: 'AI insights are not configured. Your factual comparison is still available.',
      502: 'We couldn’t create an AI explanation. Your factual comparison is still available.',
      504: 'AI insight timed out. Your factual comparison is still available.',
    }
    const error = new Error(messages[response.status] ?? 'AI insight is unavailable. Your factual comparison is still available.')
    throw Object.assign(error, { expired: response.status === 410 })
  }
  try {
    const result: InsightResponse = await response.json()
    if (result.comparison_id !== comparisonId || result.preference !== preference || !record(result.insight)) throw new Error()
    const insight = result.insight
    if (!text(insight.summary) || !text(insight.limitations) || typeof insight.test_inventory !== 'boolean' || !Array.isArray(insight.points) || !insight.points.length) throw new Error()
    const candidates = new Set(comparison.candidates.map(candidate => candidate.offer_id))
    for (const point of insight.points) {
      if (!record(point) || !candidates.has(point.candidate_id as string) || !text(point.explanation)
        || !Array.isArray(point.difference_ids) || !point.difference_ids.length
        || !point.difference_ids.every(id => comparison.differences.some(difference => difference.id === id && difference.offer_id === point.candidate_id))) throw new Error()
    }
    return result
  } catch {
    throw new Error('AI returned an unexpected explanation. Your factual comparison is still available.')
  }
}
