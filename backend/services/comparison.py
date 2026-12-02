"""Factual comparisons only: no AI, currency conversion, or composite score."""
from collections import defaultdict
from decimal import Decimal
from itertools import zip_longest

from comparison_schemas import Candidate, Comparison, Difference
from flight_schemas import FlightOffer, TripOffer, offer_journeys

Offer = FlightOffer | TripOffer

MAX_CANDIDATES = 5


def total_duration(offer: Offer) -> float | None:
    values = [journey.duration_minutes for journey in offer_journeys(offer)]
    return None if None in values else sum(values)


def total_stops(offer: Offer) -> int | None:
    values = [journey.stops for journey in offer_journeys(offer)]
    return None if None in values else sum(values)


def hours(minutes: float) -> str:
    rounded = int(Decimal(str(abs(minutes))).quantize(Decimal('1'), rounding='ROUND_HALF_UP'))
    return f'{rounded // 60}h {rounded % 60}m'


def build_comparison(offers: list[Offer], *, include_all: bool = False) -> Comparison:
    """include_all: the traveler hand-picked these offers (shortlist), so every
    distinct one becomes a candidate instead of only category winners."""
    # Stable input-independent ties; identical normalized itineraries and prices
    # are duplicates even if Duffel gave them different offer IDs/expiration times.
    unique = []
    seen_ids, seen_fingerprints = set(), set()
    for offer in sorted(offers, key=lambda item: item.id):
        fingerprint = (offer.currency, Decimal(offer.total_amount), offer.airline,
                       tuple(journey.model_dump_json() for journey in offer_journeys(offer)), offer.live_mode)
        if offer.id in seen_ids or fingerprint in seen_fingerprints:
            continue
        seen_ids.add(offer.id)
        seen_fingerprints.add(fingerprint)
        unique.append(offer)
    groups = defaultdict(list)
    for offer in unique:
        groups[offer.currency].append(offer)
    currencies = sorted(groups)
    ranks, labels = {}, defaultdict(list)
    for currency in currencies:
        group = groups[currency]
        price = lambda offer: (Decimal(offer.total_amount), total_duration(offer) if total_duration(offer) is not None else float('inf'),
                               total_stops(offer) if total_stops(offer) is not None else float('inf'), offer.id)
        by_price = sorted(group, key=price)
        known_duration = sorted((offer for offer in group if total_duration(offer) is not None),
                                key=lambda offer: (total_duration(offer), *price(offer)))
        known_stops = sorted((offer for offer in group if total_stops(offer) is not None),
                             key=lambda offer: (total_stops(offer), *price(offer)))
        ranks[currency] = [by_price, known_duration, known_stops]
        for category, ranked in zip(['cheapest', 'fastest', 'fewest_stops'], ranks[currency]):
            if ranked:
                labels[ranked[0].id].append(category)
    selected = []
    def add(offer):
        if len(selected) < MAX_CANDIDATES and all(item.id != offer.id for item in selected):
            selected.append(offer)
    # Cover category winners, interleaving currencies rather than comparing their prices.
    for category in range(3):
        for currency in currencies:
            ranked = ranks[currency][category]
            if ranked:
                add(ranked[0])
    # When winners coincide, include inexpensive distinct alternatives to discuss.
    target = min(MAX_CANDIDATES if include_all else 3, len(unique))
    for row in zip_longest(*(ranks[currency][0] for currency in currencies)):
        for offer in row:
            if offer is not None and len(selected) < target:
                add(offer)
    candidates = [Candidate(offer_id=offer.id, label=f'Option {chr(65 + index)}', airline=offer.airline,
        currency=offer.currency, total_amount=offer.total_amount, total_duration_minutes=total_duration(offer),
        total_stops=total_stops(offer), categories=labels[offer.id],
        travel_dates=[journey.departing_at[:10] for journey in offer_journeys(offer)]) for index, offer in enumerate(selected)]
    differences = []
    for a in candidates:
        for b in candidates:
            if a.offer_id == b.offer_id:
                continue
            same_currency = a.currency == b.currency
            price_delta = Decimal(a.total_amount) - Decimal(b.total_amount) if same_currency else None
            duration_delta = None if a.total_duration_minutes is None or b.total_duration_minutes is None else a.total_duration_minutes - b.total_duration_minutes
            stops_delta = None if a.total_stops is None or b.total_stops is None else a.total_stops - b.total_stops
            price_text = 'Different currencies; price not compared'
            if price_delta is not None:
                price_text = f'{a.currency} same price' if price_delta == 0 else f'{"+" if price_delta > 0 else "−"}{a.currency} {abs(price_delta):f}'
            duration_text = 'Duration comparison unknown' if duration_delta is None else ('Same travel time' if duration_delta == 0 else f'{hours(duration_delta)} {"longer" if duration_delta > 0 else "faster"}')
            stops_text = 'Stop comparison unknown' if stops_delta is None else ('Same stops' if stops_delta == 0 else f'{abs(stops_delta)} {"more" if stops_delta > 0 else "fewer"} stop(s)')
            differences.append(Difference(id=f'D{len(differences) + 1}', offer_id=a.offer_id, relative_to_id=b.offer_id,
                currency=a.currency if same_currency else None, price_difference=str(price_delta) if price_delta is not None else None,
                duration_difference_minutes=duration_delta, stop_difference=stops_delta,
                price_text=price_text, duration_text=duration_text, stops_text=stops_text))
    notes = ['Labels compare returned offers within each currency; no universal best score.',
             'Differences are option minus comparison option; duration displays are rounded to the nearest minute.']
    if len(currencies) > 1:
        notes.append('Mixed currencies: prices are not converted or compared across currencies.')
    if any(total_duration(offer) is None or total_stops(offer) is None for offer in unique):
        notes.append('Some duration or stop information is unknown; missing values are not estimated.')
    if len({offer.id for offer in selected}) < len(labels):
        notes.append('The five-candidate limit omits some currency/category winners; all offers remain inspectable.')
    can_explain = len(candidates) >= 2 and any(d.price_difference is not None or d.duration_difference_minutes is not None or d.stop_difference is not None for d in differences)
    if not can_explain:
        notes.append('Not enough distinct comparable offers for an AI trade-off explanation.')
    return Comparison(candidates=candidates, differences=differences, notes=notes,
                      can_explain=can_explain, total_offer_count=len(offers))
