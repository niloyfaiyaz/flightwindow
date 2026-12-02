import type { FareMatrixData, MatrixCell, SearchWindow } from '../types'
import { dateLabel } from '../lib/dates'

function formatPrice(price: number, currency: string): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay: 'code',
    minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(price)
}

export function FareMatrix({ search, matrix, selected, onSelect, scope }: {
  search: SearchWindow; matrix: FareMatrixData; selected: MatrixCell | null; onSelect: (cell: MatrixCell) => void
  scope?: { origin: string | null; destination: string | null }
}) {
  const widened = [scope?.origin && `${search.origin} → all ${scope.origin} airports`,
    scope?.destination && `${search.destination} → all ${scope.destination} airports`].filter(Boolean)
  return <section className="panel results" aria-labelledby="results-title">
    <div className="section-heading"><div><p className="eyebrow">Your travel window</p>
      <h2 id="results-title">{search.origin} → {search.destination}</h2>
      <p className="muted">{search.departStart} – {search.departEnd} outbound · {search.returnStart} – {search.returnEnd} return</p>
    </div>{matrix.lowestPrice !== null && <div className="lowest-total"><span>Lowest observed</span>
      <strong>{formatPrice(matrix.lowestPrice, search.currency)}</strong></div>}</div>
    <p role="status">{matrix.populatedCount === 0 ? 'No fare observations returned for this window.'
      : `${matrix.populatedCount} of ${matrix.validCount} valid date pairs have an observed fare.`}
      {matrix.populatedCount > 0 && matrix.populatedCount < matrix.validCount && ' Coverage is sparse; unobserved pairs remain blank.'}
      {matrix.populatedCount === 0 && ' Try different dates or search again later.'}</p>
    <p id="fare-disclosure" className="disclosure">Fares are observed/cached data and may have changed.
      {' '}“—” means no fare observation was returned, not necessarily that no flight exists.
      {' '}Each price is the lowest observation returned for that date pair.</p>
    {widened.length > 0 && <p className="disclosure scope-disclosure">City-wide fares: the fare source priced {widened.join(' and ')}.
      {' '}These observations may use a different airport in the same city. Detailed flight options still search the exact airports you entered.</p>}
    <p className="matrix-hint">Departure dates ↓ · Return dates → · Prices in {search.currency}. Scroll to explore all dates.</p>
    <div className="matrix-scroll" role="region" aria-label="Flexible-date fares, scrollable table" tabIndex={0} aria-describedby="fare-disclosure">
      <table>
        <caption className="sr-only">Observed fares for {search.origin} to {search.destination}; rows are departures and columns are returns.</caption>
        <thead><tr><th scope="col" className="corner">Depart ↓<br />Return →</th>
          {matrix.returns.map(date => <th key={date} scope="col"><time dateTime={date} title={date}>{dateLabel(date)}</time></th>)}
        </tr></thead>
        <tbody>{matrix.rows.map((row, index) => <tr key={matrix.departures[index]}>
          <th scope="row"><time dateTime={matrix.departures[index]} title={matrix.departures[index]}>{dateLabel(matrix.departures[index])}</time></th>
          {row.map(cell => <td key={cell.key} className={!cell.available ? 'unavailable' : ''}>
            {!cell.available ? <span aria-label="Unavailable: return precedes departure">×<span className="cell-note">Unavailable</span></span>
              : cell.fare ? <button type="button" className={`fare-cell ${cell.lowest ? 'lowest' : ''}`}
                aria-pressed={selected?.key === cell.key}
                aria-haspopup="dialog"
                aria-label={`Depart ${cell.departDate}, return ${cell.returnDate}, ${formatPrice(cell.fare.price, search.currency)}${cell.lowest ? ', lowest observed fare' : ''}`}
                onClick={() => onSelect(cell)}>
                <strong>{formatPrice(cell.fare.price, search.currency)}</strong>
                {cell.lowest && <span className="cell-note">Lowest</span>}
                {selected?.key === cell.key && <span className="cell-note">✓ Selected</span>}
              </button> : <span className="missing" aria-label="No fare observation returned">—</span>}
          </td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <p className="legend"><span>Lowest = lowest observed fare in this window</span><span>× Unavailable = return before departure</span></p>

  </section>
}
