import type { MultiCityResponse, MultiCitySearch } from '../types'
import { API_BASE } from './apiBase'
import { isJourney } from './flightsApi'
import { isComparison } from './insightsApi'

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)

export function isMultiCityResponse(value: unknown, legs: number): value is MultiCityResponse {
  return record(value) && typeof value.live_mode === 'boolean' && typeof value.comparison_id === 'string'
    && isComparison(value.comparison) && Array.isArray(value.offers)
    && value.offers.every(offer => record(offer) && typeof offer.id === 'string' && offer.id.length > 0
      && typeof offer.airline === 'string' && typeof offer.total_amount === 'string' && /^\d+(\.\d+)?$/.test(offer.total_amount)
      && typeof offer.currency === 'string' && /^[A-Z]{3}$/.test(offer.currency) && offer.live_mode === value.live_mode
      && Array.isArray(offer.journeys) && offer.journeys.length === legs && offer.journeys.every(isJourney))
}

export async function searchMultiCity(input: MultiCitySearch, signal: AbortSignal): Promise<MultiCityResponse> {
  const timeout = AbortSignal.timeout(45_000)
  let response: Response
  try {
    response = await fetch(`${API_BASE}/api/multi-city`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input), signal: AbortSignal.any([signal, timeout]) })
  } catch {
    throw new Error(signal.aborted ? 'Search cancelled.' : timeout.aborted
      ? 'Multi-city search took too long. Please try again.'
      : 'Cannot reach FlightWindow. Check that the backend is running and try again.')
  }
  if (!response.ok) {
    const messages: Record<number, string> = {
      422: 'These legs could not be accepted. Check airports, dates (in order) and the number of legs.',
      503: 'Detailed search is not configured. Add the Duffel token to the backend environment.',
      502: 'The detailed flight provider is unavailable. Please try again shortly.',
      504: 'The detailed flight provider took too long. Please try again.',
    }
    throw new Error(messages[response.status] ?? 'Multi-city search is unavailable. Please try again.')
  }
  try {
    const data: unknown = await response.json()
    if (!isMultiCityResponse(data, input.legs.length)) throw new Error()
    return data
  } catch {
    throw new Error('The flight service returned an unexpected response. Please try again.')
  }
}
