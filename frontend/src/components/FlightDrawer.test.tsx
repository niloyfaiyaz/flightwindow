// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FlightDrawer } from './FlightDrawer'
import { searchFlights } from '../lib/flightsApi'
import { cell, offer, search } from '../test/flightFixtures'
import type { FlightResponse } from '../types'

vi.mock('../lib/flightsApi', () => ({ searchFlights: vi.fn() }))
beforeEach(() => vi.resetAllMocks())
afterEach(cleanup)

it('opens with immediate dates, cached fare and sandbox disclosure while loading', () => {
  vi.mocked(searchFlights).mockReturnValue(new Promise(() => {}))
  render(<FlightDrawer search={search} cell={cell} onClose={vi.fn()} />)
  expect(screen.getByRole('dialog', { name: 'SFO → SIN' })).toBeInTheDocument()
  expect(screen.getByText('Oct 14 → Oct 22')).toBeInTheDocument()
  expect(screen.getByText('USD 693.00')).toBeInTheDocument()
  expect(screen.getByText(/sandbox data and are not bookable/)).toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('Finding detailed itineraries')
  expect(screen.getByRole('button', { name: 'Close flight details' })).toHaveFocus()
  expect(searchFlights).toHaveBeenCalledWith({ origin: 'SFO', destination: 'SIN', departure_date: '2026-10-14',
    return_date: '2026-10-22', adults: 1, cabin_class: 'economy' }, expect.any(AbortSignal))
})

it('renders normalized offers, factual labels and expanded details separately from the matrix fare', async () => {
  const faster = { ...offer, id: 'faster', total_amount: '808.73', outbound: { ...offer.outbound, duration_minutes: 710 } }
  vi.mocked(searchFlights).mockResolvedValue({ live_mode: false, offers: [offer, faster] })
  render(<FlightDrawer search={search} cell={cell} onClose={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: /View all/ }))
  expect(await screen.findByText('USD 745.73')).toBeInTheDocument()
  expect(screen.getByText('USD 693.00')).toBeInTheDocument()
  expect(screen.getByText(/2 flight options found/)).toBeInTheDocument()
  expect(screen.getByText('CHEAPEST')).toBeInTheDocument()
  expect(screen.getByText('FASTEST')).toBeInTheDocument()
  expect(screen.getByText(/\+USD 63.00 compared with cheapest/)).toHaveTextContent('4h 50m faster')
  expect(screen.getAllByText(/Operated by Test Operator/).length).toBeGreaterThan(0)
  fireEvent.click(screen.getAllByText('Segments, connections, cabin & baggage')[0])
  expect(screen.getAllByText(/TA123/).length).toBeGreaterThan(0)
  expect(screen.getAllByText(/1 checked bag/).length).toBeGreaterThan(0)
  expect(screen.queryByRole('button', { name: /book/i })).not.toBeInTheDocument()
})

it('shows empty detailed offers without discrediting the cached fare', async () => {
  vi.mocked(searchFlights).mockResolvedValue({ live_mode: false, offers: [] })
  render(<FlightDrawer search={search} cell={cell} onClose={vi.fn()} />)
  expect(await screen.findByText(/No flight options found/)).toHaveTextContent('cached matrix observation can still exist')
})

it('shows sanitized error and retries inside the drawer', async () => {
  vi.mocked(searchFlights).mockRejectedValueOnce(new Error('Detailed provider unavailable.')).mockResolvedValueOnce({ live_mode: false, offers: [offer] })
  render(<FlightDrawer search={search} cell={cell} onClose={vi.fn()} />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Detailed provider unavailable')
  fireEvent.click(screen.getByRole('button', { name: 'Retry detailed search' }))
  fireEvent.click(await screen.findByRole('button', { name: /View all/ }))
  expect(await screen.findByText('USD 745.73')).toBeInTheDocument()
})

it('closes by button and Escape and restores focus on unmount', () => {
  vi.mocked(searchFlights).mockReturnValue(new Promise(() => {}))
  const trigger = document.createElement('button'); document.body.append(trigger); trigger.focus()
  const onClose = vi.fn()
  const view = render(<FlightDrawer search={search} cell={cell} onClose={onClose} />)
  fireEvent.click(screen.getByRole('button', { name: 'Close flight details' }))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(onClose).toHaveBeenCalledTimes(2)
  const signal = vi.mocked(searchFlights).mock.calls[0][1]
  view.unmount()
  expect(signal.aborted).toBe(true)
  expect(trigger).toHaveFocus()
  trigger.remove()
})

it('discards stale requests when switching selected cells', async () => {
  let resolveOld!: (response: FlightResponse) => void
  vi.mocked(searchFlights).mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve }))
    .mockResolvedValueOnce({ live_mode: false, offers: [{ ...offer, id: 'new', airline: 'New Airline' }] })
  const onClose = vi.fn()
  const view = render(<FlightDrawer key={cell.key} search={search} cell={cell} onClose={onClose} />)
  const oldSignal = vi.mocked(searchFlights).mock.calls[0][1]
  const nextCell = { ...cell, key: 'new', departDate: '2026-10-15' }
  view.rerender(<FlightDrawer key={nextCell.key} search={search} cell={nextCell} onClose={onClose} />)
  fireEvent.click(await screen.findByRole('button', { name: /View all/ }))
  await screen.findByText('New Airline')
  await act(async () => resolveOld({ live_mode: false, offers: [{ ...offer, airline: 'Old Airline' }] }))
  expect(oldSignal.aborted).toBe(true)
  expect(screen.queryByText('Old Airline')).not.toBeInTheDocument()
  expect(screen.getByText('Oct 15 → Oct 22')).toBeInTheDocument()
})

it('reflects verified live mode without implying booking is available', async () => {
  vi.mocked(searchFlights).mockResolvedValue({ live_mode: true, offers: [{ ...offer, live_mode: true }] })
  render(<FlightDrawer search={search} cell={cell} onClose={vi.fn()} />)
  await waitFor(() => expect(screen.getByText(/Live-mode offers returned/)).toHaveTextContent('Booking is not available'))
})

it('uses a modal full-screen panel on narrow screens and keeps keyboard focus inside', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.mocked(searchFlights).mockResolvedValue({ live_mode: false, offers: [] })
  const view = render(<FlightDrawer search={search} cell={cell} onClose={vi.fn()} />)
  expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true')
  expect(document.body.style.overflow).toBe('hidden')
  await screen.findByText(/No flight options found/)
  fireEvent.keyDown(document, { key: 'Tab' })
  expect(screen.getByRole('button', { name: 'Close flight details' })).toHaveFocus()
  view.unmount()
  expect(document.body.style.overflow).toBe('')
  vi.unstubAllGlobals()
})
