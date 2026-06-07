"""1-month elder-care action plan via OpenAI (additive; independent of the Tier-1 model).

The plan is written FOR the care team ABOUT one elderly resident — not as a personal plan for
the user. It is grounded in the resident's lab results, the REAL weekly Mensa menu (fetched +
parsed server-side here — not by OpenAI, not by the frontend) framed as meals to offer, and an
observed resident sleep signal. The calendar free-slot fixture is intentionally IGNORED here:
elder care isn't gym-scheduled (see ``_format_signals``). The OpenAI key is read from the
server environment and never leaves the server.

The Mensa fetch degrades gracefully: ANY failure (network, HTTP error, parse, empty menu)
yields no menu and ``mensa_menu_used=False`` rather than an error. HTML parsing is split into
the pure ``_parse_menu_html`` (unit-tested without the network) and the thin network wrapper
``fetch_mensa_menu``.
"""

from __future__ import annotations

import json
import os

from api.lab_report import DEFAULT_OPENAI_MODEL, LabReportError, _format_context

MENSA_URL = "https://www.mensaplan.de/muenchen/mensa-arcisstrasse/index.html"

# The four categories the plan must always contain (frontend renders one card per category).
PLAN_CATEGORIES = ("nutrition", "exercise", "sleep", "supplements")

# Mensa placeholder text shown on holidays / before a plan is published — not a real dish.
_MENU_PLACEHOLDERS = ("noch nicht angezeigt werden",)

_PLAN_INSTRUCTIONS = """You are "Healy", a clinical-but-warm assistant writing for the NURSES and CARE STAFF of an elderly care center. Build a 1-MONTH anemia-supportive care plan ABOUT ONE ELDERLY RESIDENT, grounded in the resident's lab results, the real weekly menu available at the center, and any observed resident signals.

Write EVERY bullet ADDRESSED TO THE CARE TEAM about the resident — e.g. "Offer this resident...", "Encourage the resident to...", "Support the resident with...", "Discuss with the resident's physician...". NEVER address the resident as "you" and NEVER write it as a personal self-improvement plan ("you should eat", "your workout").

Return EXACTLY these four categories, each a list of SHORT, punchy, actionable bullet points (roughly under 14 words each, NOT long prose) suitable for a visual care-staff card UI:
- "nutrition": Iron / anemia-supportive food guidance for the resident, based on the lab results AND the real weekly menu provided. Name ACTUAL dishes from the menu as meals to OFFER or choices to ENCOURAGE (favor iron-rich dishes, pair with vitamin-C sides, gently limit choices that blunt iron absorption such as tea/coffee with meals). Keep it suitable for an elderly person (easy to chew/digest where relevant). If no menu was provided, give general iron-supportive meal guidance.
- "exercise": GENTLE, age-appropriate activity the care team can support — light mobility, short assisted walks, seated or standing balance and stretching, range-of-motion. NOT intense training, NOT gym sessions, and NOT scheduled around calendar slots. Frame as "Support the resident with..." / "Encourage a short...".
- "sleep": Rest and sleep support appropriate for an elderly resident — comfortable wind-down routine, daytime light, limiting late stimulants, settling help from staff. If a resident sleep signal is provided, respond to it.
- "supplements": Based on the lab results (e.g. iron if hemoglobin/ferritin are low, vitamin C to aid absorption). Frame as SUGGESTIONS for the care team to consider and to DISCUSS WITH THE RESIDENT'S PHYSICIAN — not as a directive.

Do NOT include any disclaimer text and do NOT mention any AI model or that you are an AI.

Respond with ONLY valid JSON (no markdown, no code fences) in exactly this shape:
{"nutrition": ["..."], "exercise": ["..."], "sleep": ["..."], "supplements": ["..."]}"""


def _is_placeholder(text: str) -> bool:
    low = text.lower()
    return any(p in low for p in _MENU_PLACEHOLDERS)


def _parse_menu_html(html: str) -> dict | None:
    """Parse the mensaplan.de weekly-menu table into {"days": [{day, date, dishes:[{category,dish}]}]}.

    Returns None if the table / any dishes can't be found. Pure (no network) so it's unit-testable.
    """
    try:
        from bs4 import BeautifulSoup
    except ImportError:  # pragma: no cover - dependency guard
        return None
    soup = BeautifulSoup(html or "", "html.parser")
    table = soup.find("table", class_="aw-weekly-menu")
    if table is None:
        return None

    thead = table.find("thead")
    days = []
    if thead is not None:
        for th in thead.find_all("th"):
            h2 = th.find("h2")
            if not h2:
                continue
            date = th.find("p")
            days.append({
                "day": h2.get_text(strip=True),
                "date": date.get_text(strip=True) if date else "",
                "dishes": [],
            })
    if not days:
        return None

    tbody = table.find("tbody")
    if tbody is None:
        return None
    category = None
    for tr in tbody.find_all("tr"):
        header = tr.find("th")
        if header is not None and header.has_attr("colspan"):  # category header row
            h3 = header.find("h3")
            category = h3.get_text(strip=True) if h3 else None
            continue
        for i, td in enumerate(tr.find_all("td")):
            if i >= len(days):
                break
            p = td.find("p")
            dish = p.get_text(strip=True) if p else td.get_text(strip=True)
            if dish and not _is_placeholder(dish):
                days[i]["dishes"].append({"category": category or "", "dish": dish})

    if not any(d["dishes"] for d in days):
        return None
    return {"days": days}


