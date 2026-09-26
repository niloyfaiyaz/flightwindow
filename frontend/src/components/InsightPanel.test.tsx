// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { InsightPanel } from './InsightPanel'
import { FlightDrawer } from './FlightDrawer'
import { requestInsight } from '../lib/insightsApi'
import { searchFlights } from '../lib/flightsApi'
import { comparison, comparisonId, fastOffer, insightResponse } from '../test/insightFixtures'
import { cell, offer, search } from '../test/flightFixtures'
import type { InsightResponse } from '../types'

vi.mock('../lib/insightsApi', () => ({ requestInsight: vi.fn() }))
vi.mock('../lib/flightsApi', () => ({ searchFlights: vi.fn() }))
beforeEach(() => vi.resetAllMocks())
afterEach(cleanup)
const button = () => screen.getByRole('button', { name: 'Explain trade-offs with AI' })
const choose = () => fireEvent.change(screen.getByLabelText('Travel preference'), { target: { value: 'fewest_stops' } })

it('provides four options, requires a selection, and does not send preferences on edit', () => {
  render(<InsightPanel comparison={comparison} comparisonId={comparisonId} />)
  for (const name of ['Lowest price', 'Shortest travel time', 'Fewest stops', 'Balanced']) expect(screen.getByRole('option', { name })).toBeInTheDocument()
  fireEvent.click(button())
  expect(screen.getByRole('alert')).toHaveTextContent('Choose a travel preference')
  expect(screen.getByLabelText('Travel preference')).toHaveFocus()
  choose()
  fireEvent.change(screen.getByLabelText('Anything else? (optional)'), { target: { value: "I'd pay up to $100 more for a nonstop flight." } })
  expect(requestInsight).not.toHaveBeenCalled()
})

it('sends optional text only on request and shows loading without hiding deterministic facts', () => {
  vi.mocked(requestInsight).mockReturnValue(new Promise(() => {}))
  render(<InsightPanel comparison={comparison} comparisonId={comparisonId} />)
  choose()
  fireEvent.change(screen.getByLabelText('Anything else? (optional)'), { target: { value: '  Prefer fewer connections.  ' } })
  fireEvent.click(button())
  expect(requestInsight).toHaveBeenCalledWith(comparisonId, 'fewest_stops', 'Prefer fewer connections.', comparison, expect.any(AbortSignal))
  expect(screen.getByRole('status')).toHaveTextContent('returned flight facts')
  expect(screen.getByText(/\+USD 65.00/)).toHaveTextContent('4h 50m faster · 1 fewer stop(s)')
  expect(screen.getByRole('button', { name: 'Interpreting trade-offs…' })).toBeDisabled()
})

it('renders successful interpretation with its candidate references and Python evidence', async () => {
  vi.mocked(requestInsight).mockResolvedValue(insightResponse)
  render(<InsightPanel comparison={comparison} comparisonId={comparisonId} />)
  choose(); fireEvent.click(button())
  expect(await screen.findByText(insightResponse.insight.summary)).toBeInTheDocument()
  expect(screen.getByText(insightResponse.insight.points[0].explanation)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Option B · View itinerary' })).toHaveAttribute('href', '#offer-off_fast')
  expect(screen.getAllByText(/\+USD 65.00/)).toHaveLength(2)
  expect(screen.getByText(/does not retrieve flights or determine availability/)).toBeInTheDocument()
  expect(screen.getByText('Sandbox test inventory — not bookable.')).toBeInTheDocument()
})

it('keeps actual offer cards and candidate inspection available when AI fails', async () => {
  vi.mocked(searchFlights).mockResolvedValue({ live_mode: false, offers: [offer, fastOffer], comparison_id: comparisonId, comparison })
  vi.mocked(requestInsight).mockRejectedValue(new Error('AI insights are not configured. Your factual comparison is still available.'))
  render(<FlightDrawer search={search} cell={cell} onClose={vi.fn()} />)
  await screen.findByLabelText('Travel preference')
  choose(); fireEvent.click(button())
  expect(await screen.findByRole('alert')).toHaveTextContent('AI insights are not configured')
  const inspect = screen.getByRole('link', { name: 'View itinerary · Option B · Test Airline' })
  expect(inspect).toHaveAttribute('href', '#offer-off_fast')
  fireEvent.click(inspect)
  const card = document.getElementById('offer-off_fast')
  expect(card).toHaveTextContent('USD 810.73')
  expect(card?.querySelector('details summary')).toHaveTextContent('Segments, connections, cabin & baggage')
  expect(screen.getByText(/\+USD 65.00 · 4h 50m faster/)).toBeInTheDocument()
})

it('disables AI for insufficient offers while retaining candidates', () => {
  render(<InsightPanel comparison={{ ...comparison, can_explain: false, candidates: comparison.candidates.slice(0, 1), differences: [] }} comparisonId={comparisonId} />)
  expect(button()).toBeDisabled()
  expect(screen.getByText(/Not enough distinct comparable offers/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /View itinerary · Option A/ })).toBeInTheDocument()
  expect(requestInsight).not.toHaveBeenCalled()
})

