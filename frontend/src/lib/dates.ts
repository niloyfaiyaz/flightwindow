const DAY = 86_400_000

export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const timestamp = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value
}

export function addDays(value: string, count: number): string {
  return new Date(Date.parse(`${value}T00:00:00Z`) + count * DAY).toISOString().slice(0, 10)
}

// Inclusive calendar dates, using UTC to avoid daylight-saving shifts.
export function dateWindow(start: string, end: string): string[] {
  if (!isDate(start) || !isDate(end) || end < start) return []
  const count = Math.round((Date.parse(end) - Date.parse(start)) / DAY) + 1
  return Array.from({ length: count }, (_, index) => addDays(start, index))
}

export function dateLabel(value: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${value}T00:00:00Z`))
}
