// Synthetic comparison data for tests only.
import type { Comparison, InsightResponse } from '../types'
import { offer } from './flightFixtures'
export const comparisonId = 'cd0c46f8-1987-4485-987c-f7d6cf7f5ad4'
export const fastOffer = { ...offer, id: 'off_fast', total_amount: '810.73', outbound: { ...offer.outbound, duration_minutes: 710 } }
export const comparison: Comparison = {
  total_offer_count: 2, can_explain: true, notes: ['Computed comparisons; no universal score.'],
  candidates: [
    { offer_id: offer.id, label: 'Option A', airline: offer.airline, currency: 'USD', total_amount: '745.73', total_duration_minutes: 2000, total_stops: 1, categories: ['cheapest'] },
    { offer_id: fastOffer.id, label: 'Option B', airline: offer.airline, currency: 'USD', total_amount: '810.73', total_duration_minutes: 1710, total_stops: 0, categories: ['fastest', 'fewest_stops'] },
  ],
  differences: [
    { id: 'D1', offer_id: offer.id, relative_to_id: fastOffer.id, currency: 'USD', price_difference: '-65.00', duration_difference_minutes: 290, stop_difference: 1,
      price_text: '−USD 65.00', duration_text: '4h 50m longer', stops_text: '1 more stop(s)' },
    { id: 'D2', offer_id: fastOffer.id, relative_to_id: offer.id, currency: 'USD', price_difference: '65.00', duration_difference_minutes: -290, stop_difference: -1,
      price_text: '+USD 65.00', duration_text: '4h 50m faster', stops_text: '1 fewer stop(s)' },
  ],
}
export const insightResponse: InsightResponse = {
  comparison_id: comparisonId, preference: 'fewest_stops',
  insight: { summary: 'For your preference, consider the connection trade-off. These sandbox offers are not bookable.',
    points: [{ candidate_id: fastOffer.id, explanation: 'This option aligns with your preference for fewer connections, with a higher price.', difference_ids: ['D2'] }],
    limitations: 'Availability and baggage are not supplied.', test_inventory: true },
}
