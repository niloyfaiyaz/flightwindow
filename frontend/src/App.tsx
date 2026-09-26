import { useCallback, useEffect, useRef, useState } from 'react'
import { FlightDrawer } from './components/FlightDrawer'
import { SearchForm } from './components/SearchForm'
import { FareMatrix } from './components/FareMatrix'
import { discoverFares } from './lib/api'
import { buildMatrix } from './lib/matrix'
import type { FareMatrixData, MatrixCell, SearchWindow } from './types'

type Result = { search: SearchWindow; matrix: FareMatrixData }

function App() {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [selected, setSelected] = useState<MatrixCell | null>(null)
  const closeDetails = useCallback(() => setSelected(null), [])
  const request = useRef<AbortController | null>(null)

  useEffect(() => () => request.current?.abort(), [])

  async function search(input: SearchWindow) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError('')
    setResult(null)
    setSelected(null)
    try {
      const fares = await discoverFares(input, controller.signal)
      if (!controller.signal.aborted) setResult({ search: input, matrix: buildMatrix(input, fares) })
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Search is unavailable. Please try again.')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  return <main className={selected ? 'has-drawer' : undefined}>
    <header className="hero"><div><p className="eyebrow">Room to be flexible</p><h1>FlightWindow</h1>
      <p className="tagline">Search your travel window, not one pair of dates.</p></div>
    </header>
    <SearchForm loading={loading} onSearch={search} />
    {loading && <section className="panel empty-state" role="status"><span className="spinner" aria-hidden="true" />
      <h2>Checking your travel window</h2><p>Looking for observed fares across your dates. Larger windows can take a little longer.</p>
      <button className="secondary" onClick={() => { request.current?.abort(); setLoading(false) }}>Cancel search</button></section>}
    {error && <section className="panel error-state" role="alert"><h2>We couldn’t complete this search</h2><p>{error}</p>
      <p>Your search details are saved above. Select Search to try again.</p></section>}
    {!loading && !error && !result && <section className="panel empty-state"><p className="eyebrow">A little flexibility, a clearer view</p>
      <h2>Compare dates at a glance</h2><p>Enter your route and acceptable dates to see observed fares side by side.</p>
      <p className="muted">Only returned observations appear. Missing prices are never filled in.</p></section>}
    {result && <FareMatrix search={result.search} matrix={result.matrix} selected={selected} onSelect={setSelected} />}
    {result && selected?.fare && <FlightDrawer key={selected.key} search={result.search} cell={selected} onClose={closeDetails} />}
  </main>
}

export default App
