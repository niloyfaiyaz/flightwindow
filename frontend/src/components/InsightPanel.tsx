import { useEffect, useRef, useState } from 'react'
import type { Comparison, Difference, InsightResponse, TravelPreference } from '../types'
import { durationLabel, money } from '../lib/flights'
import { requestInsight } from '../lib/insightsApi'
import { dateLabel } from '../lib/dates'

const preferences: { value: TravelPreference; label: string }[] = [
  { value: 'lowest_price', label: 'Lowest price' }, { value: 'shortest_time', label: 'Shortest travel time' },
  { value: 'fewest_stops', label: 'Fewest stops' }, { value: 'balanced', label: 'Balanced' },
]
function Facts({ difference, comparison }: { difference: Difference; comparison: Comparison }) {
  const label = (id: string) => comparison.candidates.find(candidate => candidate.offer_id === id)?.label
  return <div className="comparison-facts"><strong>{label(difference.offer_id)} relative to {label(difference.relative_to_id)}</strong>
    <p>{difference.price_text} · {difference.duration_text} · {difference.stops_text}</p></div>
}

type InsightPanelProps = { comparison?: Comparison; comparisonId?: string; onInspect?: (id: string) => void; onRefresh?: () => void }
export function InsightPanel(props: InsightPanelProps) {
  return <InsightContent key={props.comparisonId} {...props} />
}
function InsightContent({ comparison, comparisonId, onInspect, onRefresh }: InsightPanelProps) {
  const [preference, setPreference] = useState<TravelPreference | ''>('')
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(false)
  const [result, setResult] = useState<InsightResponse | null>(null)
  const request = useRef<AbortController | null>(null)
  const preferenceInput = useRef<HTMLSelectElement>(null)
  useEffect(() => () => request.current?.abort(), [])

  function resetInsight() {
    request.current?.abort(); setLoading(false); setError(''); setResult(null); setExpired(false)
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!preference) { setError('Choose a travel preference before requesting an AI comparison.'); preferenceInput.current?.focus(); return }
    if (!comparison?.can_explain || !comparisonId) return
    request.current?.abort()
    const controller = new AbortController(); request.current = controller
    setError(''); setResult(null); setLoading(true)
    try {
      const response = await requestInsight(comparisonId, preference, text.trim(), comparison, controller.signal)
      if (!controller.signal.aborted) setResult(response)
    } catch (reason) {
      if (!controller.signal.aborted) {
        setExpired(reason instanceof Error && 'expired' in reason && reason.expired === true)
        setError(reason instanceof Error ? reason.message : 'AI insight is unavailable. Your factual comparison remains available.')
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  const label = (id: string) => comparison?.candidates.find(candidate => candidate.offer_id === id)?.label
  const index = (id: string) => comparison?.candidates.findIndex(candidate => candidate.offer_id === id) ?? -1
  return <section className="insight-panel" aria-labelledby="insight-title">
    {comparison && <div className="deterministic-comparison">
      <h3>Options worth comparing</h3><p className="muted">Comparison calculated from returned flight offers.</p>
      {comparison.candidates.map(candidate => <div className="candidate-summary" key={candidate.offer_id}>
        <a href={`#offer-${candidate.offer_id}`} onClick={() => onInspect?.(candidate.offer_id)}>View itinerary · {candidate.label} · {candidate.airline}</a>
        {candidate.travel_dates && candidate.travel_dates.length > 0 && <p className="muted">Travel dates: {candidate.travel_dates.map(dateLabel).join(' → ')}</p>}
        <p><strong>{money(candidate.total_amount, candidate.currency)}</strong> total · {durationLabel(candidate.total_duration_minutes)} travel time
          {' '}· {candidate.total_stops === null ? 'Stops unknown' : `${candidate.total_stops} total stops`}</p>
        {candidate.categories.length > 0 && <p className="muted">{candidate.categories.map(category => ({ cheapest: 'Cheapest', fastest: 'Fastest', fewest_stops: 'Fewest stops' }[category] ?? category.replaceAll('_', ' '))).join(' · ')} (within {candidate.currency})</p>}
      </div>)}
      <details><summary>Compare the differences</summary>
        {comparison.differences.filter(difference => index(difference.offer_id) > index(difference.relative_to_id))
          .map(difference => <Facts key={difference.id} difference={difference} comparison={comparison} />)}
        {comparison.notes.map(note => <p key={note} className="muted">{note}</p>)}
      </details>
    </div>}
    <h3 id="insight-title">Help me choose</h3>
    <p className="muted">Optional interpretation of the comparison above. Preferences do not change the available flight options.</p>
    <form onSubmit={submit} noValidate>
      <div className="field"><label htmlFor="travel-preference">Travel preference</label>
        <select ref={preferenceInput} id="travel-preference" value={preference} onChange={event => {
          resetInsight(); setPreference(event.target.value as TravelPreference | '')
        }}><option value="">Choose a preference</option>{preferences.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></div>
      <div className="field"><label htmlFor="preference-text">Anything else? (optional)</label>
        <textarea id="preference-text" maxLength={500} rows={2} value={text}
          placeholder="I'd pay up to $100 more for a nonstop flight."
          onChange={event => { resetInsight(); setText(event.target.value) }} /></div>
      <p className="muted">Only when requested, your preference, route, dates, and the small comparison above are sent to OpenAI. Avoid personal details.</p>
      <button className="secondary" disabled={loading || !comparison?.can_explain || !comparisonId} type="submit">
        {loading ? 'Interpreting trade-offs…' : 'Explain trade-offs with AI'}</button>
    </form>
    {!comparison && <p className="muted">Comparison data is unavailable. Try reopening flight details.</p>}
    {comparison && !comparison.can_explain && <p>Not enough distinct comparable offers for an AI explanation. You can still view the itineraries.</p>}
    {loading && <p role="status">Creating an interpretation from the returned flight facts…</p>}
    {error && <div role="alert"><p className="field-error">{error}</p>{expired && onRefresh && <button className="secondary" onClick={onRefresh}>Refresh flight offers</button>}</div>}
    {result && comparison && <div className="ai-explanation" aria-live="polite">
      <p className="eyebrow">AI interpretation · {preferences.find(option => option.value === result.preference)?.label}</p>
      <p>{result.insight.summary}</p>
      {result.insight.test_inventory && <p className="muted">Sandbox test inventory — not bookable.</p>}
      {result.insight.points.map(point => <div key={point.candidate_id}>
        <h4><a href={`#offer-${point.candidate_id}`} onClick={() => onInspect?.(point.candidate_id)}>{label(point.candidate_id)} · View itinerary</a></h4>
        <p>{point.explanation}</p>
        {point.difference_ids.map(id => {
          const difference = comparison.differences.find(item => item.id === id)
          return difference ? <Facts key={id} difference={difference} comparison={comparison} /> : null
        })}
      </div>)}
      <p className="muted">{result.insight.limitations}</p>
      <p className="muted">AI interprets these facts; it does not retrieve flights or determine availability.</p>
    </div>}

  </section>
}
