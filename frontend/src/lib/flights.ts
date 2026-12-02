import type { FlightOffer, TripOptions } from '../types'

export function totalDuration(offer: FlightOffer): number | null {
  const a = offer.outbound.duration_minutes, b = offer.inbound.duration_minutes
  return a === null || b === null ? null : a + b
}

export function compareOffers(offers: FlightOffer[]) {
  const cheapest = new Map<string, FlightOffer>()
  let fastest: number | null = null
  for (const offer of offers) {
    const previous = cheapest.get(offer.currency)
    if (!previous || Number(offer.total_amount) < Number(previous.total_amount)
      || (Number(offer.total_amount) === Number(previous.total_amount)
        && (totalDuration(offer) ?? Infinity) < (totalDuration(previous) ?? Infinity))) cheapest.set(offer.currency, offer)
    const duration = totalDuration(offer)
    if (duration !== null) fastest = fastest === null ? duration : Math.min(fastest, duration)
  }
  return offers.map(offer => {
    const baseline = cheapest.get(offer.currency)!
    const duration = totalDuration(offer), baselineDuration = totalDuration(baseline)
    return { offer, cheapest: Number(offer.total_amount) === Number(baseline.total_amount),
      fastest: duration !== null && duration === fastest,
      priceDifference: Math.round((Number(offer.total_amount) - Number(baseline.total_amount)) * 100) / 100,
      minutesFaster: duration === null || baselineDuration === null ? null : baselineDuration - duration }
  })
}

export function money(amount: number | string, currency: string): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay: 'code' }).format(Number(amount))
}

export function durationLabel(minutes: number | null): string {
  if (minutes === null) return 'Duration not provided'
  const rounded = Math.round(minutes)
  return `${Math.floor(rounded / 60)}h ${rounded % 60}m`
}

// Duffel timestamps are already airport-local wall times; don't shift them into
// the browser's time zone by formatting through Date.toLocaleString().
export function localTime(value: string): string {
  return `${value.slice(0, 10)} · ${value.slice(11, 16)}`
}

export function optionsLabel(options: TripOptions): string {
  return `${options.adults} adult${options.adults === 1 ? '' : 's'} · ${options.cabinClass.replaceAll('_', ' ')}`
    + (options.maxConnections === null ? '' : options.maxConnections === 0 ? ' · nonstop only' : ` · max ${options.maxConnections} stop${options.maxConnections === 1 ? '' : 's'}`)
}
