// Synthetic inputs for tests only; never imported by the application.
import type { Airport, FlightOffer, Journey, MatrixCell, SearchWindow } from '../types'
const sfo: Airport = { iata_code: 'SFO', name: 'San Francisco', time_zone: 'America/Los_Angeles' }
const sin: Airport = { iata_code: 'SIN', name: 'Singapore', time_zone: 'Asia/Singapore' }
function journey(origin: Airport, destination: Airport, date: string, duration: number): Journey {
  return { origin, destination, departing_at: `${date}T10:00:00`, arriving_at: `${date}T22:00:00`,
    duration_minutes: duration, stops: 0, layovers: [], segments: [{ origin, destination,
      departing_at: `${date}T10:00:00`, arriving_at: `${date}T22:00:00`, duration_minutes: duration,
      marketing_airline: 'Test Airline', operating_airline: 'Test Operator', flight_number: 'TA123',
      passengers: [{ cabin_class: 'economy', baggages: [{ type: 'checked', quantity: 1 }] }], stops: [] }] }
}
export const offer: FlightOffer = { id: 'off_test', total_amount: '745.73', currency: 'USD', airline: 'Test Airline',
  outbound: journey(sfo, sin, '2026-10-14', 1000), inbound: journey(sin, sfo, '2026-10-22', 1000),
  live_mode: false, expires_at: '2026-09-26T15:00:00Z' }
export const search: SearchWindow = { origin: 'SFO', destination: 'SIN', currency: 'USD',
  departStart: '2026-10-14', departEnd: '2026-10-15', returnStart: '2026-10-22', returnEnd: '2026-10-23' }
export const cell: MatrixCell = { key: '2026-10-14/2026-10-22', departDate: '2026-10-14', returnDate: '2026-10-22',
  available: true, lowest: true, observations: [], fare: { depart_date: '2026-10-14', return_date: '2026-10-22',
    price: 693, stops: 0, duration_minutes: 1945, observed_at: '2026-09-23T14:43:22Z', provider: 'Test seller' } }
