import type { MultiCityLeg } from '../types'
import { isDate } from './dates'

export type LegErrors = Partial<Record<keyof MultiCityLeg, string>>[]

export function validateLegs(legs: MultiCityLeg[], maxLegs: number): { errors: LegErrors; message: string } {
  const errors: LegErrors = legs.map(() => ({}))
  legs.forEach((leg, index) => {
    for (const field of ['origin', 'destination'] as const) {
      if (!/^[A-Z]{3}$/.test(leg[field])) errors[index][field] = 'Use a three-letter IATA code.'
    }
    if (!errors[index].destination && leg.origin === leg.destination) errors[index].destination = 'Choose a different destination.'
    if (!isDate(leg.departure_date)) errors[index].departure_date = 'Enter a valid date.'
    else if (index > 0 && isDate(legs[index - 1].departure_date) && leg.departure_date < legs[index - 1].departure_date) {
      errors[index].departure_date = 'Must be on or after the previous leg.'
    }
  })
  const message = legs.length < 2 ? 'Add at least two legs.' : legs.length > maxLegs ? `Use at most ${maxLegs} legs.` : ''
  return { errors, message }
}

export function routeKeyForLegs(legs: MultiCityLeg[]): string {
  return legs.map(leg => `${leg.origin}-${leg.destination}`).join('|')
}
