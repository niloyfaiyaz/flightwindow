import type { FormErrors, SearchWindow } from '../types'
import { isDate } from './dates'

export function normalizeSearch(value: SearchWindow): SearchWindow {
  return { ...value, origin: value.origin.trim().toUpperCase(),
    destination: value.destination.trim().toUpperCase(), currency: value.currency.trim().toUpperCase() }
}

export function validateSearch(value: SearchWindow, maxDays = 14): FormErrors {
  const input = normalizeSearch(value)
  const errors: FormErrors = {}
  for (const field of ['origin', 'destination'] as const) {
    if (!input[field]) errors[field] = `Enter an ${field === 'origin' ? 'origin' : 'destination'} airport code.`
    else if (!/^[A-Z]{3}$/.test(input[field])) errors[field] = 'Use a three-letter IATA code, such as SFO.'
  }
  if (input.origin && input.origin === input.destination) errors.destination = 'Choose a different destination.'
  if (!/^[A-Z]{3}$/.test(input.currency)) errors.currency = 'Use a three-letter currency code, such as USD.'
  for (const field of ['departStart', 'departEnd', 'returnStart', 'returnEnd'] as const) {
    if (!isDate(input[field])) errors[field] = 'Enter a valid date.'
  }
  for (const [start, end] of [['departStart', 'departEnd'], ['returnStart', 'returnEnd']] as const) {
    if (!errors[start] && !errors[end]) {
      if (input[start] > input[end]) errors[end] = 'The latest date must be on or after the earliest date.'
      else if ((Date.parse(input[end]) - Date.parse(input[start])) / 86_400_000 >= maxDays) {
        errors[end] = `Choose at most ${maxDays} dates, including the first and last day.`
      }
    }
  }
  if (!errors.departStart && !errors.returnEnd && input.returnEnd < input.departStart) {
    errors.returnEnd = 'Choose a return window with at least one date on or after departure.'
  }
  return errors
}
