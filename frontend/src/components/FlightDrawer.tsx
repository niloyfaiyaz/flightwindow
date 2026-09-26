import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FlightResponse, Journey, MatrixCell, SearchWindow } from '../types'
import { searchFlights } from '../lib/flightsApi'
import { compareOffers, durationLabel, localTime, money } from '../lib/flights'
import { InsightPanel } from './InsightPanel'
import { dateLabel } from '../lib/dates'

const mobileQuery = '(max-width: 700px)'
function subscribeToViewport(callback: () => void) {
  const media = window.matchMedia?.(mobileQuery)
  media?.addEventListener('change', callback)
  return () => media?.removeEventListener('change', callback)
}

function JourneySummary({ label, journey }: { label: string; journey: Journey }) {
  return <div className="journey-summary"><h4>{label}</h4>
    <p><strong>{journey.origin.iata_code} → {journey.destination.iata_code}</strong></p>
    <p><time dateTime={journey.departing_at}>{localTime(journey.departing_at)}</time> →<br />
      <time dateTime={journey.arriving_at}>{localTime(journey.arriving_at)}</time></p>
    <p>{durationLabel(journey.duration_minutes)} · {journey.stops === null ? 'Stops not provided' : journey.stops === 0 ? 'Nonstop' : `${journey.stops} stop${journey.stops === 1 ? '' : 's'}`}</p>
    <p className="muted">Operated by {[...new Set(journey.segments.map(segment => segment.operating_airline))].join(', ')}</p>
  </div>
}

