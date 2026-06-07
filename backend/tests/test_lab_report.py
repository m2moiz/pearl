"""Tests for the lab-report analysis helper (validation + error paths only).

These do NOT hit the network / OpenAI: PDF validation and the missing-key guard both run
before the OpenAI client is ever imported or called."""

from __future__ import annotations

import pytest

from api.lab_report import (
    LabReportError,
    _format_context,
    _is_hemoglobin,
    _normalize_biomarker,
    _normalize_biomarkers,
    _parse_model_json,
    _parse_reference_range,
    analyze_lab_pdf,
    answer_health_question,
    looks_like_pdf,
)

_MINIMAL_PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"


def test_looks_like_pdf():
    assert looks_like_pdf(_MINIMAL_PDF)
    assert not looks_like_pdf(b"this is not a pdf")
    assert not looks_like_pdf(b"")


def test_non_pdf_rejected_before_any_openai_call():
    with pytest.raises(LabReportError) as exc:
        analyze_lab_pdf(b"hello world")
    assert exc.value.status == 400


def test_parse_returns_two_distinct_summaries_and_full_biomarkers():
    raw = ('{"summary":"Hb is low — likely anemia; otherwise mostly normal.",'
           '"detailed_summary":"Your hemoglobin sits below range and pairs with a low MCV and '
           'ferritin, a pattern that points toward iron-deficiency anemia; the rest of the panel '
           'looks reassuring. Consider iron-rich foods and confirm with your doctor.",'
           '"biomarkers":[{"name":"Hemoglobin","value":"11.2","unit":"g/dL","reference_range":"13-17","status":"low"},'
           '{"name":"MCV","value":"74","unit":"fL","reference_range":"80-100","status":"low"}]}')
    out = _parse_model_json(raw)
    assert set(out) == {"summary", "detailed_summary", "biomarkers"}
    assert out["summary"] != out["detailed_summary"]            # genuinely distinct
    assert len(out["detailed_summary"]) > len(out["summary"])    # detailed is richer/longer
    assert [b["name"] for b in out["biomarkers"]] == ["Hemoglobin", "MCV"]
    assert out["biomarkers"][0]["reference_range"] == "13-17"    # full fields preserved


# --- reference-range parsing: the hyphen-as-minus bug ---

def test_parse_reference_range_two_number_hyphen_is_separator_not_minus():
    # the reported bug: "18.0-48.0" must be (18.0, 48.0), never -48 / 18
    assert _parse_reference_range("18.0-48.0") == (18.0, 48.0)
    assert _parse_reference_range("40.0-75.0") == (40.0, 75.0)
    assert _parse_reference_range("18-48") == (18.0, 48.0)
    assert _parse_reference_range("13-17") == (13.0, 17.0)


def test_parse_reference_range_one_sided():
    assert _parse_reference_range("<1.5") == (None, 1.5)
    assert _parse_reference_range("≤ 1.5") == (None, 1.5)
    assert _parse_reference_range(">30") == (30.0, None)
    assert _parse_reference_range("≥ 30") == (30.0, None)


def test_parse_reference_range_dash_variants_units_and_reversed():
    assert _parse_reference_range("18.0–48.0") == (18.0, 48.0)        # en-dash separator
    assert _parse_reference_range("4.0-10.0 x10^9/L") == (4.0, 10.0)  # trailing unit ignored
    assert _parse_reference_range("48.0-18.0") == (18.0, 48.0)        # reversed order tolerated


def test_parse_reference_range_non_numeric():
    assert _parse_reference_range("Negative") == (None, None)
    assert _parse_reference_range("") == (None, None)
    assert _parse_reference_range(None) == (None, None)


def test_normalize_biomarker_adds_numeric_bounds_and_keeps_string():
    nb = _normalize_biomarker({"name": "Eosinophils", "value": 51.5, "unit": "%",
                               "reference_range": "18.0-48.0", "status": "high"})
    assert nb["reference_low"] == 18.0 and nb["reference_high"] == 48.0
    assert nb["reference_range"] == "18.0-48.0"   # original string retained
    assert nb["name"] == "Eosinophils" and nb["value"] == 51.5 and nb["status"] == "high"


def test_parse_model_json_emits_numeric_bounds_for_each_biomarker():
    raw = ('{"summary":"s","detailed_summary":"d",'
           '"biomarkers":[{"name":"X","value":"51.5","unit":"%","reference_range":"18.0-48.0","status":"high"},'
           '{"name":"Ferritin","value":"200","unit":"ng/mL","reference_range":">30","status":"normal"}]}')
    out = _parse_model_json(raw)
    b0, b1 = out["biomarkers"]
    assert b0["reference_low"] == 18.0 and b0["reference_high"] == 48.0
    assert b1["reference_low"] == 30.0 and b1["reference_high"] is None


