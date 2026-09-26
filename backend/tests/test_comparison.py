from services.comparison import build_comparison


def test_category_winners(comparison_offers):
    result = build_comparison(comparison_offers)
    candidates = {candidate.offer_id: candidate for candidate in result.candidates}
    assert candidates['cheap'].categories == ['cheapest']
    assert candidates['fast'].categories == ['fastest']
    assert candidates['few'].categories == ['fewest_stops']
    assert result.can_explain and len(candidates) == 3


def test_same_offer_wins_multiple_categories_and_is_not_duplicated(make_offer):
    offers = [make_offer('a', '100', 1000, 0), make_offer('b', '200', 2000, 2)]
    result = build_comparison(offers)
    assert result.candidates[0].categories == ['cheapest', 'fastest', 'fewest_stops']
    assert [candidate.offer_id for candidate in result.candidates] == ['a', 'b']


def test_identical_itineraries_and_repeated_ids_are_deduplicated(make_offer):
    a, duplicate = make_offer('a'), make_offer('b')
    result = build_comparison([a, a, duplicate])
    assert len(result.candidates) == 1
    assert not result.can_explain


def test_precise_signed_price_duration_and_stop_differences(comparison_offers):
    result = build_comparison(comparison_offers)
    difference = next(item for item in result.differences if item.offer_id == 'fast' and item.relative_to_id == 'cheap')
    assert difference.price_difference == '65.00'
    assert difference.duration_difference_minutes == -290
    assert difference.stop_difference == -1
    assert difference.price_text == '+USD 65.00'
    assert difference.duration_text == '4h 50m faster'
    assert difference.stops_text == '1 fewer stop(s)'
    reverse = next(item for item in result.differences if item.offer_id == 'cheap' and item.relative_to_id == 'fast')
    assert reverse.price_difference == '-65.00'
    assert reverse.duration_difference_minutes == 290
    assert reverse.stop_difference == 1


def test_money_is_decimal_not_binary_float(make_offer):
    result = build_comparison([make_offer('a', '0.10'), make_offer('b', '0.30')])
    difference = next(item for item in result.differences if item.offer_id == 'b')
    assert difference.price_difference == '0.20'


def test_mixed_currencies_are_not_converted_or_compared_for_price(make_offer):
    result = build_comparison([make_offer('usd', '100', 2000, 1), make_offer('eur', '120', 1900, 0, 'EUR')])
    assert all(item.price_difference is None and item.currency is None for item in result.differences)
    assert all('cheapest' in candidate.categories for candidate in result.candidates)
    assert any('Mixed currencies' in note for note in result.notes)
    assert result.can_explain  # Known time/stop differences remain factual.


def test_unknown_duration_and_stops_are_preserved(make_offer):
    result = build_comparison([make_offer('unknown', '50', None, None), make_offer('known', '100', 2000, 1)])
    unknown = next(candidate for candidate in result.candidates if candidate.offer_id == 'unknown')
    assert unknown.total_duration_minutes is None and unknown.total_stops is None
    assert unknown.categories == ['cheapest']
    assert all(item.duration_difference_minutes is None and item.stop_difference is None for item in result.differences)
    assert any('unknown' in note for note in result.notes)


def test_no_known_cross_currency_comparisons_and_insufficient_offers(make_offer):
    assert not build_comparison([]).can_explain
    assert not build_comparison([make_offer('a')]).can_explain
    assert not build_comparison([make_offer('a', duration=None, stops=None),
                                 make_offer('b', duration=None, stops=None, currency='EUR')]).can_explain


def test_order_independent_ties_and_small_candidate_set(make_offer, comparison_offers):
    offers = comparison_offers + [make_offer(f'extra{i}', str(300 + i), 2200 + i, 4) for i in range(100)]
    first = build_comparison(offers)
    assert first == build_comparison(list(reversed(offers)))
    assert 3 <= len(first.candidates) <= 5
    assert len(first.differences) <= 20


def test_currency_winners_are_bounded_and_omissions_disclosed(make_offer):
    result = build_comparison([make_offer(currency, currency=currency) for currency in ['USD','EUR','GBP','JPY','CAD','AUD']])
    assert len(result.candidates) == 5
    assert any('limit' in note for note in result.notes)
