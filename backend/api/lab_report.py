"""Lab-report analysis via OpenAI (additive feature; independent of the Tier-1 model).

The PDF is sent DIRECTLY to OpenAI's Responses API as a base64 ``input_file`` — the model
extracts text + page images natively, so this handles both text-based and scanned/image PDFs
with no local PDF-parsing dependency. The API key is read from the server environment (loaded
from the backend .env) and never leaves the server.

The OpenAI client is imported lazily inside ``analyze_lab_pdf`` so this module (and its unit
tests for validation / error paths) import fine without the ``openai`` package or a key.
"""

from __future__ import annotations

import base64
import json
import logging
import os
import re

logger = logging.getLogger(__name__)

# Strongest available vision/document model on the account; override via OPENAI_MODEL.
DEFAULT_OPENAI_MODEL = os.environ.get("OPENAI_MODEL", "gpt-4o")

_PROMPT = """You are "Healy", a careful, clinical-but-warm assistant for the NURSES and CARE STAFF of an elderly care center. A nurse has uploaded an elderly RESIDENT's lab test report (the attached PDF) for the care team to review on the resident's behalf.

Do the following:
1. Extract every biomarker you can find, each with its value, unit, and the report's reference range. For the reference range, return BOTH the original string ("reference_range") AND explicit numeric bounds: "reference_low" and "reference_high" (numbers, or null when that side is open). A two-number range like "18.0-48.0" means reference_low=18.0 and reference_high=48.0 — the hyphen is a SEPARATOR between two positive numbers, NEVER a minus sign. One-sided ranges: "<1.5" means reference_low=null, reference_high=1.5; ">30" means reference_low=30, reference_high=null. If there is no reference range, use null for both bounds and "" for the string.
2. Evaluate the whole panel together — what is in range, what is out of range, and what it means overall.
3. Put extra emphasis on hemoglobin and anemia-related markers (hemoglobin, hematocrit, MCV, MCH, MCHC, RBC, ferritin, serum iron, transferrin/TIBC) whenever they are present.
4. Write "summary" as a SHORT, clinical-but-warm headline ABOUT THE RESIDENT, addressed to the care team — 2-4 short sentences, or a few tight one-line points — scannable, NOT a wall of text. Write in the THIRD PERSON about the resident (e.g. "This resident's hemoglobin is slightly low, consistent with mild anemia..."), NEVER "you/your". LEAD with the single most important finding (hemoglobin / anemia status first whenever those markers are present), then briefly note any other out-of-range or borderline markers, then one concrete next step for the care team. Keep it professional and concise — NO chatty consumer-wellness phrasing (no "keep up the great work", no "beautifully optimal", no exclamation-heavy cheerleading).
5. Write "detailed_summary" as a LONGER, richer clinical narrative for the full report view — a few short paragraphs — that is GENUINELY DIFFERENT from and deeper than "summary" (NOT a copy or paraphrase of it). Interpret the whole panel ABOUT THE RESIDENT, addressed to the care team: what the patterns suggest, how related markers connect (e.g. hemoglobin with MCV / ferritin / iron to reason about the type of anemia), what is reassuring, and practical care / next-step context for staff. Stay clinical-but-warm and THIRD-PERSON about the resident (never "you/your"), still emphasize hemoglobin/anemia, and cover the full panel with more depth and insight. Do NOT invent values not in the report.
6. Put the COMPLETE detail — EVERY biomarker with its value, unit, reference range (string + numeric bounds), and status — in the "biomarkers" array (the frontend renders the full report from it). The two text fields are highlights/narrative, not the full list.

DIGIT FIDELITY (critical): transcribe every number EXACTLY as printed, digit-for-digit — never round, truncate, reorder, or drop a digit. For hemoglobin / haemoglobin specifically: a healthy adult value is ~11–18 g/dL and is essentially never a single digit. If you read a hemoglobin BELOW ~7 g/dL, STOP and re-read the number digit-by-digit from the document — the most common error is a dropped leading "1" (14.2 read as 4.2). Only report a single-digit hemoglobin if you have re-verified it against the printed digits. The same digit-by-digit re-read applies to any value that falls far outside its own printed reference range.

Do NOT include any disclaimer text anywhere (no "not a medical diagnosis" or similar boilerplate beyond the single gentle next-step), and do NOT mention any AI model or that you are an AI.

Respond with ONLY valid JSON (no markdown, no code fences) in exactly this shape:
{"summary": "<short chat headline>", "detailed_summary": "<longer, distinct narrative>", "biomarkers": [{"name": "...", "value": "...", "unit": "...", "reference_low": <number or null>, "reference_high": <number or null>, "reference_range": "...", "status": "low|normal|high|unknown"}]}"""


