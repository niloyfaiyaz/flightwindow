import { afterEach, expect, it, vi } from 'vitest'
import { offer } from '../test/flightFixtures'
import { isFlightResponse, searchFlights } from './flightsApi'
const input = { origin: 'SFO', destination: 'SIN', departure_date: '2026-10-14', return_date: '2026-10-22', cabin_class: 'economy', adults: 1 } as const
const response = { live_mode: false, offers: [offer] }
afterEach(() => vi.unstubAllGlobals())
it('POSTs exact dates, economy and one adult without provider credentials', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(response)))
  vi.stubGlobal('fetch', fetcher)
  expect(await searchFlights(input, new AbortController().signal)).toEqual(response)
  const [url, options] = fetcher.mock.calls[0]
  expect(url).toBe('http://127.0.0.1:8000/api/flights')
  expect(options.method).toBe('POST')
  expect(options.headers).toEqual({ 'Content-Type': 'application/json' })
  expect(JSON.parse(options.body)).toEqual(input)
})
it.each([422, 502, 503, 504, 500])('sanitizes HTTP %s', async status => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('private stack trace', { status })))
  await expect(searchFlights(input, new AbortController().signal)).rejects.not.toThrow('private stack trace')
})
it('accepts empty and live-mode results but rejects malformed offers and conflicting modes', () => {
  expect(isFlightResponse({ live_mode: false, offers: [] })).toBe(true)
  expect(isFlightResponse({ live_mode: true, offers: [{ ...offer, live_mode: true }] })).toBe(true)
  expect(isFlightResponse({ offers: [] })).toBe(false)
  expect(isFlightResponse({ live_mode: false, offers: [{}] })).toBe(false)
  expect(isFlightResponse({ live_mode: true, offers: [offer] })).toBe(false)
  expect(isFlightResponse({ ...response, offers: [{ ...offer, total_amount: 'NaN' }] })).toBe(false)
})
it('handles invalid JSON and network failures', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('invalid')))
  await expect(searchFlights(input, new AbortController().signal)).rejects.toThrow('unexpected response')
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('private details')))
  await expect(searchFlights(input, new AbortController().signal)).rejects.toThrow('Cannot reach')
})
it('handles cancellation without exposing raw errors', async () => {
  const controller = new AbortController(); controller.abort()
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('private details')))
  await expect(searchFlights(input, controller.signal)).rejects.toThrow('cancelled')
})
