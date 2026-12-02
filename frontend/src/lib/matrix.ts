import type { Fare, FareMatrixData, MatrixCell, SearchWindow } from '../types'
import { dateWindow } from './dates'

export function buildMatrix(search: SearchWindow, fares: Fare[]): FareMatrixData {
  const departures = dateWindow(search.departStart, search.departEnd)
  const returns = dateWindow(search.returnStart, search.returnEnd)
  const grouped = new Map<string, Fare[]>()
  const seen = new Set<string>()
  for (const fare of fares) {
    if (!departures.includes(fare.depart_date) || !returns.includes(fare.return_date)
      || fare.return_date < fare.depart_date) continue
    const identity = JSON.stringify([fare.depart_date, fare.return_date, fare.price,
      fare.stops, fare.duration_minutes, fare.observed_at, fare.provider])
    if (seen.has(identity)) continue
    seen.add(identity)
    const key = `${fare.depart_date}/${fare.return_date}`
    grouped.set(key, [...(grouped.get(key) ?? []), fare])
  }
  let lowestPrice: number | null = null
  for (const observations of grouped.values()) {
    observations.sort((a, b) => a.price - b.price || Date.parse(b.observed_at) - Date.parse(a.observed_at))
    const price = observations[0].price
    lowestPrice = lowestPrice === null ? price : Math.min(lowestPrice, price)
  }
  let populatedCount = 0
  let validCount = 0
  const rows = departures.map(departDate => returns.map((returnDate): MatrixCell => {
    const key = `${departDate}/${returnDate}`
    const available = returnDate >= departDate
    const observations = grouped.get(key) ?? []
    const fare = observations[0] ?? null
    if (available) validCount++
    if (fare) populatedCount++
    return { key, departDate, returnDate, available, observations, fare,
      lowest: fare !== null && fare.price === lowestPrice }
  }))
  return { departures, returns, rows, populatedCount, validCount, lowestPrice }
}

/** City codes the provider priced instead of the searched airports, if any. */
export function fareScope(fares: Fare[]): { origin: string | null; destination: string | null } {
  return { origin: fares.find(fare => fare.origin_city)?.origin_city ?? null,
    destination: fares.find(fare => fare.destination_city)?.destination_city ?? null }
}