class LabReportError(Exception):
    """Raised for any lab-report analysis failure; carries an HTTP status for the API layer."""

    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.message = message
        self.status = status


def looks_like_pdf(data: bytes) -> bool:
    return bool(data) and data[:5] == b"%PDF-"


# Reference-range parsing. Bounds in a two-number range are matched UNSIGNED (digits only) so a
# hyphen between two numbers is always a SEPARATOR, never a minus -- this is the core of the fix.
_RANGE_NUM = re.compile(r"\d+(?:\.\d+)?")
_ONE_SIDED_HIGH = re.compile(r"^\s*(?:<=?|≤)\s*([-+]?\d+(?:\.\d+)?)")   # "<1.5" / "≤ 1.5" -> high
_ONE_SIDED_LOW = re.compile(r"^\s*(?:>=?|≥)\s*([-+]?\d+(?:\.\d+)?)")    # ">30"  / "≥ 30"  -> low


def _to_float(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


def _parse_reference_range(raw):
    """Parse a lab reference-range STRING into (low, high) floats; either bound may be None.

    Real-report formats handled:
      "18.0-48.0", "18-48", "40.0-75.0"  -> (low, high)   (hyphen = SEPARATOR, not a minus)
      "<1.5", "≤1.5"                     -> (None, 1.5)    (upper bound only)
      ">30", "≥30"                       -> (30.0, None)   (lower bound only)
      "Negative" / non-numeric / ""      -> (None, None)
    en-dash / em-dash / unicode-minus separators are normalized to a hyphen first. Negative
    reference bounds are vanishingly rare in these panels, so a hyphen BETWEEN two numbers is
    ALWAYS the separator -- exactly the bug this fixes (e.g. "18.0-48.0" must NOT read as -48 / 18).
    """
    if raw is None:
        return None, None
    s = str(raw).strip()
    if not s:
        return None, None
    s = s.replace("–", "-").replace("—", "-").replace("−", "-")  # –, —, − -> -
    m = _ONE_SIDED_HIGH.match(s)
    if m:
        return None, _to_float(m.group(1))
    m = _ONE_SIDED_LOW.match(s)
    if m:
        return _to_float(m.group(1)), None
    nums = _RANGE_NUM.findall(s)  # unsigned: the first two numbers are low, high
    if len(nums) >= 2:
        low, high = _to_float(nums[0]), _to_float(nums[1])
        if low is not None and high is not None and low > high:
            low, high = high, low  # tolerate a reversed "high-low" string
        return low, high
    return None, None


def _coerce_num(v):
    """Best-effort numeric coercion for a model-provided bound (number or numeric string)."""
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    if isinstance(v, str):
        return _to_float(v.strip())
    return None


def _normalize_biomarker(b):
    """Add unambiguous numeric reference bounds to one biomarker dict, preserving its other
    fields (name/value/unit/status). The bounds come from deterministically parsing the report's
    reference_range string (authoritative); the model's own reference_low/high fill only a side
    the string parse left open. Always emits reference_low, reference_high, and reference_range."""
    if not isinstance(b, dict):
        return None
    out = dict(b)
    raw_range = out.get("reference_range")
    low, high = _parse_reference_range(raw_range)
    if low is None:
        low = _coerce_num(out.get("reference_low"))
    if high is None:
        high = _coerce_num(out.get("reference_high"))
    out["reference_low"] = low
    out["reference_high"] = high
    out["reference_range"] = "" if raw_range is None else str(raw_range)
    return out


def _reconcile_status(value, low, high, fallback="unknown"):
    """Status from the numeric value vs its reference bounds, so the flag matches the number.
    Falls back to `fallback` when the value or both bounds are non-numeric."""
    v = _to_float(value)
    if v is None or (low is None and high is None):
        s = str(fallback or "").strip().lower()
        return s if s in ("low", "normal", "high", "unknown") else "unknown"
    if low is not None and v < low:
        return "low"
    if high is not None and v > high:
        return "high"
    return "normal"


def _is_hemoglobin(name: str) -> bool:
    # Superset of the spec regex: "moglobin" also catches the GERMAN "Hämoglobin" (the spec's
    # "ha?emoglobin" did NOT -- "hä" has no "e"), plus the short codes Hb / HGB. Mirror this exact
    # pattern in the frontend guard so backend and frontend agree.
    return bool(re.search(r"moglobin|^\s*h(?:gb|b)\b", name or "", re.I))


def _repair_hemoglobin_digit_drop(b):
    """OCR leading-digit-drop safety net (e.g. 14.2 g/dL read as 4.2).
    Only hemoglobin; only when the value is BELOW its reference range AND
    restoring a dropped leading '1' (value + 10) lands INSIDE the range.
    Genuine lows (e.g. 10.5, where 10.5+10=20.5 is out of range) are untouched."""
    if not _is_hemoglobin(str(b.get("name", ""))):
        return b
    v = _to_float(b.get("value"))
    low, high = b.get("reference_low"), b.get("reference_high")
    if v is None or low is None or high is None or v >= low:
        return b
    repaired = v + 10
    if repaired < low or repaired > high:
        return b
    s = str(b.get("value")).strip()
    decimals = len(s.split(".", 1)[1]) if "." in s else 0
    out = dict(b)
    out["value"] = f"{repaired:.{decimals}f}"
    out["status"] = _reconcile_status(out["value"], low, high, "normal")
    logger.warning("Repaired suspected hemoglobin digit-drop: %s -> %s", s, out["value"])
    return out


def _normalize_biomarkers(biomarkers):
    """Normalize every biomarker; non-list -> []; non-dict entries dropped. After normalization,
    run the deterministic hemoglobin digit-drop repair (mirrors the frontend guard exactly)."""
    if not isinstance(biomarkers, list):
        return []
    out = []
    for b in biomarkers:
        nb = _normalize_biomarker(b)
        if nb is not None:
            out.append(_repair_hemoglobin_digit_drop(nb))
    return out


def _parse_model_json(text: str) -> dict:
    """Parse the model's JSON; tolerate stray code fences; fall back to plain prose."""
    s = (text or "").strip()
    if s.startswith("```"):
        s = s.strip("`")
        first_nl = s.find("\n")
        if first_nl != -1 and s[:first_nl].strip().lower().startswith("json"):
            s = s[first_nl + 1:]
        s = s.strip()
    try:
        data = json.loads(s)
        if isinstance(data, dict) and "summary" in data:
            summary = str(data["summary"])
            detailed = data.get("detailed_summary")
            return {
                "summary": summary,
                # fall back to the short summary only if the model omitted the long one
                "detailed_summary": str(detailed) if detailed else summary,
                # each biomarker gets unambiguous numeric bounds (reference_low/high) so the
                # client never has to parse the hyphen in reference_range
                "biomarkers": _normalize_biomarkers(data.get("biomarkers")),
            }
    except (ValueError, TypeError):
        pass
    blob = text.strip()  # model returned prose, not JSON
    return {"summary": blob, "detailed_summary": blob, "biomarkers": []}


_RASTER_DPI = int(os.environ.get("HEAL_PDF_DPI", "200"))  # ~200-300 reads digits reliably


def _pdf_to_image_inputs(pdf_bytes: bytes, dpi: int = _RASTER_DPI):
    """Rasterize each PDF page to a PNG and return Responses-API ``input_image`` parts. Vision
    models read rasterized digits far more reliably than embedded-PDF text, which removes most
    digit-drops at the source. Returns None if PyMuPDF is unavailable or rendering fails -- the
    caller then falls back to sending the raw base64 PDF as an ``input_file``."""
    try:
        import fitz  # PyMuPDF (optional; install via the `api` extra)
    except Exception:  # noqa: BLE001 - optional dependency missing -> fall back to the PDF path
        return None
    try:
        parts = []
        with fitz.open(stream=pdf_bytes, filetype="pdf") as doc:
            for page in doc:
                png = page.get_pixmap(dpi=dpi).tobytes("png")
                b64 = base64.b64encode(png).decode("ascii")
                parts.append({"type": "input_image", "image_url": f"data:image/png;base64,{b64}"})
        return parts or None
    except Exception as exc:  # noqa: BLE001 - any render failure -> fall back to the PDF path
        logger.warning("PDF rasterization failed (%s); falling back to raw PDF input", exc)
        return None


def analyze_lab_pdf(pdf_bytes: bytes, model: str | None = None) -> dict:
    """Send the PDF to OpenAI and return {summary, detailed_summary, biomarkers}. Raises
    LabReportError. The model name is never included in the result.

    The PDF is rasterized to page images (PyMuPDF) and those are sent to the vision model -- far
    more digit-accurate than raw embedded-PDF text. If rasterization is unavailable/fails, it
    falls back to sending the raw base64 PDF as an ``input_file``."""
    if not looks_like_pdf(pdf_bytes):
        raise LabReportError("uploaded file does not look like a PDF", status=400)
    if not os.environ.get("OPENAI_API_KEY"):
        raise LabReportError("OPENAI_API_KEY is not configured on the server", status=503)
    try:
        from openai import OpenAI
    except ImportError as exc:  # pragma: no cover - dependency guard
        raise LabReportError(f"openai package not installed: {exc}", status=503)

    model = model or DEFAULT_OPENAI_MODEL
    client = OpenAI()  # reads OPENAI_API_KEY from the environment (never passed to the client app)

    images = _pdf_to_image_inputs(pdf_bytes)
    if images:
        content = [{"type": "input_text", "text": _PROMPT}, *images]
    else:  # fallback: send the raw PDF directly (model extracts text + page images natively)
        data_url = "data:application/pdf;base64," + base64.b64encode(pdf_bytes).decode("ascii")
        content = [
            {"type": "input_text", "text": _PROMPT},
            {"type": "input_file", "filename": "lab_report.pdf", "file_data": data_url},
        ]
    try:
        resp = client.responses.create(model=model, input=[{"role": "user", "content": content}])
    except Exception as exc:  # noqa: BLE001 - surface any OpenAI/network error cleanly
        raise LabReportError(f"OpenAI request failed: {exc}", status=502)

    text = getattr(resp, "output_text", None)
    if not text:
        raise LabReportError("OpenAI returned an empty response", status=502)
    return _parse_model_json(text)  # {summary, detailed_summary, biomarkers} -- no model name


_ASK_INSTRUCTIONS = (
    'You are "Healy", heal\'s warm, friendly health coach. Answer the user\'s health question in '
    "clear, concise, patient-friendly language. If lab-result context is provided, ground your "
    "answer in their actual values and reference them where relevant; otherwise give general "
    "health guidance. Be genuinely helpful and reassuring. Do NOT include any disclaimer (no "
    '"not a medical diagnosis" boilerplate), and do NOT mention any AI model or that you are an AI.'
)


def _format_context(context) -> str:
    """Render the optional lab-analysis context into grounding text for the question."""
    if not isinstance(context, dict):
        return ""
    parts = []
    if context.get("summary"):
        parts.append("Summary: " + str(context["summary"]))
    if context.get("detailed_summary"):
        parts.append("Detailed: " + str(context["detailed_summary"]))
    biomarkers = context.get("biomarkers")
    if isinstance(biomarkers, list) and biomarkers:
        lines = [
            f"- {b.get('name')}: {b.get('value')} {b.get('unit', '')} "
            f"(ref {b.get('reference_range', '?')}) [{b.get('status', '?')}]"
            for b in biomarkers[:80] if isinstance(b, dict)
        ]
        if lines:
            parts.append("Biomarkers:\n" + "\n".join(lines))
    return "\n\n".join(parts)


def answer_health_question(question, context=None, model: str | None = None) -> dict:
    """Answer a follow-up health question as Healy, grounded in optional lab context.

    Returns {"answer": str}. Raises LabReportError (400 empty question, 503 no key, 502 OpenAI).
    No model name or disclaimer is included in the answer.
    """
    q = str(question or "").strip()
    if not q:
        raise LabReportError("question is required", status=400)
    if not os.environ.get("OPENAI_API_KEY"):
        raise LabReportError("OPENAI_API_KEY is not configured on the server", status=503)
    try:
        from openai import OpenAI
    except ImportError as exc:  # pragma: no cover - dependency guard
        raise LabReportError(f"openai package not installed: {exc}", status=503)

    ctx = _format_context(context)
    user_input = (f"The patient's lab analysis context:\n{ctx}\n\n" if ctx else "") + f"Question: {q}"
    client = OpenAI()  # reads OPENAI_API_KEY from the environment (never returned to the client)
    try:
        resp = client.responses.create(
            model=model or DEFAULT_OPENAI_MODEL,
            instructions=_ASK_INSTRUCTIONS,
            input=user_input,
        )
    except Exception as exc:  # noqa: BLE001 - surface any OpenAI/network error cleanly
        raise LabReportError(f"OpenAI request failed: {exc}", status=502)
    answer = getattr(resp, "output_text", None)
    if not answer:
        raise LabReportError("OpenAI returned an empty response", status=502)
    return {"answer": answer.strip()}
