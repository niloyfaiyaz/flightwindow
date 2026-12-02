import { API_BASE } from './apiBase'
import type { FlightResponse, FlightSearch } from '../types'
import { isComparison } from './insightsApi'

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown) => typeof value === 'string' && value.length > 0
const optionalText = (value: unknown) => value === null || typeof value === 'string'
const minutes = (value: unknown) => value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0)
const count = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0
const timestamp = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value))
const array = (value: unknown, check: (item: unknown) => boolean) => Array.isArray(value) && value.every(check)
function airport(value: unknown): boolean {
  return record(value) && typeof value.iata_code === 'string' && /^[A-Z]{3}$/.test(value.iata_code)
    && text(value.name) && optionalText(value.time_zone)
}
function segment(value: unknown): boolean {
  return record(value) && airport(value.origin) && airport(value.destination)
    && timestamp(value.departing_at) && timestamp(value.arriving_at) && minutes(value.duration_minutes)
    && text(value.marketing_airline) && text(value.operating_airline) && optionalText(value.flight_number)
    && array(value.stops, stop => record(stop) && airport(stop.airport) && minutes(stop.duration_minutes))
    && array(value.passengers, passenger => record(passenger) && optionalText(passenger.cabin_class)
      && (passenger.baggages === null || array(passenger.baggages, bag => record(bag) && text(bag.type) && count(bag.quantity))))
}
export function isJourney(value: unknown): boolean {
  return record(value) && airport(value.origin) && airport(value.destination)
    && timestamp(value.departing_at) && timestamp(value.arriving_at) && minutes(value.duration_minutes) && (value.stops === null || count(value.stops))
    && Array.isArray(value.segments) && value.segments.length > 0 && value.segments.every(segment)
    && array(value.layovers, layover => record(layover) && airport(layover.arrival_airport)
      && airport(layover.departure_airport) && minutes(layover.duration_minutes))
}
export function isFlightResponse(value: unknown): value is FlightResponse {
  return record(value) && typeof value.live_mode === 'boolean'
    && (value.comparison_id === undefined || typeof value.comparison_id === 'string')
    && (value.comparison === undefined || isComparison(value.comparison))
    && array(value.offers, offer =>
    record(offer) && text(offer.id) && text(offer.airline)
    && typeof offer.total_amount === 'string' && /^\d+(\.\d+)?$/.test(offer.total_amount)
    && Number.isFinite(Number(offer.total_amount))
    && typeof offer.currency === 'string' && /^[A-Z]{3}$/.test(offer.currency)
    && offer.live_mode === value.live_mode && isJourney(offer.outbound) && isJourney(offer.inbound)
    && (offer.expires_at === null || timestamp(offer.expires_at)))
}

export async function searchFlights(input: FlightSearch, signal: AbortSignal): Promise<FlightResponse> {
  const timeout = AbortSignal.timeout(45_000)
  let response: Response
  try {
    response = await fetch(`${API_BASE}/api/flights`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
      signal: AbortSignal.any([signal, timeout]),
    })
  } catch {
    throw new Error(signal.aborted ? 'Detailed search cancelled.' : timeout.aborted
      ? 'Detailed flight search took too long. Please try again.'
      : 'Cannot reach FlightWindow. Check that the backend is running and try again.')
  }
  if (!response.ok) {
    const messages: Record<number, string> = {
      422: 'These dates or route could not be accepted for detailed search.',
      503: 'Detailed search is not configured. Add the Duffel token to the backend environment.',
      502: 'The detailed flight provider is unavailable. Check the server configuration or try again shortly.',
      504: 'The detailed flight provider took too long. Please try again.',
    }
    throw new Error(messages[response.status] ?? 'Detailed flight search is unavailable. Please try again.')
  }
  try {
    const data: unknown = await response.json()
    if (!isFlightResponse(data)) throw new Error()
    return data
  } catch {
    throw new Error('The detailed flight service returned an unexpected response. Please try again.')
  }
}
