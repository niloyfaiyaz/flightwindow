import type { SearchWindow } from '../types'
import { addDays, dateWindow } from './dates'

// Official example: May 3 -> May 1–7. Prose elsewhere is inconsistent.
// Keep these assumptions here so verified provider boundary changes are local.
export const WEEK_BEFORE = 2
export const WEEK_AFTER = 4
const WEEK_SIZE = WEEK_BEFORE + WEEK_AFTER + 1

export interface FareRequest { depart_date: string; return_date: string }

function chunks(dates: string[]): string[][] {
  const result: string[][] = []
  for (let index = 0; index < dates.length; index += WEEK_SIZE) result.push(dates.slice(index, index + WEEK_SIZE))
  return result
}

export function planRequests(search: SearchWindow): FareRequest[] {
  const requests: FareRequest[] = []
  for (const departures of chunks(dateWindow(search.departStart, search.departEnd))) {
    for (const returns of chunks(dateWindow(search.returnStart, search.returnEnd))) {
      // Clip blocks to dates that participate in at least one valid round trip.
      const dep = departures.filter(date => date <= returns[returns.length - 1])
      const ret = returns.filter(date => date >= departures[0])
      if (!dep.length || !ret.length) continue
      const returnAnchor = addDays(ret[0], Math.min(WEEK_BEFORE, ret.length - 1))
      const departAnchor = addDays(dep[0], Math.min(WEEK_BEFORE, dep.length - 1))
      const request = { depart_date: departAnchor < returnAnchor ? departAnchor : returnAnchor,
        return_date: returnAnchor }
      if (!requests.some(item => item.depart_date === request.depart_date && item.return_date === request.return_date)) {
        requests.push(request)
      }
    }
  }
  return requests
}
