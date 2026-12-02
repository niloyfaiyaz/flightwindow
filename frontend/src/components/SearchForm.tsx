import { useEffect, useRef, useState } from 'react'
import type { AppConfig, FormErrors, SearchWindow, TripOptions } from '../types'
import { PlaceInput } from './PlaceInput'
import { TripOptionsFields } from './TripOptionsFields'
import { normalizeSearch, validateSearch } from '../lib/search'
import { applyPreset, loadSavedPresets, storeSavedPresets, type SavedPreset } from '../lib/presets'
import { DEFAULT_CONFIG } from '../lib/configApi'

const empty: SearchWindow = { origin: '', destination: '', departStart: '', departEnd: '',
  returnStart: '', returnEnd: '', currency: 'USD' }

export function SearchForm({ loading, onSearch, config = DEFAULT_CONFIG, options, onOptionsChange }: {
  loading: boolean; onSearch: (search: SearchWindow) => void
  config?: AppConfig; options?: TripOptions; onOptionsChange?: (options: TripOptions) => void
}) {
  const [value, setValue] = useState<SearchWindow>({ ...empty, currency: config.search.currency })
  const [errors, setErrors] = useState<FormErrors>({})
  const [saved, setSaved] = useState<SavedPreset[]>(loadSavedPresets)
  const [presetNote, setPresetNote] = useState('')
  const form = useRef<HTMLFormElement>(null)
  const maxDays = config.limits.max_window_days
  const currencyTouched = useRef(false)
  // Config arrives after first render; adopt its default currency unless the traveler already picked one.
  useEffect(() => {
    if (!currencyTouched.current) setValue(current => ({ ...current, currency: config.search.currency }))
  }, [config.search.currency])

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

  function use(search: SearchWindow, nextOptions: TripOptions | undefined, name: string) {
    setValue(search); setErrors({})
    if (nextOptions) onOptionsChange?.(nextOptions)
    setPresetNote(`Applied “${name}”. Review the dates, then search.`)
  }

  function save() {
    const normalized = normalizeSearch(value)
    if (Object.keys(validateSearch(normalized, maxDays)).length || !options) {
      setPresetNote('Fill in a valid route and dates before saving a preset.'); return
    }
    const preset: SavedPreset = { id: `saved-${Date.now()}`, name: `${normalized.origin} → ${normalized.destination}, ${normalized.departStart}`,
      search: normalized, options }
    const next = [preset, ...saved.filter(item => item.name !== preset.name)]
    setSaved(next); storeSavedPresets(next); setPresetNote(`Saved “${preset.name}” in this browser.`)
  }

  function remove(id: string) {
    const next = saved.filter(item => item.id !== id)
    setSaved(next); storeSavedPresets(next)
  }

  const hasPresets = config.presets.length > 0 || saved.length > 0
  return <form ref={form} className="search-form panel" noValidate onSubmit={event => {
    event.preventDefault()
    const normalized = normalizeSearch(value)
    const nextErrors = validateSearch(normalized, maxDays)
    setValue(normalized)
    setErrors(nextErrors)
    const first = Object.keys(nextErrors)[0]
    if (first) { form.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus(); return }
    onSearch(normalized)
  }}>
    <div className="section-heading"><div><h2>Find your travel window</h2>
      <p className="muted">Choose up to {maxDays} dates in each window, including the first and last day.</p></div></div>
    <fieldset disabled={loading}>
      <legend className="sr-only">Route and date windows</legend>
      {(hasPresets || options) && <div className="preset-bar" role="group" aria-label="Search presets">
        {config.presets.map(preset => <button type="button" key={preset.id} className="chip"
          onClick={() => { const next = applyPreset(preset, value, options ?? { adults: 1, cabinClass: 'economy', maxConnections: null }); use(next.search, options && next.options, preset.name) }}>
          {preset.name}</button>)}
        {saved.map(preset => <span key={preset.id} className="chip saved">
          <button type="button" onClick={() => use(preset.search, preset.options, preset.name)}>{preset.name}</button>
          <button type="button" aria-label={`Delete preset ${preset.name}`} onClick={() => remove(preset.id)}>×</button></span>)}
        {options && <button type="button" className="chip ghost" onClick={save}>+ Save current search</button>}
      </div>}
      {presetNote && <p className="muted preset-note" role="status">{presetNote}</p>}
      <div className="route-fields">{(['origin', 'destination'] as const).map(name =>
        <PlaceInput key={name} name={name} label={name === 'origin' ? 'Origin' : 'Destination'} error={errors[name]} value={value[name]}
          onChange={code => { setValue(current => ({ ...current, [name]: code })); setErrors(current => ({ ...current, [name]: undefined })) }} />)}
        <div className="field"><label htmlFor="currency">Currency</label><select id="currency" name="currency" value={value.currency}
          onChange={event => { currencyTouched.current = true; setValue(current => ({ ...current, currency: event.target.value })) }}>
          {['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'SGD', 'JPY', 'INR'].map(code => <option key={code}>{code}</option>)}
        </select></div></div>
      {options && onOptionsChange ? <TripOptionsFields options={options} onChange={onOptionsChange} />
        : <p className="input-hint">Search for a city or airport, or enter a three-letter code. Detailed offers are for one adult in economy.</p>}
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
