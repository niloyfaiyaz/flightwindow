import type { CabinClass, TripOptions } from '../types'

const cabins: { value: CabinClass; label: string }[] = [
  { value: 'economy', label: 'Economy' }, { value: 'premium_economy', label: 'Premium economy' },
  { value: 'business', label: 'Business' }, { value: 'first', label: 'First' },
]

/** Passengers, cabin and stops: applied to detailed offers (Duffel), not to cached matrix fares. */
export function TripOptionsFields({ options, onChange, idPrefix = 'trip' }: {
  options: TripOptions; onChange: (options: TripOptions) => void; idPrefix?: string
}) {
  return <div className="trip-options">
    <div className="field"><label htmlFor={`${idPrefix}-adults`}>Adults</label>
      <select id={`${idPrefix}-adults`} value={options.adults} onChange={event => onChange({ ...options, adults: Number(event.target.value) })}>
        {Array.from({ length: 9 }, (_, index) => index + 1).map(count => <option key={count} value={count}>{count}</option>)}
      </select></div>
    <div className="field"><label htmlFor={`${idPrefix}-cabin`}>Cabin</label>
      <select id={`${idPrefix}-cabin`} value={options.cabinClass} onChange={event => onChange({ ...options, cabinClass: event.target.value as CabinClass })}>
        {cabins.map(cabin => <option key={cabin.value} value={cabin.value}>{cabin.label}</option>)}
      </select></div>
    <div className="field"><label htmlFor={`${idPrefix}-stops`}>Stops per flight</label>
      <select id={`${idPrefix}-stops`} value={options.maxConnections ?? 'any'}
        onChange={event => onChange({ ...options, maxConnections: event.target.value === 'any' ? null : Number(event.target.value) })}>
        <option value="any">Any</option><option value="0">Nonstop only</option><option value="1">Up to 1 stop</option><option value="2">Up to 2 stops</option>
      </select></div>
    <p className="input-hint trip-options-hint">Passengers, cabin and stops apply to detailed flight offers. The date matrix shows cached economy fares.</p>
  </div>
}
