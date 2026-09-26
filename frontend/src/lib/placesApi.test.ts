import { afterEach, expect, it, vi } from 'vitest'
import { suggestPlaces } from './placesApi'
afterEach(() => vi.unstubAllGlobals())
it('calls only the backend, encodes query and passes cancellation', async () => {
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ places: [] }) })
  vi.stubGlobal('fetch', fetch)
  expect(await suggestPlaces('San Francisco & city', new AbortController().signal)).toEqual([])
  expect(fetch).toHaveBeenCalledWith('http://127.0.0.1:8000/api/places?query=San+Francisco+%26+city', { signal: expect.any(AbortSignal) })
})
it.each([
  { ok: false, status: 502 },
  { ok: true, json: async () => ({ data: [] }) },
  { ok: true, json: async () => ({ places: [null] }) },
])('sanitizes provider failure or malformed responses', async response => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
  await expect(suggestPlaces('sfo', new AbortController().signal)).rejects.toThrow('Suggestions unavailable. Enter a three-letter')
})
