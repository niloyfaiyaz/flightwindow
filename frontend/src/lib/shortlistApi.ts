import type { ShortlistResult } from '../types'
import { API_BASE } from './apiBase'
import { isComparison } from './insightsApi'

export async function compareShortlist(offerIds: string[], signal: AbortSignal): Promise<ShortlistResult> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}/api/shortlist/compare`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ offer_ids: offerIds }), signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) })
  } catch {
    throw new Error('Cannot reach FlightWindow to compare your shortlist. Please try again.')
  }
  if (!response.ok) {
    const messages: Record<number, string> = {
      410: 'Some shortlisted options expired on the server. Reopen their dates, pin them again and compare.',
      422: 'These options can’t be compared together. Shortlists hold 2–5 options for one route.',
    }
    throw new Error(messages[response.status] ?? 'Shortlist comparison is unavailable. Please try again.')
  }
  try {
    const data: unknown = await response.json()
    const result = data as ShortlistResult
    if (!data || typeof result.comparison_id !== 'string' || typeof result.live_mode !== 'boolean' || !isComparison(result.comparison)) throw new Error()
    return result
  } catch {
    throw new Error('The shortlist comparison returned an unexpected response. Please try again.')
  }
}
