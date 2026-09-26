import type { Fare, FareResponse, SearchWindow } from '../types'
import { isDate } from './dates'
import { planRequests } from './discovery'

const API_BASE = 'http://127.0.0.1:8000'

export async function checkHealth(signal: AbortSignal): Promise<boolean> {
  const response = await fetch(`${API_BASE}/api/health`, { signal })
  return response.ok && (await response.json()).status === 'ok'
}

function isFare(value: unknown): value is Fare {
  if (!value || typeof value !== 'object') return false
  const fare = value as Fare
  return typeof fare.depart_date === 'string' && isDate(fare.depart_date)
    && typeof fare.return_date === 'string' && isDate(fare.return_date)
    && typeof fare.price === 'number' && Number.isFinite(fare.price) && fare.price >= 0
    && Number.isInteger(fare.stops) && fare.stops >= 0
    && (fare.duration_minutes === null || (Number.isInteger(fare.duration_minutes) && fare.duration_minutes >= 0))
    && typeof fare.observed_at === 'string' && Number.isFinite(Date.parse(fare.observed_at))
    && (fare.provider === null || typeof fare.provider === 'string')
}

const errors: Record<number, string> = {
  422: 'These search details could not be accepted. Check your airports, dates, and currency.',
  503: 'Fare search is not configured yet. Please try again once the service is ready.',
  502: 'The fare provider is unavailable right now. Please try again shortly.',
  504: 'The fare provider took too long to respond. Please try again.',
  429: 'Too many searches at once. Please wait a moment and try again.',
}

export async function discoverFares(search: SearchWindow, signal: AbortSignal): Promise<Fare[]> {
  const fares: Fare[] = []
  // Sequential requests avoid a burst against the provider. Fail the entire search
  // rather than labeling cells missing when part of the window was not fetched.
  for (const anchor of planRequests(search)) {
    const query = new URLSearchParams({ origin: search.origin, destination: search.destination,
      currency: search.currency, ...anchor })
    const timeout = AbortSignal.timeout(30_000)
    let response: Response
    try {
      response = await fetch(`${API_BASE}/api/fares?${query}`, { signal: AbortSignal.any([signal, timeout]) })
    } catch {
      if (signal.aborted) throw new Error('Search cancelled.')
      if (timeout.aborted) throw new Error('The search took too long. Please try again.')
      throw new Error('Cannot reach FlightWindow. Check your connection and make sure the backend is running.')
    }
    if (!response.ok) throw new Error(errors[response.status] ?? 'Fare search is unavailable. Please try again.')
    let data: FareResponse
    try {
      data = await response.json()
      if (!data || data.origin !== search.origin || data.destination !== search.destination
        || data.currency !== search.currency || !Array.isArray(data.fares) || !data.fares.every(isFare)) throw new Error()
    } catch {
      throw new Error('The fare service returned an unexpected response. Please try again.')
    }
    fares.push(...data.fares)
  }
  return fares
}
