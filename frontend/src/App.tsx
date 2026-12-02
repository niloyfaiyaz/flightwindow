import { useCallback, useEffect, useRef, useState } from 'react'
import { FlightDrawer } from './components/FlightDrawer'
import { optionsLabel } from './lib/flights'
import { SearchForm } from './components/SearchForm'
import { FareMatrix } from './components/FareMatrix'
import { MultiCityPanel } from './components/MultiCityPanel'
import { ShortlistTray } from './components/ShortlistTray'
import type { PinState } from './components/OfferCard'
import { discoverFares } from './lib/api'
import { DEFAULT_CONFIG, fetchConfig } from './lib/configApi'
import { optionsFromConfig } from './lib/presets'
import { buildMatrix, fareScope } from './lib/matrix'
import type { AppConfig, FareMatrixData, FlightOffer, Journey, MatrixCell, SearchWindow, ShortlistItem, TripOffer, TripOptions } from './types'

type Result = { search: SearchWindow; matrix: FareMatrixData; scope: ReturnType<typeof fareScope> }
type Mode = 'window' | 'multi'

function shortlistItem(offer: FlightOffer | TripOffer, routeKey: string, label: string): ShortlistItem {
  const journeys: Journey[] = 'journeys' in offer ? offer.journeys : [offer.outbound, offer.inbound]
  return { id: offer.id, routeKey, label, airline: offer.airline, totalAmount: offer.total_amount,
    currency: offer.currency, travelDates: journeys.map(journey => journey.departing_at.slice(0, 10)) }
}

function App() {
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG)
  const [options, setOptions] = useState<TripOptions>(() => optionsFromConfig(DEFAULT_CONFIG))
  const [mode, setMode] = useState<Mode>('window')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [selected, setSelected] = useState<MatrixCell | null>(null)
  const [shortlist, setShortlist] = useState<ShortlistItem[]>([])
  const closeDetails = useCallback(() => setSelected(null), [])
  const request = useRef<AbortController | null>(null)
  const optionsTouched = useRef(false)

  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    const controller = new AbortController()
    void fetchConfig(controller.signal).then(value => {
      if (controller.signal.aborted) return
      setConfig(value)
      // Don't clobber options the traveler changed before config arrived.
      if (!optionsTouched.current) setOptions(optionsFromConfig(value))
    })
    return () => controller.abort()
  }, [])

  const changeOptions = useCallback((value: TripOptions) => { optionsTouched.current = true; setOptions(value) }, [])

  function pin(offer: FlightOffer | TripOffer, routeKey: string, label: string): PinState {
    const pinned = shortlist.some(item => item.id === offer.id)
    const otherRoute = shortlist.length > 0 && shortlist[0].routeKey !== routeKey
    const full = shortlist.length >= config.limits.max_shortlist
    return { pinned,
      disabledReason: otherRoute ? 'Your shortlist holds another route. Clear it to pin this one.'
        : full ? `Shortlist is full (${config.limits.max_shortlist}).` : undefined,
      onToggle: () => setShortlist(current => current.some(item => item.id === offer.id)
        ? current.filter(item => item.id !== offer.id) : [...current, shortlistItem(offer, routeKey, label)]) }
  }

  async function search(input: SearchWindow) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError('')
    setResult(null)
    setSelected(null)
    try {
      const fares = await discoverFares(input, controller.signal, config.limits.discovery_concurrency)
      if (!controller.signal.aborted) setResult({ search: input, matrix: buildMatrix(input, fares), scope: fareScope(fares) })
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Search is unavailable. Please try again.')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  const roundTripKey = result ? `${result.search.origin}-${result.search.destination}|${result.search.destination}-${result.search.origin}` : ''
  return <main className={selected && mode === 'window' ? 'has-drawer' : undefined}>
    <header className="hero"><div><p className="eyebrow">Room to be flexible</p><h1>FlightWindow</h1>
      <p className="tagline">Search your travel window, not one pair of dates.</p></div>
    </header>
    <div className="mode-tabs" role="tablist" aria-label="Trip type">
      {([['window', 'Flexible round trip'], ['multi', 'Multi-city']] as const).map(([value, label]) =>
        <button key={value} type="button" role="tab" aria-selected={mode === value} className={mode === value ? 'active' : ''}
          onClick={() => { setMode(value); if (value === 'multi') setSelected(null) }}>{label}</button>)}
    </div>
    <ShortlistTray items={shortlist} max={config.limits.max_shortlist}
      onRemove={id => setShortlist(current => current.filter(item => item.id !== id))} onClear={() => setShortlist([])} />
    {mode === 'multi' ? <MultiCityPanel config={config} options={options} onOptionsChange={changeOptions}
      pinFor={(offer, routeKey) => pin(offer, routeKey, `${offer.journeys.length}-leg trip`)} /> : <>
    <SearchForm loading={loading} onSearch={search}
      config={config} options={options} onOptionsChange={changeOptions} />
    {loading && <section className="panel empty-state" role="status"><span className="spinner" aria-hidden="true" />
      <h2>Checking your travel window</h2><p>Looking for observed fares across your dates. Larger windows can take a little longer.</p>
      <button className="secondary" onClick={() => { request.current?.abort(); setLoading(false) }}>Cancel search</button></section>}
    {error && <section className="panel error-state" role="alert"><h2>We couldn’t complete this search</h2><p>{error}</p>
      <p>Your search details are saved above. Select Search to try again.</p></section>}
    {!loading && !error && !result && <section className="panel empty-state"><p className="eyebrow">A little flexibility, a clearer view</p>
      <h2>Compare dates at a glance</h2><p>Enter your route and acceptable dates to see observed fares side by side.</p>
      <p className="muted">Only returned observations appear. Missing prices are never filled in.</p>
      <p className="muted">Open a few date pairs, ☆ shortlist the flights you like, then compare them together.</p></section>}
    {result && <FareMatrix search={result.search} matrix={result.matrix} selected={selected} onSelect={setSelected} scope={result.scope} />}
    {result && selected?.fare && <FlightDrawer key={`${selected.key}|${optionsLabel(options)}`} search={result.search} cell={selected}
      onClose={closeDetails} options={options} pinFor={offer => pin(offer, roundTripKey, `${result.search.origin} ⇄ ${result.search.destination}`)} />}
    </>}
  </main>
}

export default App
