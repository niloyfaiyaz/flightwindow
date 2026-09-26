import { expect, it } from 'vitest'
import { offer } from '../test/flightFixtures'
import { compareOffers, durationLabel, localTime, totalDuration } from './flights'

it('identifies cheapest and fastest and calculates exact comparison differences', () => {
  const faster = { ...offer, id: 'faster', total_amount: '808.73', outbound: { ...offer.outbound, duration_minutes: 710 } }
  const results = compareOffers([offer, faster])
  expect(results[0].cheapest).toBe(true)
  expect(results[0].fastest).toBe(false)
  expect(results[1].fastest).toBe(true)
  expect(results[1].priceDifference).toBe(63)
  expect(results[1].minutesFaster).toBe(290)
  expect(durationLabel(results[1].minutesFaster)).toBe('4h 50m')
})
it('labels all ties including offers that are both cheapest and fastest', () => {
  const results = compareOffers([offer, { ...offer, id: 'tie' }])
  expect(results.every(result => result.cheapest && result.fastest)).toBe(true)
})
it('does not compare prices across currencies', () => {
  const results = compareOffers([offer, { ...offer, id: 'eur', currency: 'EUR', total_amount: '900' }])
  expect(results.every(result => result.cheapest && result.priceDifference === 0)).toBe(true)
})
it('does not invent missing durations or mark them fastest', () => {
  const unknown = { ...offer, outbound: { ...offer.outbound, duration_minutes: null } }
  expect(totalDuration(unknown)).toBeNull()
  expect(compareOffers([unknown])[0].fastest).toBe(false)
  expect(compareOffers([unknown])[0].minutesFaster).toBeNull()
  expect(compareOffers([])).toEqual([])
})
it('preserves airport-local dates and times and formats optional duration', () => {
  expect(localTime('2026-10-15T02:30:00')).toBe('2026-10-15 · 02:30')
  expect(durationLabel(null)).toBe('Duration not provided')
})
it('uses fastest of equal-price offers as a deterministic cheapest baseline', () => {
  const fast = { ...offer, id: 'fast', outbound: { ...offer.outbound, duration_minutes: 700 } }
  const expensive = { ...offer, id: 'expensive', total_amount: '900' }
  expect(compareOffers([offer, fast, expensive])[2].minutesFaster).toBe(-300)
})
