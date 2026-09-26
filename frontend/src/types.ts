export interface Fare {
  depart_date: string
  return_date: string
  price: number
  stops: number
  duration_minutes: number | null
  observed_at: string
  provider: string | null
}

export interface FareResponse {
  origin: string
  destination: string
  currency: string
  fares: Fare[]
}

export interface SearchWindow {
  origin: string
  destination: string
  departStart: string
  departEnd: string
  returnStart: string
  returnEnd: string
  currency: string
}

export type FormErrors = Partial<Record<keyof SearchWindow, string>>

export interface MatrixCell {
  key: string
  departDate: string
  returnDate: string
  available: boolean
  observations: Fare[]
  fare: Fare | null
  lowest: boolean
}

export interface FareMatrixData {
  departures: string[]
  returns: string[]
  rows: MatrixCell[][]
  populatedCount: number
  validCount: number
  lowestPrice: number | null
}

export interface Airport { iata_code: string; name: string; time_zone: string | null }
export interface Baggage { type: string; quantity: number }
export interface PassengerAllowance { cabin_class: string | null; baggages: Baggage[] | null }
export interface FlightSegment {
  origin: Airport; destination: Airport
  departing_at: string; arriving_at: string; duration_minutes: number | null
  marketing_airline: string; operating_airline: string; flight_number: string | null
  passengers: PassengerAllowance[]
  stops: { airport: Airport; duration_minutes: number | null }[]
}
export interface Journey {
  origin: Airport; destination: Airport
  departing_at: string; arriving_at: string; duration_minutes: number | null
  stops: number | null; segments: FlightSegment[]
  layovers: { arrival_airport: Airport; departure_airport: Airport; duration_minutes: number | null }[]
}
export interface FlightOffer {
  id: string; total_amount: string; currency: string; airline: string
  outbound: Journey; inbound: Journey; expires_at: string | null; live_mode: boolean
}
export interface FlightResponse { live_mode: boolean; offers: FlightOffer[]; comparison_id?: string; comparison?: Comparison }
export interface FlightSearch {
  origin: string; destination: string; departure_date: string; return_date: string
  cabin_class: 'economy'; adults: 1
}

export type TravelPreference = 'lowest_price' | 'shortest_time' | 'fewest_stops' | 'balanced'
export interface Candidate {
  offer_id: string; label: string; airline: string; currency: string; total_amount: string
  total_duration_minutes: number | null; total_stops: number | null; categories: string[]
}
export interface Difference {
  id: string; offer_id: string; relative_to_id: string; currency: string | null
  price_difference: string | null; duration_difference_minutes: number | null; stop_difference: number | null
  price_text: string; duration_text: string; stops_text: string
}
export interface Comparison {
  candidates: Candidate[]; differences: Difference[]; notes: string[]; can_explain: boolean; total_offer_count: number
}
export interface Insight {
  summary: string; points: { candidate_id: string; explanation: string; difference_ids: string[] }[]
  limitations: string; test_inventory: boolean
}
export interface InsightResponse { comparison_id: string; preference: TravelPreference; insight: Insight }
