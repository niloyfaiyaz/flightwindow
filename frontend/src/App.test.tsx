// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from './App'
import { checkHealth, discoverFares } from './lib/api'
import { searchFlights } from './lib/flightsApi'
import { DEFAULT_CONFIG, fetchConfig } from './lib/configApi'
import type { Fare } from './types'

vi.mock('./lib/placesApi', () => ({ suggestPlaces: vi.fn().mockResolvedValue([]) }))
vi.mock('./lib/flightsApi', () => ({ searchFlights: vi.fn() }))
vi.mock('./lib/api', () => ({ checkHealth: vi.fn(), discoverFares: vi.fn() }))
vi.mock('./lib/configApi', async importOriginal => {
  const original = await importOriginal<typeof import('./lib/configApi')>()
  return { ...original, fetchConfig: vi.fn().mockResolvedValue(original.DEFAULT_CONFIG) }
})
const fare: Fare = { depart_date: '2026-10-14', return_date: '2026-10-22', price: 693,
  stops: 0, duration_minutes: 1945, observed_at: '2026-09-23T14:43:22Z', provider: 'Test seller' }
beforeEach(() => { vi.resetAllMocks(); vi.mocked(fetchConfig).mockResolvedValue(DEFAULT_CONFIG); vi.mocked(checkHealth).mockResolvedValue(true); vi.mocked(searchFlights).mockResolvedValue({ live_mode: false, offers: [] }) })
afterEach(cleanup)
function fill() {
  for (const [label, value] of Object.entries({ Origin: 'sfo', Destination: 'sin',
    'Earliest departure date': '2026-10-14', 'Latest departure date': '2026-10-15',
    'Earliest return date': '2026-10-22', 'Latest return date': '2026-10-23' })) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }
}

it('shows initial guidance and validation without issuing fare requests', async () => {
  render(<App />)
  expect(screen.getByText('Compare dates at a glance')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  expect(screen.getByRole('alert')).toHaveTextContent('Check the highlighted fields')
  expect(screen.getByLabelText('Origin')).toHaveFocus()
  expect(discoverFares).not.toHaveBeenCalled()
  expect(screen.queryByText('Backend connected')).not.toBeInTheDocument()
})

it('renders sparse fares and selection metadata with no interactive missing cells', async () => {
  vi.mocked(discoverFares).mockResolvedValue([fare])
  render(<App />); fill()
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  const cell = await screen.findByRole('button', { name: /Depart 2026-10-14, return 2026-10-22/ })
  expect(screen.getAllByLabelText('No fare observation returned')).toHaveLength(3)
  expect(screen.getByText(/Coverage is sparse/)).toBeInTheDocument()
  fireEvent.click(cell)
  expect(cell).toHaveAttribute('aria-pressed', 'true')
  expect(searchFlights).toHaveBeenCalledWith({ origin: 'SFO', destination: 'SIN', departure_date: '2026-10-14', return_date: '2026-10-22', cabin_class: 'economy', adults: 1 }, expect.any(AbortSignal))
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  expect(screen.getByText(/Test seller/)).toBeInTheDocument()
  expect(screen.getByText(/32h 25m/)).toBeInTheDocument()
  expect(screen.getByText('2026-09-23 14:43:22 UTC')).toBeInTheDocument()
  expect(vi.mocked(discoverFares).mock.calls[0][0].origin).toBe('SFO')
})

it('shows empty observations and preserves the missing-fare disclosure', async () => {
  vi.mocked(discoverFares).mockResolvedValue([])
  render(<App />); fill()
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  expect(await screen.findByText(/No fare observations returned for this window/)).toBeInTheDocument()
  expect(screen.getByText(/not necessarily that no flight exists/)).toBeInTheDocument()
})

it('handles provider errors and permits retry with saved form values', async () => {
  vi.mocked(discoverFares).mockRejectedValueOnce(new Error('The fare provider is unavailable right now. Please try again shortly.')).mockResolvedValueOnce([])
  render(<App />); fill()
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('provider is unavailable')
  expect(screen.getByLabelText('Origin')).toHaveValue('SFO')
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  await screen.findByText(/No fare observations returned/)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

it('disables form while loading and discards a cancelled response', async () => {
  let resolve!: (fares: Fare[]) => void
  vi.mocked(discoverFares).mockReturnValue(new Promise(done => { resolve = done }))
  render(<App />); fill()
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  expect(screen.getByLabelText('Origin')).toBeDisabled()
  expect(screen.getByText('Checking your travel window')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel search' }))
  resolve([fare])
  await waitFor(() => expect(screen.getByLabelText('Origin')).toBeEnabled())
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
})

it('renders overlapping invalid date pairs without buttons', async () => {
  vi.mocked(discoverFares).mockResolvedValue([])
  render(<App />); fill()
  fireEvent.change(screen.getByLabelText('Earliest return date'), { target: { value: '2026-10-14' } })
  fireEvent.change(screen.getByLabelText('Latest return date'), { target: { value: '2026-10-15' } })
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  const unavailable = await screen.findByLabelText('Unavailable: return precedes departure')
  expect(unavailable.closest('td')?.querySelector('button')).toBeNull()
})

it('uses a currency selector and retains direct IATA fallback with no suggestion service', async () => {
  vi.mocked(discoverFares).mockResolvedValue([])
  render(<App />); fill()
  const currency = screen.getByRole('combobox', { name: 'Currency' })
  expect(currency).toHaveValue('USD')
  fireEvent.change(currency, { target: { value: 'EUR' } })
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  await screen.findByText(/No fare observations returned/)
  expect(discoverFares).toHaveBeenCalledWith(expect.objectContaining({ origin: 'SFO', destination: 'SIN', currency: 'EUR' }), expect.any(AbortSignal), 2)
})

it('discloses city-wide fares when the provider priced a metro city', async () => {
  vi.mocked(discoverFares).mockResolvedValue([{ ...fare, destination_city: 'XSP' }])
  render(<App />); fill()
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  expect(await screen.findByText(/City-wide fares: the fare source priced SIN → all XSP airports/)).toBeInTheDocument()
  expect(screen.getByText(/Detailed flight options still search the exact airports/)).toBeInTheDocument()
})
