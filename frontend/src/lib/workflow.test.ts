import { afterEach, expect, it, vi } from 'vitest'
import { discoverFares } from './api'
import { applyPreset, loadSavedPresets, storeSavedPresets } from './presets'
import { routeKeyForLegs, validateLegs } from './multiCity'
import { isMultiCityResponse } from './multiCityApi'
import { fetchConfig, DEFAULT_CONFIG } from './configApi'
import { validateSearch } from './search'
import { offer } from '../test/flightFixtures'
import type { Preset, SearchWindow } from '../types'

afterEach(() => vi.unstubAllGlobals())
const search: SearchWindow = { origin: 'SFO', destination: 'SIN', currency: 'USD',
  departStart: '2026-10-14', departEnd: '2026-10-27', returnStart: '2026-11-01', returnEnd: '2026-11-14' }
const ok = () => new Response(JSON.stringify({ origin: 'SFO', destination: 'SIN', currency: 'USD', fares: [] }))

it('runs discovery blocks with bounded concurrency', async () => {
  let active = 0, peak = 0
  vi.stubGlobal('fetch', vi.fn(async () => {
    active++; peak = Math.max(peak, active)
    await new Promise(resolve => setTimeout(resolve, 5))
    active--
    return ok()
  }))
  await discoverFares(search, new AbortController().signal, 2)
  expect(fetch).toHaveBeenCalledTimes(4)
  expect(peak).toBe(2)
})

it('cancels sibling blocks and reports the first real failure', async () => {
  const signals: AbortSignal[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    signals.push(init.signal!)
    if (signals.length === 1) return new Response('', { status: 502 })
    return new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
  }))
  await expect(discoverFares(search, new AbortController().signal, 2)).rejects.toThrow('provider is unavailable')
  expect(signals[1].aborted).toBe(true)
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('applies relative presets from today and keeps unspecified values', () => {
  const preset: Preset = { id: 'p', name: 'P', origin: null, destination: 'LHR', depart_in_days: [10, 12], trip_length_days: [3, 5],
    currency: null, adults: 2, cabin_class: null, max_connections: 0 }
  const result = applyPreset(preset, { ...search, origin: 'JFK' }, { adults: 1, cabinClass: 'business', maxConnections: null }, '2026-12-01')
  expect(result.search).toMatchObject({ origin: 'JFK', destination: 'LHR', currency: 'USD', departStart: '2026-12-11',
    departEnd: '2026-12-13', returnStart: '2026-12-14', returnEnd: '2026-12-18' })
  expect(result.options).toEqual({ adults: 2, cabinClass: 'business', maxConnections: 0 })
})

it('survives unavailable browser storage', () => {
  vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } })
  expect(loadSavedPresets()).toEqual([])
  expect(() => storeSavedPresets([])).not.toThrow()
})

it('uses the configured window limit', () => {
  expect(validateSearch(search, 14)).toEqual({})
  expect(validateSearch(search, 7).departEnd).toContain('at most 7 dates')
})

it('validates multi-city legs in order and builds a route key', () => {
  const legs = [{ origin: 'SFO', destination: 'LHR', departure_date: '2026-10-14' },
    { origin: 'LHR', destination: 'LHR', departure_date: '2026-10-10' }]
  const { errors, message } = validateLegs(legs, 4)
  expect(message).toBe('')
  expect(errors[1]).toEqual({ destination: 'Choose a different destination.', departure_date: 'Must be on or after the previous leg.' })
  expect(validateLegs(legs.slice(0, 1), 4).message).toContain('at least two')
  expect(routeKeyForLegs(legs)).toBe('SFO-LHR|LHR-LHR')
})

it('accepts only multi-city responses with one journey per leg', () => {
  const comparison = { candidates: [], differences: [], notes: [], can_explain: false, total_offer_count: 1 }
  const trip = { ...offer, journeys: [offer.outbound, offer.inbound] }
  const value = { live_mode: false, comparison_id: 'c', comparison, offers: [trip] }
  expect(isMultiCityResponse(value, 2)).toBe(true)
  expect(isMultiCityResponse(value, 3)).toBe(false)
})

it('falls back to default config when the backend is unreachable or malformed', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
  expect(await fetchConfig(new AbortController().signal)).toBe(DEFAULT_CONFIG)
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ search: 1 }))))
  expect(await fetchConfig(new AbortController().signal)).toBe(DEFAULT_CONFIG)
})

it('carries city-wide fare scope from the response onto fares', async () => {
  const { fareScope } = await import('./matrix')
  const row = { depart_date: '2026-10-14', return_date: '2026-11-01', price: 400, stops: 0, duration_minutes: null,
    observed_at: '2026-09-23T14:43:22Z', provider: null }
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ origin: 'SFO', destination: 'SIN', currency: 'USD',
    fares: [row], origin_city: null, destination_city: 'XSP' }))))
  const fares = await discoverFares({ ...search, departEnd: '2026-10-14', returnEnd: '2026-11-01' }, new AbortController().signal)
  expect(fareScope(fares)).toEqual({ origin: null, destination: 'XSP' })
  expect(fareScope([row])).toEqual({ origin: null, destination: null })
})

it('rejects malformed city scope codes', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ origin: 'SFO', destination: 'SIN', currency: 'USD',
    fares: [], destination_city: 'london' }))))
  await expect(discoverFares(search, new AbortController().signal)).rejects.toThrow('unexpected response')
})
