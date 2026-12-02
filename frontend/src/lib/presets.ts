import type { AppConfig, Preset, SearchWindow, TripOptions } from '../types'
import { addDays } from './dates'

export interface SavedPreset { id: string; name: string; search: SearchWindow; options: TripOptions }
const STORAGE_KEY = 'flightwindow.presets.v1'

export function today(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

export function optionsFromConfig(config: AppConfig): TripOptions {
  return { adults: config.search.adults, cabinClass: config.search.cabin_class, maxConnections: config.search.max_connections }
}

/** Shared presets are relative to today, so they never point at past dates. */
export function applyPreset(preset: Preset, current: SearchWindow, options: TripOptions, from = today()) {
  const [d0, d1] = preset.depart_in_days, [t0, t1] = preset.trip_length_days
  const search: SearchWindow = { ...current,
    origin: preset.origin ?? current.origin, destination: preset.destination ?? current.destination,
    currency: preset.currency ?? current.currency,
    departStart: addDays(from, d0), departEnd: addDays(from, d1),
    returnStart: addDays(from, d0 + t0), returnEnd: addDays(from, d1 + t1) }
  const nextOptions: TripOptions = { adults: preset.adults ?? options.adults, cabinClass: preset.cabin_class ?? options.cabinClass,
    maxConnections: preset.max_connections !== null && preset.max_connections !== undefined ? preset.max_connections : options.maxConnections }
  return { search, options: nextOptions }
}

// Browser storage is a convenience only: every access may throw (private mode, blocked storage).
export function loadSavedPresets(): SavedPreset[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(value) ? value.filter(item => item && typeof item.id === 'string' && item.search && item.options) : []
  } catch {
    return []
  }
}

export function storeSavedPresets(presets: SavedPreset[]): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(presets.slice(0, 12))) } catch { /* storage unavailable */ }
}
