import type { AppConfig } from '../types'
import { API_BASE } from './apiBase'

// Mirrors backend defaults so the app still works if /api/config is unreachable.
export const DEFAULT_CONFIG: AppConfig = {
  search: { currency: 'USD', adults: 1, cabin_class: 'economy', max_connections: null },
  limits: { max_window_days: 14, max_multi_city_legs: 4, max_shortlist: 5, discovery_concurrency: 2 },
  presets: [],
}

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)

export async function fetchConfig(signal: AbortSignal): Promise<AppConfig> {
  try {
    const response = await fetch(`${API_BASE}/api/config`, { signal })
    if (!response.ok) return DEFAULT_CONFIG
    const data: unknown = await response.json()
    if (!record(data) || !record(data.search) || !record(data.limits) || !Array.isArray(data.presets)) return DEFAULT_CONFIG
    return { search: { ...DEFAULT_CONFIG.search, ...data.search }, limits: { ...DEFAULT_CONFIG.limits, ...data.limits },
      presets: data.presets as AppConfig['presets'] }
  } catch {
    return DEFAULT_CONFIG
  }
}
