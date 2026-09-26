import { afterEach, expect, it, vi } from 'vitest'
import { discoverFares } from './api'
import type { SearchWindow } from '../types'

const search: SearchWindow = { origin: 'SFO', destination: 'SIN', currency: 'USD',
  departStart: '2026-10-14', departEnd: '2026-10-27', returnStart: '2026-11-01', returnEnd: '2026-11-14' }
const response = { origin: 'SFO', destination: 'SIN', currency: 'USD', fares: [] }
afterEach(() => vi.unstubAllGlobals())

it('calls the backend four times for a 14 by 14 window without credentials', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(response)))
  // Fresh responses are needed because a response body can only be read once.
  fetcher.mockImplementation(async () => new Response(JSON.stringify(response)))
  vi.stubGlobal('fetch', fetcher)
  expect(await discoverFares(search, new AbortController().signal)).toEqual([])
  expect(fetcher).toHaveBeenCalledTimes(4)
  for (const [url] of fetcher.mock.calls) {
    expect(String(url)).toContain('http://127.0.0.1:8000/api/fares?origin=SFO&destination=SIN&currency=USD')
    expect(String(url)).not.toContain('token')
  }
})

it.each([422, 429, 502, 503, 504, 500])('sanitizes HTTP %s errors and stops remaining calls', async status => {
  const fetcher = vi.fn().mockResolvedValue(new Response('private stack trace', { status }))
  vi.stubGlobal('fetch', fetcher)
  await expect(discoverFares(search, new AbortController().signal)).rejects.toThrow()
  expect(fetcher).toHaveBeenCalledTimes(1)
  await expect(discoverFares(search, new AbortController().signal)).rejects.not.toThrow('private stack trace')
})

it('rejects partial results when a later request fails', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(response)))
    .mockResolvedValueOnce(new Response('', { status: 502 })))
  await expect(discoverFares(search, new AbortController().signal)).rejects.toThrow('provider')
})

it.each(['not json', JSON.stringify({ ...response, currency: 'EUR' }), JSON.stringify({ ...response, fares: [{}] })])('rejects unexpected payloads', async body => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)))
  await expect(discoverFares(search, new AbortController().signal)).rejects.toThrow('unexpected response')
})

it('converts network failures to useful messages', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('private network details')))
  await expect(discoverFares(search, new AbortController().signal)).rejects.toThrow('Cannot reach FlightWindow')
})
