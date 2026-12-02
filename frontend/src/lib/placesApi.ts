import { API_BASE } from './apiBase'
export type Place = { iata_code: string; name: string; city_name: string | null; type: 'airport' | 'city' }
export async function suggestPlaces(query: string, signal: AbortSignal): Promise<Place[]> {
  try {
    const response = await fetch(`${API_BASE}/api/places?${new URLSearchParams({ query })}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
    })
    if (!response.ok) throw new Error()
    const body = await response.json()
    if (!Array.isArray(body.places) || !body.places.every((p: Place) => p && /^[A-Z]{3}$/.test(p.iata_code)
      && typeof p.name === 'string' && (p.city_name === null || typeof p.city_name === 'string')
      && ['airport', 'city'].includes(p.type))) throw new Error()
    return body.places
  } catch {
    throw new Error('Suggestions unavailable. Enter a three-letter airport or city code, such as SFO.')
  }
}
