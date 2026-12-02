import { useEffect, useRef, useState } from 'react'
import type { AppConfig, MultiCityLeg, MultiCityResponse, TripOffer, TripOptions } from '../types'
import { PlaceInput } from './PlaceInput'
import { TripOptionsFields } from './TripOptionsFields'
import { OfferCard, type PinState } from './OfferCard'
import { InsightPanel } from './InsightPanel'
import { searchMultiCity } from '../lib/multiCityApi'
import { addDays, isDate } from '../lib/dates'
import { today } from '../lib/presets'
import { routeKeyForLegs, validateLegs, type LegErrors } from '../lib/multiCity'

const blankLeg = (origin = '', date = ''): MultiCityLeg => ({ origin, destination: '', departure_date: date })

export function MultiCityPanel({ config, options, onOptionsChange, pinFor }: {
  config: AppConfig; options: TripOptions; onOptionsChange: (options: TripOptions) => void
  pinFor?: (offer: TripOffer, routeKey: string) => PinState
}) {
  const maxLegs = config.limits.max_multi_city_legs
  const [legs, setLegs] = useState<MultiCityLeg[]>(() => [blankLeg('', addDays(today(), 21)), blankLeg('', addDays(today(), 25))])
  const [errors, setErrors] = useState<LegErrors>([])
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<{ data: MultiCityResponse; legs: MultiCityLeg[] } | null>(null)
  const [inspected, setInspected] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => { if (inspected) document.getElementById(`offer-${inspected}`)?.focus() }, [inspected])

  function update(index: number, patch: Partial<MultiCityLeg>) {
    setLegs(current => current.map((leg, position) => {
      if (position === index) return { ...leg, ...patch }
      // Workflow shortcut: the next leg starts where this one ends, unless the traveler already chose otherwise.
      if (position === index + 1 && patch.destination !== undefined && (!leg.origin || leg.origin === current[index].destination)) {
        return { ...leg, origin: patch.destination }
      }
      return leg
    }))
    setErrors(current => current.map((item, position) => position === index ? {} : item))
  }

  function addLeg() {
    setLegs(current => {
      const last = current[current.length - 1]
      return [...current, blankLeg(last.destination, isDate(last.departure_date) ? addDays(last.departure_date, 3) : '')]
    })
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    const checked = validateLegs(legs, maxLegs)
    setErrors(checked.errors); setMessage(checked.message)
    if (checked.message || checked.errors.some(item => Object.keys(item).length)) return
    request.current?.abort()
    const controller = new AbortController(); request.current = controller
    setLoading(true); setResult(null); setInspected(null); setShowAll(false)
    try {
      const data = await searchMultiCity({ legs, cabin_class: options.cabinClass, adults: options.adults,
        ...(options.maxConnections === null ? {} : { max_connections: options.maxConnections }) }, controller.signal)
      if (!controller.signal.aborted) setResult({ data, legs })
    } catch (reason) {
      if (!controller.signal.aborted) setMessage(reason instanceof Error ? reason.message : 'Multi-city search is unavailable.')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  const routeKey = result ? routeKeyForLegs(result.legs) : ''
  const offers = result?.data.offers ?? []
  const visible = offers.filter(offer => showAll || offer.id === inspected)
  return <>
    <form className="panel search-form" noValidate onSubmit={submit} aria-labelledby="multi-city-title">
      <div className="section-heading"><div><h2 id="multi-city-title">Plan a multi-city trip</h2>
        <p className="muted">Add 2–{maxLegs} one-way legs, priced together as one itinerary. Each leg starts where the previous one ended.</p></div></div>
      <fieldset disabled={loading}><legend className="sr-only">Legs</legend>
        <TripOptionsFields options={options} onChange={onOptionsChange} idPrefix="multi" />
        <ol className="legs">{legs.map((leg, index) => <li key={index} className="leg-row">
          <span className="leg-number" aria-hidden="true">{index + 1}</span>
          <PlaceInput name={`leg-${index}-origin`} label={`Leg ${index + 1} from`} value={leg.origin} error={errors[index]?.origin}
            onChange={code => update(index, { origin: code })} />
          <PlaceInput name={`leg-${index}-destination`} label={`Leg ${index + 1} to`} value={leg.destination} error={errors[index]?.destination}
            onChange={code => update(index, { destination: code })} />
          <div className="field"><label htmlFor={`leg-${index}-date`}>Leg {index + 1} date</label>
            <input id={`leg-${index}-date`} type="date" value={leg.departure_date} aria-invalid={Boolean(errors[index]?.departure_date)}
              onChange={event => update(index, { departure_date: event.target.value })} />
            {errors[index]?.departure_date && <span className="field-error">{errors[index].departure_date}</span>}</div>
          <button type="button" className="icon-button" aria-label={`Remove leg ${index + 1}`} disabled={legs.length <= 2}
            onClick={() => setLegs(current => current.filter((_, position) => position !== index))}>×</button>
        </li>)}</ol>
        <div className="form-footer">
          <button type="button" className="secondary" disabled={legs.length >= maxLegs} onClick={addLeg}>+ Add leg</button>
          <button className="primary" type="submit">{loading ? 'Searching…' : 'Search legs'}</button></div>
      </fieldset>
      {message && <p className="field-error" role="alert">{message}</p>}
      {loading && <p role="status" className="muted">Finding itineraries that cover every leg…</p>}
    </form>
    {result && <section className="panel" aria-labelledby="multi-results-title">
      <div className="section-heading"><div><p className="eyebrow">Multi-city results</p>
        <h2 id="multi-results-title">{result.legs.map(leg => leg.origin).join(' → ')} → {result.legs[result.legs.length - 1].destination}</h2>
        <p className="muted">{offers.length} itinerar{offers.length === 1 ? 'y' : 'ies'} found · prices cover all legs.</p></div></div>
      <p className="inventory-disclosure">{result.data.live_mode
        ? 'Live-mode offers returned by Duffel. Prices can expire or change. Booking is not available in FlightWindow.'
        : 'Test inventory — these itinerary offers are sandbox data and are not bookable.'}</p>
      {offers.length === 0 ? <p role="status">No itineraries covered every leg. Try other dates or fewer legs.</p> : <>
        <InsightPanel key={result.data.comparison_id} comparison={result.data.comparison} comparisonId={result.data.comparison_id} onInspect={setInspected} />
        <button type="button" className="secondary" aria-expanded={showAll} onClick={() => setShowAll(value => !value)}>
          {showAll ? 'Hide all itineraries' : `View all ${offers.length} itineraries`}</button>
        {visible.map(offer => {
          const candidate = result.data.comparison.candidates.find(item => item.offer_id === offer.id)
          return <OfferCard key={offer.id} id={offer.id} airline={offer.airline} totalAmount={offer.total_amount} currency={offer.currency}
            liveMode={offer.live_mode} expiresAt={offer.expires_at} tripLabel={`${offer.journeys.length} legs`}
            eyebrow={candidate ? `${candidate.label} · ${candidate.categories.join(' · ').replaceAll('_', ' ') || 'Selected for comparison'}` : undefined}
            pin={pinFor?.(offer, routeKey)}
            journeys={offer.journeys.map((journey, index) => ({ label: `Leg ${index + 1}`, journey }))} />
        })}
      </>}
    </section>}
  </>
}
