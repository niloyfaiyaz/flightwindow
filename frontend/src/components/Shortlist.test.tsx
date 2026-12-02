// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from '../App'
import { discoverFares } from '../lib/api'
import { searchFlights } from '../lib/flightsApi'
import { compareShortlist } from '../lib/shortlistApi'
import { DEFAULT_CONFIG, fetchConfig } from '../lib/configApi'
import { offer } from '../test/flightFixtures'
import { comparison } from '../test/insightFixtures'

vi.mock('../lib/placesApi', () => ({ suggestPlaces: vi.fn().mockResolvedValue([]) }))
vi.mock('../lib/flightsApi', () => ({ searchFlights: vi.fn() }))
vi.mock('../lib/api', () => ({ checkHealth: vi.fn(), discoverFares: vi.fn() }))
vi.mock('../lib/shortlistApi', () => ({ compareShortlist: vi.fn() }))
vi.mock('../lib/configApi', async importOriginal => ({ ...await importOriginal<typeof import('../lib/configApi')>(), fetchConfig: vi.fn() }))
const fares = [
  { depart_date: '2026-10-14', return_date: '2026-10-22', price: 693, stops: 0, duration_minutes: 1945, observed_at: '2026-09-23T14:43:22Z', provider: null },
  { depart_date: '2026-10-15', return_date: '2026-10-22', price: 650, stops: 0, duration_minutes: 1945, observed_at: '2026-09-23T14:43:22Z', provider: null },
]
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(fetchConfig).mockResolvedValue({ ...DEFAULT_CONFIG, presets: [{ id: 'week', name: 'One-week trip', origin: null, destination: null,
    depart_in_days: [21, 27], trip_length_days: [6, 9], currency: null, adults: null, cabin_class: 'business', max_connections: null }] })
  vi.mocked(discoverFares).mockResolvedValue(fares)
  vi.mocked(searchFlights).mockImplementation(async input => ({ live_mode: false, offers: [{ ...offer, id: `off-${input.departure_date}`,
    outbound: { ...offer.outbound, departing_at: `${input.departure_date}T10:00:00` } }] }))
})
afterEach(cleanup)

function searchWindow() {
  for (const [label, value] of Object.entries({ Origin: 'SFO', Destination: 'SIN', 'Earliest departure date': '2026-10-14',
    'Latest departure date': '2026-10-15', 'Earliest return date': '2026-10-22', 'Latest return date': '2026-10-23' })) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
}

it('pins offers from two date pairs and compares them on the server', async () => {
  vi.mocked(compareShortlist).mockResolvedValue({ comparison_id: 'cmp', comparison, live_mode: false })
  render(<App />)
  searchWindow()
  for (const date of ['2026-10-14', '2026-10-15']) {
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`Depart ${date}, return 2026-10-22`) }))
    fireEvent.click(await screen.findByRole('button', { name: /View all/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Add Test Airline .* to shortlist/ }))
  }
  expect(screen.getByText('Your shortlist · 2 of 5')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Compare 2 options' }))
  expect(compareShortlist).toHaveBeenCalledWith(['off-2026-10-14', 'off-2026-10-15'], expect.any(AbortSignal))
  expect(await screen.findByText('Options worth comparing')).toBeInTheDocument()
  const tray = screen.getByRole('region', { name: 'Compare across dates' })
  fireEvent.click(within(tray).getAllByRole('button', { name: /Remove Test Airline .* from shortlist/ })[0])
  expect(screen.getByText('Your shortlist · 1 of 5')).toBeInTheDocument()
  // Changing the shortlist discards the stale comparison.
  expect(screen.queryByText('Options worth comparing')).not.toBeInTheDocument()
})

it('passes trip options from config presets to detailed searches', async () => {
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: 'One-week trip' }))
  expect(screen.getByLabelText('Cabin')).toHaveValue('business')
  expect(screen.getByRole('status')).toHaveTextContent('Applied “One-week trip”')
  fireEvent.change(screen.getByLabelText('Adults'), { target: { value: '2' } })
  searchWindow()
  fireEvent.click(await screen.findByRole('button', { name: /Depart 2026-10-14, return 2026-10-22/ }))
  expect(searchFlights).toHaveBeenCalledWith(expect.objectContaining({ adults: 2, cabin_class: 'business' }), expect.any(AbortSignal))
  expect(screen.getByText(/2 adults · business/)).toBeInTheDocument()
})
