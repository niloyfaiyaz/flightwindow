import { useRef, useState } from 'react'
import type { FormErrors, SearchWindow } from '../types'
import { PlaceInput } from './PlaceInput'
import { normalizeSearch, validateSearch } from '../lib/search'

const initial: SearchWindow = { origin: '', destination: '', departStart: '', departEnd: '',
  returnStart: '', returnEnd: '', currency: 'USD' }

export function SearchForm({ loading, onSearch }: { loading: boolean; onSearch: (search: SearchWindow) => void }) {
  const [value, setValue] = useState(initial)
  const [errors, setErrors] = useState<FormErrors>({})
  const form = useRef<HTMLFormElement>(null)

  function field(name: keyof SearchWindow, label: string, type = 'text', placeholder?: string) {
    return <div className="field">
      <label htmlFor={name}>{label}</label>
      <input id={name} name={name} type={type} value={value[name]} placeholder={placeholder}
        required maxLength={type === 'text' ? 3 : undefined} autoComplete="off"
        aria-invalid={Boolean(errors[name])} aria-describedby={errors[name] ? `${name}-error` : undefined}
        onChange={event => {
          setValue(current => ({ ...current, [name]: type === 'text' ? event.target.value.toUpperCase() : event.target.value }))
          setErrors(current => ({ ...current, [name]: undefined }))
        }} />
      {errors[name] && <span className="field-error" id={`${name}-error`}>{errors[name]}</span>}
    </div>
  }

  return <form ref={form} className="search-form panel" noValidate onSubmit={event => {
    event.preventDefault()
    const normalized = normalizeSearch(value)
    const nextErrors = validateSearch(normalized)
    setValue(normalized)
    setErrors(nextErrors)
    const first = Object.keys(nextErrors)[0]
    if (first) { form.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus(); return }
    onSearch(normalized)
  }}>
    <div className="section-heading"><div><h2>Find your travel window</h2>
      <p className="muted">Choose up to 14 dates in each window, including the first and last day.</p></div></div>
    <fieldset disabled={loading}>
      <legend className="sr-only">Route and date windows</legend>
      <div className="route-fields">{(['origin', 'destination'] as const).map(name =>
        <PlaceInput key={name} name={name} label={name === 'origin' ? 'Origin' : 'Destination'} error={errors[name]}
          onChange={code => { setValue(current => ({ ...current, [name]: code })); setErrors(current => ({ ...current, [name]: undefined })) }} />)}
        <div className="field"><label htmlFor="currency">Currency</label><select id="currency" name="currency" value={value.currency}
          onChange={event => setValue(current => ({ ...current, currency: event.target.value }))}>
          {['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'SGD', 'JPY', 'INR'].map(code => <option key={code}>{code}</option>)}
        </select></div></div>
      <p className="input-hint">Search for a city or airport, or enter a three-letter code. Detailed offers are for one adult in economy.</p>
      <div className="date-groups">
        <div className="date-group"><h3>Depart</h3><div className="date-fields">
          {field('departStart', 'Earliest departure date', 'date')}{field('departEnd', 'Latest departure date', 'date')}
        </div></div>
        <div className="date-group"><h3>Return</h3><div className="date-fields">
          {field('returnStart', 'Earliest return date', 'date')}{field('returnEnd', 'Latest return date', 'date')}
        </div></div>
      </div>
      <div className="form-footer"><p className="muted">Windows may overlap. Returns before departure are unavailable.</p>
        <button className="primary" type="submit">{loading ? 'Searching…' : 'Search'}</button></div>
    </fieldset>
    {Object.values(errors).some(Boolean) && <p className="field-error" role="alert">Check the highlighted fields before searching.</p>}
  </form>
}