def fetch_mensa_menu(url: str = MENSA_URL) -> dict | None:
    """Fetch the live weekly Mensa menu and parse it. Returns the menu dict or None on ANY failure."""
    try:
        import requests
        resp = requests.get(url, timeout=15, headers={"User-Agent": "Mozilla/5.0 (heal-anemia)"})
        resp.raise_for_status()
        return _parse_menu_html(resp.text)
    except Exception:  # noqa: BLE001 - degrade gracefully: no menu, never crash the endpoint
        return None


def _format_menu_text(menu) -> str:
    if not isinstance(menu, dict) or not menu.get("days"):
        return ""
    lines = []
    for d in menu["days"]:
        if not d.get("dishes"):
            continue
        dishes = "; ".join(
            f"{x['category']}: {x['dish']}" if x.get("category") else x["dish"]
            for x in d["dishes"]
        )
        label = f"{d.get('day', '')} {d.get('date', '')}".strip()
        lines.append(f"{label}: {dishes}")
    return "\n".join(lines)


def _format_signals(signals) -> str:
    """Elder-care framing. The ``calendar_free_slots`` fixture is intentionally IGNORED -- an
    elderly resident isn't scheduled into gym sessions, so free evenings don't inform gentle
    care activity. Only the sleep signal is used, interpreted as the RESIDENT's observed rest."""
    if not isinstance(signals, dict):
        return ""
    parts = []
    sleep = signals.get("sleep")
    if isinstance(sleep, dict):
        sp = []
        if sleep.get("avg_hours") is not None:
            sp.append(f"the resident averages {sleep['avg_hours']}h/night")
        if sleep.get("note"):
            sp.append(str(sleep["note"]))
        if sp:
            parts.append("Resident sleep: " + "; ".join(sp))
    return "\n".join(parts)


def _parse_plan_json(text: str) -> dict:
    """Parse the model's JSON into a dict with all four categories (each a list; never missing)."""
    s = (text or "").strip()
    if s.startswith("```"):
        s = s.strip("`")
        nl = s.find("\n")
        if nl != -1 and s[:nl].strip().lower().startswith("json"):
            s = s[nl + 1:]
        s = s.strip()
    try:
        data = json.loads(s)
    except (ValueError, TypeError):
        data = {}
    if not isinstance(data, dict):
        data = {}
    plan = {}
    for cat in PLAN_CATEGORIES:
        v = data.get(cat)
        if isinstance(v, list):
            plan[cat] = [str(x).strip() for x in v if str(x).strip()]
        elif isinstance(v, str) and v.strip():
            plan[cat] = [v.strip()]
        else:
            plan[cat] = []
    return plan


def generate_action_plan(lab=None, signals=None, menu=None, model: str | None = None) -> dict:
    """Generate the 4-category 1-month action plan. Returns {nutrition, exercise, sleep, supplements}.

    Raises LabReportError (503 no key, 502 OpenAI failure). The menu is fetched by the caller and
    passed in (None if unavailable). No model name or disclaimer is included in the output.
    """
    if not os.environ.get("OPENAI_API_KEY"):
        raise LabReportError("OPENAI_API_KEY is not configured on the server", status=503)
    try:
        from openai import OpenAI
    except ImportError as exc:  # pragma: no cover - dependency guard
        raise LabReportError(f"openai package not installed: {exc}", status=503)

    lab_text = _format_context(lab)          # reuse lab_report's {summary, detailed_summary, biomarkers} formatter
    menu_text = _format_menu_text(menu)
    signals_text = _format_signals(signals)

    user_input = "\n\n".join([
        "RESIDENT'S LAB RESULTS:\n" + (lab_text or "(none provided)"),
        "WEEKLY MENU AVAILABLE AT THE CENTER (real, fetched live — meals to offer):\n"
        + (menu_text or "(menu unavailable — give general iron-supportive meal guidance)"),
        "OBSERVED RESIDENT SIGNALS:\n" + (signals_text or "(none provided)"),
    ])

    client = OpenAI()  # reads OPENAI_API_KEY from the environment (never returned to the client)
    try:
        resp = client.responses.create(
            model=model or DEFAULT_OPENAI_MODEL,
            instructions=_PLAN_INSTRUCTIONS,
            input=user_input,
        )
    except Exception as exc:  # noqa: BLE001 - surface any OpenAI/network error cleanly
        raise LabReportError(f"OpenAI request failed: {exc}", status=502)
    text = getattr(resp, "output_text", None)
    if not text:
        raise LabReportError("OpenAI returned an empty response", status=502)
    return _parse_plan_json(text)
