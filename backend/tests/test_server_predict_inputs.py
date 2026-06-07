"""/predict request-layer coercion: ethnicity is now ARBITRARY free text (no enum) and age is a
free-text number. Both must be accepted without ever 400-ing on an unrecognized value. These
test the pure coercion helpers only -- no network, no model load."""

from __future__ import annotations

from api.server import _coerce_age, _norm_ethnicity


def test_coerce_age_accepts_free_text_numbers():
    assert _coerce_age("25") == 25
    assert _coerce_age("25.0") == 25
    assert _coerce_age("30.6") == 31      # rounds to whole years
    assert _coerce_age(" 42 ") == 42      # whitespace tolerated
    assert _coerce_age(40) == 40
    assert _coerce_age(40.0) == 40


def test_coerce_age_blank_or_nonnumeric_is_none():
    assert _coerce_age(None) is None
    assert _coerce_age("") is None
    assert _coerce_age("   ") is None
    assert _coerce_age("twenty") is None  # genuinely unparseable -> None (caller 400s as 'required')


def test_norm_ethnicity_accepts_arbitrary_free_text():
    # arbitrary country / background strings pass through verbatim -- NOT validated against a set
    for s in ("Hong Kong", "Vietnam", "Nigeria", "southern_chinese", "Hà Nội"):
        assert _norm_ethnicity(s) == s
    assert _norm_ethnicity("  Nigeria  ") == "Nigeria"   # trimmed


def test_norm_ethnicity_blank_is_none():
    assert _norm_ethnicity(None) is None
    assert _norm_ethnicity("") is None
    assert _norm_ethnicity("   ") is None
