"""Tests for the action-plan helpers (HTML parsing, formatting, JSON shaping, validation).

None of these hit the network or OpenAI: ``_parse_menu_html`` is pure (fed a fixture), the
formatters/parser are pure, and the missing-key guard runs before any OpenAI import/call."""

from __future__ import annotations

import pytest

from api.action_plan import (
    PLAN_CATEGORIES,
    _format_menu_text,
    _format_signals,
    _parse_menu_html,
    _parse_plan_json,
    generate_action_plan,
)

# Minimal stand-in for the real mensaplan.de weekly-menu table: 2 day columns, one category
# header row, two dish rows, plus a holiday placeholder cell that must be filtered out.
_MENU_HTML = """
<table class="aw-weekly-menu aw-group-5">
  <thead><tr>
    <th><h2>Montag</h2><p>01.06.2026</p></th>
    <th><h2>Dienstag</h2><p>02.06.2026</p></th>
  </tr></thead>
  <tbody>
    <tr><th colspan="2"><h3>Pasta</h3></th></tr>
    <tr>
      <td><div class="primary meal"><div class="description"><p>Pasta Bolognese</p></div></div></td>
      <td><div class="primary meal"><div class="description"><p>Spinat-Lasagne</p></div></div></td>
    </tr>
    <tr><th colspan="2"><h3>Grill</h3></th></tr>
    <tr>
      <td><div class="primary meal"><div class="description"><p>Rindersteak mit Spinat</p></div></div></td>
      <td><div class="primary meal"><div class="description"><p>Feiertag? Dieser Speiseplan kann zur Zeit noch nicht angezeigt werden.</p></div></div></td>
    </tr>
  </tbody>
</table>
"""


def test_parse_menu_html_extracts_days_and_dishes():
    menu = _parse_menu_html(_MENU_HTML)
    assert menu is not None
    days = menu["days"]
    assert [d["day"] for d in days] == ["Montag", "Dienstag"]
    assert days[0]["date"] == "01.06.2026"
    # Monday has both categories; dishes carry their category label.
    mon = {(x["category"], x["dish"]) for x in days[0]["dishes"]}
    assert ("Pasta", "Pasta Bolognese") in mon
    assert ("Grill", "Rindersteak mit Spinat") in mon


def test_parse_menu_html_filters_placeholder():
    menu = _parse_menu_html(_MENU_HTML)
    tue_dishes = [x["dish"] for x in menu["days"][1]["dishes"]]
    assert "Spinat-Lasagne" in tue_dishes
    assert not any("noch nicht angezeigt" in d for d in tue_dishes)  # holiday placeholder dropped


def test_parse_menu_html_returns_none_on_junk():
    assert _parse_menu_html("<html><body>no menu here</body></html>") is None
    assert _parse_menu_html("") is None


def test_format_menu_text_includes_dishes():
    out = _format_menu_text(_parse_menu_html(_MENU_HTML))
    assert "Montag" in out and "Pasta: Pasta Bolognese" in out
    assert _format_menu_text(None) == ""
    assert _format_menu_text({"days": []}) == ""


def test_format_signals_ignores_calendar_keeps_resident_sleep():
    out = _format_signals({
        "calendar_free_slots": ["Mon 18:00", "Thu 18:00", "Sun 18:00"],
        "sleep": {"avg_hours": 6, "note": "restless, waking often at night"},
    })
    # Elder-care framing: the calendar/free-evening fixture is ignored (no gym scheduling).
    assert "18:00" not in out
    # The sleep signal is kept and framed about the resident.
    assert "resident" in out.lower() and "6" in out and "restless" in out
    assert _format_signals(None) == ""


def test_parse_plan_json_always_has_four_list_categories():
    raw = ('{"nutrition": ["Pick Rindersteak mit Spinat (iron)"], '
           '"exercise": ["Train Mon/Thu/Sun 18:00"], '
           '"sleep": "Aim for 7.5h", '          # string -> coerced to one-item list
           '"supplements": ["Iron + vitamin C"]}')  # "exercise" etc present
    plan = _parse_plan_json(raw)
    assert set(plan) == set(PLAN_CATEGORIES)
    assert all(isinstance(plan[c], list) for c in PLAN_CATEGORIES)
    assert plan["sleep"] == ["Aim for 7.5h"]
    assert plan["nutrition"][0].startswith("Pick Rindersteak")


def test_parse_plan_json_tolerates_code_fences_and_missing_categories():
    fenced = '```json\n{"nutrition": ["eat iron-rich dishes"]}\n```'
    plan = _parse_plan_json(fenced)
    assert plan["nutrition"] == ["eat iron-rich dishes"]
    assert plan["exercise"] == [] and plan["sleep"] == [] and plan["supplements"] == []


def test_parse_plan_json_garbage_returns_empty_categories():
    plan = _parse_plan_json("not json at all")
    assert set(plan) == set(PLAN_CATEGORIES)
    assert all(plan[c] == [] for c in PLAN_CATEGORIES)


def test_generate_action_plan_missing_key_returns_503(monkeypatch):
    from api.lab_report import LabReportError
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    with pytest.raises(LabReportError) as exc:
        generate_action_plan(lab={"summary": "Hb low"}, signals={}, menu=None)
    assert exc.value.status == 503
    assert "OPENAI_API_KEY" in exc.value.message