it('discards a stale insight when the preference changes', async () => {
  let resolve!: (response: InsightResponse) => void
  vi.mocked(requestInsight).mockReturnValue(new Promise(done => { resolve = done }))
  render(<InsightPanel comparison={comparison} comparisonId={comparisonId} />)
  choose(); fireEvent.click(button())
  const signal = vi.mocked(requestInsight).mock.calls[0][4]
  fireEvent.change(screen.getByLabelText('Travel preference'), { target: { value: 'balanced' } })
  await act(async () => resolve(insightResponse))
  expect(signal.aborted).toBe(true)
  expect(screen.queryByText(insightResponse.insight.summary)).not.toBeInTheDocument()
  expect(button()).toBeEnabled()
})

it('aborts an in-flight insight when drawer contents unmount', () => {
  vi.mocked(requestInsight).mockReturnValue(new Promise(() => {}))
  const view = render(<InsightPanel comparison={comparison} comparisonId={comparisonId} />)
  choose(); fireEvent.click(button())
  const signal = vi.mocked(requestInsight).mock.calls[0][4]
  view.unmount()
  expect(signal.aborted).toBe(true)
})

it('renders mixed currencies and missing-data basis without calculating a conversion', () => {
  const mixed = { ...comparison, candidates: [{ ...comparison.candidates[0], total_duration_minutes: null, total_stops: null },
    { ...comparison.candidates[1], currency: 'EUR' }], differences: [{ ...comparison.differences[1], currency: null,
      price_difference: null, price_text: 'Different currencies; price not compared', duration_difference_minutes: null,
      duration_text: 'Duration comparison unknown', stop_difference: null, stops_text: 'Stop comparison unknown' }] }
  render(<InsightPanel comparison={mixed} comparisonId={comparisonId} />)
  expect(screen.getByText(/Different currencies; price not compared/)).toHaveTextContent('Duration comparison unknown · Stop comparison unknown')
  expect(screen.getByText(/Stops unknown/)).toBeInTheDocument()
})

it('offers recovery for an expired comparison without hiding candidates', async () => {
  vi.mocked(requestInsight).mockRejectedValue(Object.assign(new Error('This comparison expired. Refresh flight offers to compare again.'), { expired: true }))
  const refresh = vi.fn()
  render(<InsightPanel comparison={comparison} comparisonId={comparisonId} onRefresh={refresh} />)
  choose(); fireEvent.click(button())
  fireEvent.click(await screen.findByRole('button', { name: 'Refresh flight offers' }))
  expect(refresh).toHaveBeenCalledOnce()
  expect(screen.getByRole('heading', { name: 'Options worth comparing' })).toBeInTheDocument()
})

it('shows candidates before optional AI and keeps all offers secondary', async () => {
  vi.mocked(searchFlights).mockResolvedValue({ live_mode: false, offers: [offer, fastOffer], comparison_id: comparisonId, comparison })
  render(<FlightDrawer search={search} cell={cell} onClose={vi.fn()} />)
  const toggle = await screen.findByRole('button', { name: 'View all 2 test offers' })
  const candidates = screen.getByRole('heading', { name: 'Options worth comparing' })
  const ai = screen.getByRole('heading', { name: 'Help me choose' })
  expect(candidates.compareDocumentPosition(ai) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(document.querySelectorAll('.offer-card')).toHaveLength(0)
  fireEvent.click(screen.getByRole('link', { name: 'View itinerary · Option B · Test Airline' }))
  expect(document.querySelectorAll('.offer-card')).toHaveLength(1)
  expect(document.getElementById('offer-off_fast')).toHaveFocus()
  fireEvent.click(toggle)
  expect(document.querySelectorAll('.offer-card')).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: 'Hide all offers' }))
  expect(document.querySelectorAll('.offer-card')).toHaveLength(1)
})

it('aborts and clears interpretation when the comparison snapshot changes', async () => {
  let finish!: (result: InsightResponse) => void
  vi.mocked(requestInsight).mockReturnValue(new Promise(resolve => { finish = resolve }))
  const view = render(<InsightPanel comparison={comparison} comparisonId={comparisonId} />)
  choose(); fireEvent.click(button())
  const signal = vi.mocked(requestInsight).mock.calls[0][4]
  view.rerender(<InsightPanel comparison={comparison} comparisonId="new-snapshot" />)
  await act(async () => finish(insightResponse))
  expect(signal.aborted).toBe(true)
  expect(screen.queryByText(insightResponse.insight.summary)).not.toBeInTheDocument()
  expect(screen.getByLabelText('Travel preference')).toHaveValue('')
})

it('refreshes expired offers and resets AI preferences with the new snapshot', async () => {
  vi.mocked(searchFlights).mockResolvedValueOnce({ live_mode: false, offers: [offer, fastOffer], comparison_id: comparisonId, comparison })
    .mockResolvedValueOnce({ live_mode: false, offers: [offer, fastOffer], comparison_id: 'new-snapshot', comparison })
  vi.mocked(requestInsight).mockRejectedValue(Object.assign(new Error('This comparison expired.'), { expired: true }))
  render(<FlightDrawer search={search} cell={cell} onClose={vi.fn()} />)
  await screen.findByLabelText('Travel preference')
  choose(); fireEvent.click(button())
  fireEvent.click(await screen.findByRole('button', { name: 'Refresh flight offers' }))
  expect(await screen.findByLabelText('Travel preference')).toHaveValue('')
  expect(searchFlights).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})