function JourneyDetails({ label, journey }: { label: string; journey: Journey }) {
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

export function FlightDrawer({ search, cell, onClose }: { search: SearchWindow; cell: MatrixCell; onClose: () => void }) {
  const mobile = useSyncExternalStore(subscribeToViewport,
    () => window.matchMedia?.(mobileQuery).matches ?? false, () => false)
  const [data, setData] = useState<FlightResponse | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [allOffers, setAllOffers] = useState(false)
  const [inspected, setInspected] = useState<string | null>(null)
  useEffect(() => {
    if (inspected) document.getElementById(`offer-${inspected}`)?.focus()
  }, [inspected])
  const panel = useRef<HTMLElement>(null)
  const close = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!mobile) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [mobile])

  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null
    close.current?.focus()
    function keydown(event: KeyboardEvent) {
      if (event.key === 'Escape') { event.preventDefault(); onClose() }
      // Desktop is a nonmodal drawer so keyboard users can return to the matrix.
      // On small screens the full-screen panel keeps tab navigation inside it.
      if (event.key === 'Tab' && window.matchMedia?.('(max-width: 700px)').matches) {
        const candidates = panel.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [href], [tabindex="0"]')
        const items = Array.from(candidates ?? []).filter(item => {
          const closed = item.closest('details:not([open])')
          return !closed || closed.querySelector('summary')?.contains(item)
        })
        if (!items.length) return
        const first = items[0], last = items[items.length - 1]
        if (!panel.current?.contains(document.activeElement)) { event.preventDefault(); first.focus(); return }
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
      }
    }
    document.addEventListener('keydown', keydown)
    return () => { document.removeEventListener('keydown', keydown); if (trigger?.isConnected) trigger.focus() }
  }, [onClose])

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    void searchFlights({ origin: search.origin, destination: search.destination,
      departure_date: cell.departDate, return_date: cell.returnDate, cabin_class: 'economy', adults: 1 }, controller.signal)
      .then(result => { if (active) setData(result) })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Detailed flight search could not be completed. Please try again.') })
    return () => { active = false; controller.abort() }
  }, [search.origin, search.destination, cell.departDate, cell.returnDate, attempt])

  const comparisons = compareOffers(data?.offers ?? [])
  const currencies = new Set(data?.offers.map(offer => offer.currency))
  return <aside ref={panel} className="flight-drawer" role="dialog" aria-modal={mobile} aria-labelledby="flight-drawer-title" aria-describedby="inventory-disclosure">
    <header className="drawer-header"><div><p className="eyebrow">Selected dates · 1 adult · economy</p>
      <h2 id="flight-drawer-title">{search.origin} → {search.destination}</h2>
      <p>{dateLabel(cell.departDate)} → {dateLabel(cell.returnDate)}</p></div>
      <button ref={close} className="drawer-close" aria-label="Close flight details" onClick={onClose}>×</button></header>
    <div className="drawer-body">
      <div className="observed-fare"><h3>Observed matrix fare</h3>
        <strong>{money(cell.fare!.price, search.currency)}</strong><p>Travelpayouts cached observation</p>
        <p className="muted">{cell.fare!.provider ?? 'Seller not provided'} · {cell.fare!.stops} stops reported · {durationLabel(cell.fare!.duration_minutes)}</p>
        <p className="muted">Observed at <time dateTime={cell.fare!.observed_at}>{new Date(cell.fare!.observed_at).toISOString().replace('T', ' ').replace('.000Z', ' UTC')}</time></p>
        <p>These prices may have changed and are not expected to match Duffel offers.</p></div>
      <h3 className="details-heading">Flight options</h3>
      <p id="inventory-disclosure" className="inventory-disclosure">{data?.live_mode === true
        ? 'Live-mode offers returned by Duffel. Prices can expire or change. Booking is not available in FlightWindow.'
        : 'Test inventory — these itinerary offers are sandbox data and are not bookable.'}</p>
      <p className="muted">All flight times are local to the airport shown. Prices are per round trip for 1 adult.</p>
      {!data && !error && <div className="drawer-state" role="status"><span className="spinner" aria-hidden="true" />
        <p>Finding detailed itineraries for these exact dates…</p></div>}
      {error && <div className="drawer-state" role="alert"><p>{error}</p><button className="secondary" onClick={() => { setData(null); setError(''); setAttempt(value => value + 1) }}>Retry detailed search</button></div>}
      {data && data.offers.length === 0 && <p className="drawer-state" role="status">No flight options found for these dates. The cached matrix observation can still exist.</p>}
      {data && data.offers.length > 0 && <p className="offer-count" role="status">{data.offers.length} flight option{data.offers.length === 1 ? '' : 's'} found.
        {currencies.size > 1 && ' Cheapest is compared within each currency; no currency conversion is applied.'}
        {' '}Fastest compares known combined outbound and return durations.</p>}
      {data && data.offers.length > 0 && <InsightPanel key={data.comparison_id} comparison={data.comparison} comparisonId={data.comparison_id}
        onInspect={setInspected} onRefresh={() => { close.current?.focus(); setData(null); setError(''); setInspected(null); setAllOffers(false); setAttempt(value => value + 1) }} />}
      {data && data.offers.length > 0 && <section className="all-offers-control" aria-label="All flight offers">
        <h3>All flight offers</h3><button className="secondary" aria-expanded={allOffers} aria-controls="all-offers"
          onClick={() => setAllOffers(value => !value)}>{allOffers ? 'Hide all offers' : `View all ${data.offers.length} ${data.live_mode ? '' : 'test '}offers`}</button>
        <p className="muted">View all flight options here, or choose an option above to view its itinerary.</p>
      </section>}
      <div id="all-offers">
      {comparisons.filter(({ offer }) => allOffers || offer.id === inspected).map(({ offer, cheapest, fastest, priceDifference, minutesFaster }) => <article className="offer-card" key={offer.id} id={`offer-${offer.id}`} tabIndex={-1}>
        {data?.comparison?.candidates.find(candidate => candidate.offer_id === offer.id) && <p className="eyebrow">{data.comparison.candidates.find(candidate => candidate.offer_id === offer.id)?.label} · Selected for comparison</p>}
        <div className="offer-heading"><h3>{offer.airline}</h3><strong>{money(offer.total_amount, offer.currency)}</strong></div>
        <p className="muted">Duffel {offer.live_mode ? 'live-mode' : 'test'} offer · Round trip</p>
        <div className="offer-labels">{cheapest && <span>CHEAPEST{currencies.size > 1 ? ` (${offer.currency})` : ''}</span>}{fastest && <span>FASTEST</span>}</div>
        {!cheapest && <p className="comparison">+{money(priceDifference, offer.currency)} compared with cheapest in {offer.currency}
          {minutesFaster !== null && minutesFaster !== 0 && ` · ${durationLabel(Math.abs(minutesFaster))} ${minutesFaster > 0 ? 'faster' : 'slower'} than cheapest`}</p>}
        <div className="journey-pair"><JourneySummary label="Outbound" journey={offer.outbound} /><JourneySummary label="Return" journey={offer.inbound} /></div>
        <details><summary>Segments, connections, cabin & baggage</summary>
          <JourneyDetails label="Outbound" journey={offer.outbound} /><JourneyDetails label="Return" journey={offer.inbound} />
          <p className="muted">{offer.expires_at ? `Offer expiration (UTC): ${new Date(offer.expires_at).toISOString().replace('T', ' ')}` : 'Offer expiration not provided.'}</p>
        </details>
      </article>)}
      </div>
    </div>
  </aside>
}
