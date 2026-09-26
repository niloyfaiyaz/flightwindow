// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PlaceInput } from './PlaceInput'
import { suggestPlaces, type Place } from '../lib/placesApi'
vi.mock('../lib/placesApi', () => ({ suggestPlaces: vi.fn() }))
const places: Place[] = [{ name: 'Test Airport', iata_code: 'SFO', city_name: 'Test City', type: 'airport' }]
beforeEach(() => { vi.resetAllMocks(); vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers() })
const setup = () => {
  const change = vi.fn()
  render(<PlaceInput name="origin" label="Origin" onChange={change} />)
  return { input: screen.getByRole('combobox'), change }
}
const type = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } })
const tick = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(275) }) }
it('debounces typing, skips short queries, and selects with keyboard', async () => {
  vi.mocked(suggestPlaces).mockResolvedValue(places)
  const { input, change } = setup()
  type(input, 's'); await tick(); expect(suggestPlaces).not.toHaveBeenCalled()
  type(input, 'sa'); await act(async () => { await vi.advanceTimersByTimeAsync(200) })
  type(input, 'san'); await tick()
  expect(suggestPlaces).toHaveBeenCalledTimes(1)
  expect(suggestPlaces).toHaveBeenCalledWith('san', expect.any(AbortSignal))
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  expect(input).toHaveAttribute('aria-activedescendant', 'origin-option-0')
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(change).toHaveBeenLastCalledWith('SFO')
  expect(input).toHaveValue('Test Airport (SFO)')
  expect(input).toHaveAttribute('aria-expanded', 'false')
})
it('supports mouse selection and Escape', async () => {
  vi.mocked(suggestPlaces).mockResolvedValue(places)
  const { input, change } = setup()
  type(input, 'san'); await tick()
  fireEvent.click(screen.getByRole('option'))
  expect(change).toHaveBeenLastCalledWith('SFO')
  type(input, 'san francisco'); await tick()
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
})
it('announces loading and failure while preserving direct IATA entry', async () => {
  let reject!: (error: Error) => void
  vi.mocked(suggestPlaces).mockReturnValue(new Promise((_, fail) => { reject = fail }))
  const { input, change } = setup()
  type(input, 'sfo'); await tick()
  expect(screen.getByRole('status')).toHaveTextContent('Looking for')
  await act(async () => reject(new Error('Suggestions unavailable. Enter a three-letter code.')))
  expect(screen.getByRole('status')).toHaveTextContent('Suggestions unavailable')
  expect(change).toHaveBeenLastCalledWith('SFO')
  expect(input).toHaveValue('SFO')
})
it('shows no results and ignores a late response for older input', async () => {
  let resolve!: (result: Place[]) => void
  vi.mocked(suggestPlaces).mockReturnValueOnce(new Promise(done => { resolve = done })).mockResolvedValueOnce([])
  const { input } = setup()
  type(input, 'san'); await tick()
  const signal = vi.mocked(suggestPlaces).mock.calls[0][1]
  type(input, 'sin'); await tick()
  await act(async () => resolve(places))
  expect(signal.aborted).toBe(true)
  expect(screen.queryByRole('option')).not.toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('No suggestions found')
})
