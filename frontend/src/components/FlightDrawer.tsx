import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FlightOffer, FlightResponse, MatrixCell, SearchWindow, TripOptions } from '../types'
import { searchFlights } from '../lib/flightsApi'
import { compareOffers, durationLabel, money, optionsLabel } from '../lib/flights'
import { OfferCard, type PinState } from './OfferCard'
import { InsightPanel } from './InsightPanel'
import { dateLabel } from '../lib/dates'

const mobileQuery = '(max-width: 700px)'
function subscribeToViewport(callback: () => void) {
  const media = window.matchMedia?.(mobileQuery)
  media?.addEventListener('change', callback)
  return () => media?.removeEventListener('change', callback)
}

const DEFAULT_OPTIONS: TripOptions = { adults: 1, cabinClass: 'economy', maxConnections: null }
export function FlightDrawer({ search, cell, onClose, options = DEFAULT_OPTIONS, pinFor }: {
  search: SearchWindow; cell: MatrixCell; onClose: () => void; options?: TripOptions
  /** Shortlist control for an offer; omitted when shortlisting is unavailable. */
  pinFor?: (offer: FlightOffer) => PinState
}) {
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
      departure_date: cell.departDate, return_date: cell.returnDate, cabin_class: options.cabinClass, adults: options.adults,
      ...(options.maxConnections === null ? {} : { max_connections: options.maxConnections }) }, controller.signal)
      .then(result => { if (active) setData(result) })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Detailed flight search could not be completed. Please try again.') })
    return () => { active = false; controller.abort() }
  }, [search.origin, search.destination, cell.departDate, cell.returnDate, attempt, options.adults, options.cabinClass, options.maxConnections])

  const comparisons = compareOffers(data?.offers ?? [])
  const currencies = new Set(data?.offers.map(offer => offer.currency))
  return <aside ref={panel} className="flight-drawer" role="dialog" aria-modal={mobile} aria-labelledby="flight-drawer-title" aria-describedby="inventory-disclosure">
    <header className="drawer-header"><div><p className="eyebrow">Selected dates · {optionsLabel(options)}</p>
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
      <p className="muted">All flight times are local to the airport shown. Prices are per round trip for {options.adults === 1 ? '1 adult' : `${options.adults} adults in total`}.</p>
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
      {comparisons.filter(({ offer }) => allOffers || offer.id === inspected).map(({ offer, cheapest, fastest, priceDifference, minutesFaster }) => {
        const candidate = data?.comparison?.candidates.find(item => item.offer_id === offer.id)
        return <OfferCard key={offer.id} id={offer.id} airline={offer.airline} totalAmount={offer.total_amount} currency={offer.currency}
          liveMode={offer.live_mode} expiresAt={offer.expires_at} tripLabel="Round trip" pin={pinFor?.(offer)}
          eyebrow={candidate ? `${candidate.label} · Selected for comparison` : undefined}
          journeys={[{ label: 'Outbound', journey: offer.outbound }, { label: 'Return', journey: offer.inbound }]}>
          <div className="offer-labels">{cheapest && <span>CHEAPEST{currencies.size > 1 ? ` (${offer.currency})` : ''}</span>}{fastest && <span>FASTEST</span>}</div>
          {!cheapest && <p className="comparison">+{money(priceDifference, offer.currency)} compared with cheapest in {offer.currency}
            {minutesFaster !== null && minutesFaster !== 0 && ` · ${durationLabel(Math.abs(minutesFaster))} ${minutesFaster > 0 ? 'faster' : 'slower'} than cheapest`}</p>}
        </OfferCard>
      })}
      </div>
    </div>
  </aside>
}