# --- hemoglobin OCR digit-drop repair (deterministic safety net, mirrors the frontend) ---

@pytest.mark.parametrize("value,rng,exp_value", [
    ("4.2", "12-16", "14.2"),   # dropped leading "1": 4.2 -> 14.2, lands in range
    ("3", "13-17", "13"),       # integer: 3 -> 13 (no decimals introduced)
])
def test_repair_restores_dropped_leading_digit_to_normal(value, rng, exp_value):
    [b] = _normalize_biomarkers([{"name": "Hemoglobin", "value": value, "unit": "g/dL",
                                  "reference_range": rng, "status": "low"}])
    assert b["value"] == exp_value
    assert b["status"] == "normal"   # reconciled: repaired value is now in range


@pytest.mark.parametrize("value,rng", [("10.5", "12-16"), ("8", "12-16")])
def test_repair_leaves_genuine_low_hemoglobin_untouched(value, rng):
    # +10 would overshoot the range (20.5, 18) -> genuine low, must NOT be "repaired"
    [b] = _normalize_biomarkers([{"name": "Hemoglobin", "value": value, "unit": "g/dL",
                                  "reference_range": rng, "status": "low"}])
    assert b["value"] == value and b["status"] == "low"


def test_repair_ignores_non_hemoglobin_low():
    [b] = _normalize_biomarkers([{"name": "Ferritin", "value": "4", "unit": "ng/mL",
                                  "reference_range": "30-400", "status": "low"}])
    assert b["value"] == "4" and b["status"] == "low"   # not hemoglobin -> never touched


def test_is_hemoglobin_matches_common_aliases_including_german():
    assert _is_hemoglobin("Hemoglobin") and _is_hemoglobin("Haemoglobin")
    assert _is_hemoglobin("Hämoglobin")          # German spelling (the real reported case)
    assert _is_hemoglobin("HGB") and _is_hemoglobin("Hb")
    assert not _is_hemoglobin("Ferritin") and not _is_hemoglobin("MCV")
    assert not _is_hemoglobin("Myoglobin")       # must NOT over-match a different analyte


def test_repair_fires_on_german_hemoglobin_name():
    # the exact reported scenario: German name + dropped leading digit + corroborating range
    [b] = _normalize_biomarkers([{"name": "Hämoglobin", "value": "4.2", "unit": "g/dl",
                                  "reference_range": "13.5-17.5", "status": "low"}])
    assert b["value"] == "14.2" and b["status"] == "normal"


def test_parse_detailed_falls_back_to_summary_when_omitted():
    out = _parse_model_json('{"summary":"short only","biomarkers":[]}')
    assert out["summary"] == "short only" and out["detailed_summary"] == "short only"


def test_missing_key_returns_503(monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    with pytest.raises(LabReportError) as exc:
        analyze_lab_pdf(_MINIMAL_PDF)
    assert exc.value.status == 503
    assert "OPENAI_API_KEY" in exc.value.message


# --- /ask-health-question helper (validation + grounding; no network) ---

def test_format_context_empty_inputs():
    assert _format_context(None) == ""
    assert _format_context({}) == ""
    assert _format_context("not a dict") == ""


def test_format_context_includes_summary_and_biomarkers():
    ctx = {
        "summary": "Hb is a little low.",
        "detailed_summary": "Iron-deficiency pattern across the panel.",
        "biomarkers": [
            {"name": "Hemoglobin", "value": "11.2", "unit": "g/dL",
             "reference_range": "13-17", "status": "low"},
        ],
    }
    out = _format_context(ctx)
    assert "Hb is a little low." in out          # short summary grounded in
    assert "Iron-deficiency pattern" in out      # detailed narrative grounded in
    assert "Hemoglobin" in out and "11.2" in out and "g/dL" in out  # biomarker values grounded in


def test_ask_empty_question_returns_400():
    for bad in ("", "   ", None):
        with pytest.raises(LabReportError) as exc:
            answer_health_question(bad, {"summary": "anything"})
        assert exc.value.status == 400


def test_ask_missing_key_returns_503(monkeypatch):
    # Non-empty question, but no key -> 503 before any OpenAI import/call.
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    with pytest.raises(LabReportError) as exc:
        answer_health_question("What does low hemoglobin mean?")
    assert exc.value.status == 503
    assert "OPENAI_API_KEY" in exc.value.message
