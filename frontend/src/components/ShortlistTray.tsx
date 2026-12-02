import { useEffect, useRef, useState } from 'react'
import type { ShortlistItem, ShortlistResult } from '../types'
import { compareShortlist } from '../lib/shortlistApi'
import { money } from '../lib/flights'
import { dateLabel } from '../lib/dates'
import { InsightPanel } from './InsightPanel'

type TrayProps = { items: ShortlistItem[]; max: number; onRemove: (id: string) => void; onClear: () => void }

/** Pinned offers from any date pair (or multi-city search) for one route, compared together. */
export function ShortlistTray(props: TrayProps) {
  const [open, setOpen] = useState(true)
  // Keyed by the pinned IDs: a changed shortlist starts with no (stale) comparison.
  return <TrayContent key={props.items.map(item => item.id).join(',')} {...props} open={open} onToggle={() => setOpen(value => !value)} />
}

function TrayContent({ items, max, onRemove, onClear, open, onToggle }: TrayProps & { open: boolean; onToggle: () => void }) {
  const [result, setResult] = useState<ShortlistResult | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function compare() {
    request.current?.abort()
    const controller = new AbortController(); request.current = controller
    setLoading(true); setError(''); setResult(null)
    try {
      const value = await compareShortlist(items.map(item => item.id), controller.signal)
      if (!controller.signal.aborted) setResult(value)
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Shortlist comparison is unavailable.')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  if (!items.length) return null
  return <section className="panel shortlist" aria-labelledby="shortlist-title">
    <div className="section-heading"><div><p className="eyebrow">Your shortlist · {items.length} of {max}</p>
      <h2 id="shortlist-title">Compare across dates</h2>
      <p className="muted">Options stay comparable for about 30 minutes after you open their dates.</p></div>
      <div className="shortlist-actions">
        <button type="button" className="secondary" aria-expanded={open} onClick={onToggle}>{open ? 'Collapse' : 'Expand'}</button>
        <button type="button" className="secondary" onClick={onClear}>Clear</button></div></div>
    {open && <>
      <ul className="shortlist-items">{items.map(item => <li key={item.id}>
        <div><strong>{item.airline}</strong> · {money(item.totalAmount, item.currency)}
          <span className="muted"> · {item.travelDates.map(dateLabel).join(' → ')}</span>
          <span className="muted"> · {item.label}</span></div>
        <button type="button" className="icon-button" aria-label={`Remove ${item.airline} ${money(item.totalAmount, item.currency)} from shortlist`}
          onClick={() => onRemove(item.id)}>×</button></li>)}</ul>
      <button type="button" className="primary" disabled={items.length < 2 || loading} onClick={compare}>
        {loading ? 'Comparing…' : items.length < 2 ? 'Pin at least 2 options' : `Compare ${items.length} options`}</button>
      {error && <p className="field-error" role="alert">{error}</p>}
      {result && <>
        <p className="inventory-disclosure">{result.live_mode ? 'Live-mode offers; prices can expire or change.' : 'Test inventory — sandbox data, not bookable.'}</p>
        <InsightPanel key={result.comparison_id} comparison={result.comparison} comparisonId={result.comparison_id} onRefresh={compare} />
      </>}
    </>}
  </section>
}
