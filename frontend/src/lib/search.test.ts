import { describe, expect, it } from 'vitest'
import type { Fare, SearchWindow } from '../types'
import { addDays, dateWindow } from './dates'
import { normalizeSearch, validateSearch } from './search'
import { planRequests, WEEK_AFTER, WEEK_BEFORE } from './discovery'
import { buildMatrix } from './matrix'

const search: SearchWindow = { origin: 'SFO', destination: 'SIN', currency: 'USD',
  departStart: '2026-10-14', departEnd: '2026-10-16', returnStart: '2026-10-22', returnEnd: '2026-10-24' }
const fare: Fare = { depart_date: '2026-10-14', return_date: '2026-10-22', price: 693, stops: 0,
  duration_minutes: 1945, observed_at: '2026-09-23T14:43:22Z', provider: 'Test seller' }

describe('calendar dates', () => {
  it('includes both endpoints and a single date', () => {
    expect(dateWindow('2026-10-14', '2026-10-16')).toEqual(['2026-10-14', '2026-10-15', '2026-10-16'])
    expect(dateWindow('2026-10-14', '2026-10-14')).toEqual(['2026-10-14'])
  })
  it('crosses month, leap-year, year and daylight-saving boundaries', () => {
    expect(dateWindow('2028-02-28', '2028-03-01')).toEqual(['2028-02-28', '2028-02-29', '2028-03-01'])
    expect(dateWindow('2026-12-31', '2027-01-01')).toHaveLength(2)
    expect(dateWindow('2026-10-31', '2026-11-02')).toHaveLength(3)
  })
  it('rejects impossible or reversed dates', () => {
    expect(dateWindow('2026-02-30', '2026-03-03')).toEqual([])
    expect(dateWindow('2026-10-16', '2026-10-14')).toEqual([])
  })
})

describe('form validation', () => {
  it('normalizes codes and accepts valid windows', () => {
    const value = normalizeSearch({ ...search, origin: ' sfo ', destination: 'sin', currency: 'usd' })
    expect(value).toEqual(search)
    expect(validateSearch(value)).toEqual({})
  })
  it.each(['origin', 'destination', 'departStart', 'departEnd', 'returnStart', 'returnEnd'] as const)('requires %s', field => {
    expect(validateSearch({ ...search, [field]: '' })[field]).toBeTruthy()
  })
  it('rejects malformed codes and same-airport routes', () => {
    expect(validateSearch({ ...search, origin: 'S1O' }).origin).toBeTruthy()
    expect(validateSearch({ ...search, destination: 'SFO' }).destination).toBeTruthy()
    expect(validateSearch({ ...search, currency: 'US' }).currency).toBeTruthy()
  })
  it('validates both window orderings and the inclusive 14-date limit', () => {
    for (const [start, end] of [['departStart', 'departEnd'], ['returnStart', 'returnEnd']] as const) {
      expect(validateSearch({ ...search, [end]: addDays(search[start], -1) })[end]).toBeTruthy()
      expect(validateSearch({ ...search, [end]: addDays(search[start], 13) })[end]).toBeUndefined()
      expect(validateSearch({ ...search, [end]: addDays(search[start], 14) })[end]).toBeTruthy()
    }
  })
  it('allows overlap and same-day trips but rejects windows with no valid round trip', () => {
    expect(validateSearch({ ...search, returnStart: '2026-10-13', returnEnd: '2026-10-15' })).toEqual({})
    expect(validateSearch({ ...search, returnStart: search.departStart, returnEnd: search.departStart })).toEqual({})
    expect(validateSearch({ ...search, returnStart: '2026-10-10', returnEnd: '2026-10-13' }).returnEnd).toBeTruthy()
  })
})

describe('week request planning', () => {
  it('uses one request for up to seven dates on both axes and four for fourteen', () => {
    expect(planRequests(search)).toHaveLength(1)
    expect(planRequests({ ...search, departEnd: addDays(search.departStart, 6), returnEnd: addDays(search.returnStart, 6) })).toHaveLength(1)
    expect(planRequests({ ...search, departEnd: addDays(search.departStart, 13), returnEnd: addDays(search.returnStart, 13) })).toHaveLength(4)
  })
  it('covers every valid pair across all window lengths and overlapping offsets', () => {
    for (let depSize = 1; depSize <= 14; depSize++) {
      for (let retSize = 1; retSize <= 14; retSize++) {
        for (const offset of [-13, -7, -3, 0, 3, 7, 13, 20]) {
          const window = { ...search, departEnd: addDays(search.departStart, depSize - 1),
            returnStart: addDays(search.departStart, offset), returnEnd: addDays(search.departStart, offset + retSize - 1) }
          const plans = planRequests(window)
          expect(plans.length).toBeLessThanOrEqual(4)
          expect(plans.every(plan => plan.depart_date <= plan.return_date)).toBe(true)
          for (const dep of dateWindow(window.departStart, window.departEnd)) {
            for (const ret of dateWindow(window.returnStart, window.returnEnd)) {
              if (ret < dep) continue
              expect(plans.some(plan => dep >= addDays(plan.depart_date, -WEEK_BEFORE) && dep <= addDays(plan.depart_date, WEEK_AFTER)
                && ret >= addDays(plan.return_date, -WEEK_BEFORE) && ret <= addDays(plan.return_date, WEEK_AFTER)), `${dep}/${ret}`).toBe(true)
            }
          }
        }
      }
    }
  })
})

describe('sparse matrix', () => {
  it('retains metadata without filling missing combinations', () => {
    const result = buildMatrix(search, [fare])
    expect(result.rows).toHaveLength(3)
    expect(result.validCount).toBe(9)
    expect(result.populatedCount).toBe(1)
    expect(result.rows[0][0].fare).toEqual(fare)
    expect(result.rows[0][1].fare).toBeNull()
    expect(result.lowestPrice).toBe(693)
  })
  it('filters outside dates and invalid pairs, preserving unavailable cells', () => {
    const result = buildMatrix({ ...search, returnStart: '2026-10-13', returnEnd: '2026-10-15' }, [
      fare, { ...fare, return_date: '2026-10-13', price: 1 }, { ...fare, return_date: '2026-10-14', price: 100 },
    ])
    expect(result.rows[0][0].available).toBe(false)
    expect(result.rows[0][0].fare).toBeNull()
    expect(result.populatedCount).toBe(1)
    expect(result.lowestPrice).toBe(100)
  })
  it('deduplicates, chooses lowest per pair, uses newest tie and highlights all global ties', () => {
    const newer = { ...fare, price: 500, observed_at: '2026-09-24T14:43:22Z' }
    const result = buildMatrix(search, [fare, fare, { ...fare, price: 500 }, newer,
      { ...fare, depart_date: '2026-10-15', price: 500 }])
    expect(result.rows[0][0].observations).toHaveLength(3)
    expect(result.rows[0][0].fare).toEqual(newer)
    expect(result.rows.flat().filter(cell => cell.lowest)).toHaveLength(2)
  })
  it('supports no observations and zero-valued observations', () => {
    expect(buildMatrix(search, []).lowestPrice).toBeNull()
    expect(buildMatrix(search, []).rows.flat().every(cell => cell.fare === null)).toBe(true)
    expect(buildMatrix(search, [{ ...fare, price: 0 }]).lowestPrice).toBe(0)
  })
})
