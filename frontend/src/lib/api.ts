import type { Fare, FareResponse, SearchWindow } from '../types'
import { isDate } from './dates'
import { planRequests, type FareRequest } from './discovery'

import { API_BASE } from './apiBase'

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

async function fetchBlock(search: SearchWindow, anchor: FareRequest, signal: AbortSignal): Promise<Fare[]> {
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
      || data.currency !== search.currency || !Array.isArray(data.fares) || !data.fares.every(isFare)
      || ![data.origin_city, data.destination_city].every(code => code === undefined || code === null || (typeof code === 'string' && /^[A-Z]{3}$/.test(code)))) throw new Error()
  } catch {
    throw new Error('The fare service returned an unexpected response. Please try again.')
  }
  const scope = { origin_city: data.origin_city ?? null, destination_city: data.destination_city ?? null }
  return scope.origin_city || scope.destination_city ? data.fares.map(fare => ({ ...fare, ...scope })) : data.fares
}

/**
 * Fetch every week block for the window with a small worker pool (the backend
 * caches blocks, so repeated or overlapping searches are cheap). Concurrency 1
 * keeps the original strictly sequential behaviour. Any failure fails the whole
 * search and cancels the remaining blocks, so a missing block is never shown as
 * "no observation".
 */
export async function discoverFares(search: SearchWindow, signal: AbortSignal, concurrency = 1): Promise<Fare[]> {
  const queue = planRequests(search)
  const internal = new AbortController()
  const linked = AbortSignal.any([signal, internal.signal])
  const fares: Fare[] = []
  const state: { failure: Error | null } = { failure: null }
  async function worker() {
    while (queue.length && !state.failure) {
      const anchor = queue.shift()!
      try {
        fares.push(...await fetchBlock(search, anchor, linked))
      } catch (reason) {
        // Keep the first real error; sibling cancellations are a consequence of it.
        if (!state.failure) { state.failure = reason instanceof Error ? reason : new Error('Fare search is unavailable. Please try again.'); internal.abort() }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, queue.length)) }, worker))
  if (state.failure) throw signal.aborted ? new Error('Search cancelled.') : state.failure
  return fares
}
