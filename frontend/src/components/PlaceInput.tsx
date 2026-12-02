import { useEffect, useRef, useState } from 'react'
import { suggestPlaces, type Place } from '../lib/placesApi'

export function PlaceInput({ name, label, error, value, onChange }: {
  name: string; label: string; error?: string
  /** Externally set code (presets, leg chaining). Typing is never overwritten by its own echo. */
  value?: string; onChange: (code: string) => void
}) {
  const [text, setText] = useState(value ?? '')
  const emitted = useRef(value ?? '')
  useEffect(() => {
    if (value !== undefined && value !== emitted.current) { emitted.current = value; setText(value) }
  }, [value])
  function emit(code: string) { emitted.current = code; onChange(code) }
  const [query, setQuery] = useState('')
  const [places, setPlaces] = useState<Place[]>([])
  const [status, setStatus] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const request = useRef<AbortController | null>(null)
  useEffect(() => {
    if (query.trim().length < 2) return
    const controller = new AbortController()
    request.current = controller
    const timer = setTimeout(() => {
      setStatus('Looking for airports and cities…')
      void suggestPlaces(query.trim(), controller.signal).then(results => {
        if (controller.signal.aborted) return
        setPlaces(results); setStatus(results.length ? '' : 'No suggestions found. You can enter a three-letter code.')
      }).catch(reason => {
        if (!controller.signal.aborted) setStatus(reason.message)
      })
    }, 275)
    return () => { clearTimeout(timer); controller.abort() }
  }, [query])
  useEffect(() => {
    if (open && active >= 0) document.getElementById(`${name}-option-${active}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [active, open, name])
  function choose(place: Place) {
    request.current?.abort()
    setText(`${place.name} (${place.iata_code})`); setQuery(''); setOpen(false); setActive(-1)
    emit(place.iata_code)
  }
  return <div className="field place-field" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }}>
    <label htmlFor={name}>{label}</label>
    <input id={name} name={name} role="combobox" autoComplete="off" required maxLength={100}
      placeholder="City, airport or IATA code" value={text} aria-autocomplete="list"
      aria-expanded={open && query.trim().length >= 2} aria-controls={`${name}-suggestions`}
      aria-activedescendant={open && active >= 0 ? `${name}-option-${active}` : undefined}
      aria-invalid={Boolean(error)} aria-describedby={error ? `${name}-error` : undefined}
      onFocus={() => setOpen(true)} onChange={event => {
        request.current?.abort(); const value = event.target.value
        setText(/^[a-zA-Z]{3}$/.test(value) ? value.toUpperCase() : value); setQuery(value); setPlaces([]); setStatus(''); setActive(-1); setOpen(true)
        emit(value.trim().toUpperCase())
      }} onKeyDown={event => {
        if (event.key === 'Escape' && open) { event.stopPropagation(); event.preventDefault(); setOpen(false) }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault(); setOpen(true)
          setActive(index => places.length ? (index < 0 ? (event.key === 'ArrowDown' ? 0 : places.length - 1) : (index + (event.key === 'ArrowDown' ? 1 : places.length - 1)) % places.length) : -1)
        }
        if (event.key === 'Enter' && open && active >= 0 && places[active]) { event.preventDefault(); choose(places[active]) }
      }} />
    {open && query.trim().length >= 2 && <div className="place-popup">
      {status && <p role="status">{status}</p>}
      <ul id={`${name}-suggestions`} role="listbox" aria-label={`${label} suggestions`}>
        {places.map((place, index) => <li key={`${place.type}-${place.iata_code}`} id={`${name}-option-${index}`}
          role="option" aria-selected={index === active} onMouseDown={event => event.preventDefault()}
          onClick={() => choose(place)}>
          <strong>{place.name} ({place.iata_code})</strong><span>{place.city_name} · {place.type === 'city' ? 'All airports in city' : 'Airport'}</span>
        </li>)}
      </ul>
    </div>}
    {error && <span className="field-error" id={`${name}-error`}>{error}</span>}
  </div>
}
