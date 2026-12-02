import type { ReactNode } from 'react'
import type { Journey } from '../types'
import { durationLabel, localTime, money } from '../lib/flights'

export function JourneySummary({ label, journey }: { label: string; journey: Journey }) {
  return <div className="journey-summary"><h4>{label}</h4>
    <p><strong>{journey.origin.iata_code} → {journey.destination.iata_code}</strong></p>
    <p><time dateTime={journey.departing_at}>{localTime(journey.departing_at)}</time> →<br />
      <time dateTime={journey.arriving_at}>{localTime(journey.arriving_at)}</time></p>
    <p>{durationLabel(journey.duration_minutes)} · {journey.stops === null ? 'Stops not provided' : journey.stops === 0 ? 'Nonstop' : `${journey.stops} stop${journey.stops === 1 ? '' : 's'}`}</p>
    <p className="muted">Operated by {[...new Set(journey.segments.map(segment => segment.operating_airline))].join(', ')}</p>
  </div>
}

export function JourneyDetails({ label, journey }: { label: string; journey: Journey }) {
  return <section className="journey-details"><h4>{label} segments</h4>
    {journey.segments.map((segment, index) => <div key={index} className="segment">
      <p><strong>{segment.origin.iata_code} → {segment.destination.iata_code}</strong> · {segment.flight_number ?? 'Flight number not provided'}</p>
      <p>{segment.marketing_airline} · Operated by {segment.operating_airline}</p>
      <p>{segment.origin.name}: <time dateTime={segment.departing_at}>{localTime(segment.departing_at)}</time><br />
        {segment.destination.name}: <time dateTime={segment.arriving_at}>{localTime(segment.arriving_at)}</time></p>
      <p>{durationLabel(segment.duration_minutes)}</p>
      {segment.passengers.length === 0 && <p>Cabin and baggage not provided.</p>}
      {segment.passengers.map((passenger, passengerIndex) => <p key={passengerIndex}>
        Passenger {passengerIndex + 1}: {passenger.cabin_class?.replaceAll('_', ' ') ?? 'Cabin not provided'}.
        {' '}{passenger.baggages?.length ? passenger.baggages.map(bag => `${bag.quantity} ${bag.type.replaceAll('_', ' ')} bag(s)`).join(' · ') : 'Baggage allowance not provided.'}
      </p>)}
      {segment.stops.map((stop, stopIndex) => <p key={stopIndex}>Intermediate stop: {stop.airport.iata_code} · {durationLabel(stop.duration_minutes)}</p>)}
      {journey.layovers[index] && <p className="layover">Connection: {journey.layovers[index].arrival_airport.iata_code}
        {journey.layovers[index].arrival_airport.iata_code !== journey.layovers[index].departure_airport.iata_code
          && ` → ${journey.layovers[index].departure_airport.iata_code} (airport change)`}
        {' '}· {durationLabel(journey.layovers[index].duration_minutes)}</p>}
    </div>)}
  </section>
}

export interface PinState { pinned: boolean; disabledReason?: string; onToggle: () => void }

export function PinButton({ pin, name }: { pin: PinState; name: string }) {
  return <div className="pin-control">
    <button type="button" className={`pin-button ${pin.pinned ? 'pinned' : ''}`} aria-pressed={pin.pinned}
      disabled={!pin.pinned && Boolean(pin.disabledReason)} onClick={pin.onToggle}
      aria-label={`${pin.pinned ? 'Remove' : 'Add'} ${name} ${pin.pinned ? 'from' : 'to'} shortlist`}>
      {pin.pinned ? '★ Shortlisted' : '☆ Shortlist'}</button>
    {!pin.pinned && pin.disabledReason && <span className="muted pin-reason">{pin.disabledReason}</span>}
  </div>
}

/** One offer with any number of journeys (round trip = 2, multi-city = one per leg). */
export function OfferCard({ id, airline, totalAmount, currency, liveMode, expiresAt, journeys, tripLabel, eyebrow, children, pin }: {
  id: string; airline: string; totalAmount: string; currency: string; liveMode: boolean; expiresAt: string | null
  journeys: { label: string; journey: Journey }[]; tripLabel: string; eyebrow?: string; children?: ReactNode; pin?: PinState
}) {
  return <article className="offer-card" id={`offer-${id}`} tabIndex={-1}>
    {eyebrow && <p className="eyebrow">{eyebrow}</p>}
    <div className="offer-heading"><h3>{airline}</h3><strong>{money(totalAmount, currency)}</strong></div>
    <p className="muted">Duffel {liveMode ? 'live-mode' : 'test'} offer · {tripLabel}</p>
    {pin && <PinButton pin={pin} name={`${airline} ${money(totalAmount, currency)}`} />}
    {children}
    <div className={journeys.length === 2 ? 'journey-pair' : 'journey-list'}>
      {journeys.map(item => <JourneySummary key={item.label} label={item.label} journey={item.journey} />)}</div>
    <details><summary>Segments, connections, cabin & baggage</summary>
      {journeys.map(item => <JourneyDetails key={item.label} label={item.label} journey={item.journey} />)}
      <p className="muted">{expiresAt ? `Offer expiration (UTC): ${new Date(expiresAt).toISOString().replace('T', ' ')}` : 'Offer expiration not provided.'}</p>
    </details>
  </article>
}
