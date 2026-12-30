"""Tolérance de l'import Excel et Google Sheets.

Deux cas, et la frontière compte :
- l'écriture change mais pas le sens (« 60s », « Tik Tok », « 15/01/2027 à 9h30 ») :
  la valeur est corrigée d'office et la correction est montrée ;
- le sens est à décider (« conseil », durée vide, date illisible) : la question est
  posée à l'utilisateur, avec une suggestion quand elle est raisonnable.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date, datetime, time
from typing import Any, Callable, Dict, List, Optional

CONTENT_TYPES = (
    "logiciel", "formation", "branding_entreprise", "branding_projet", "branding_equipe", "educatif",
)
PUBLICATION_TYPES = ("video", "message_linkedin")
PLATFORMS = ("TikTok", "Facebook", "LinkedIn", "YouTube")

# Réponse à « à quelle heure envoyer ? » pour une date écrite sans heure.
SEND_TIME = "heure_envoi"
DEFAULT_SEND_TIME = "09:00"
DEFAULT_DURATION = 60

Corrections = Dict[int, Dict[str, str]]


def key(value: Any) -> str:
    """« Étude de cas » → « etude_de_cas »."""
    text = unicodedata.normalize("NFKD", str(value))
    text = "".join(c for c in text if not unicodedata.combining(c)).lower()
    return re.sub(r"[^a-z0-9]+", "_", text).strip("_")


def header_key(value: Any) -> str:
    """Nom de colonne sans accents ni précision entre parenthèses : « Durée souhaitée (s) »."""
    return key(re.sub(r"\(.*?\)", "", str(value)))


def _singular(value: str) -> str:
    return "_".join(word[:-1] if len(word) > 3 and word.endswith("s") else word for word in value.split("_"))


def _text(value: Any) -> str:
    return "" if value is None else str(value).strip()


# ── Listes de valeurs ─────────────────────────────────────────────────────────

_CONTENT_TYPE_SPELLINGS = {
    **{key(value): value for value in CONTENT_TYPES}, "educative": "educatif", "educational": "educatif",
}
_PUBLICATION_SPELLINGS = {
    "video": "video", "reel": "video", "short": "video", "video_courte": "video",
    "message_linkedin": "message_linkedin", "message_linked_in": "message_linkedin",
    "post_linkedin": "message_linkedin", "linkedin_message": "message_linkedin",
    "linkedin_post": "message_linkedin", "messagelinkedin": "message_linkedin",
}
_PLATFORM_SPELLINGS = {
    "tiktok": "TikTok", "tik_tok": "TikTok",
    "facebook": "Facebook", "fb": "Facebook", "facebook_reel": "Facebook", "page_facebook": "Facebook",
    "linkedin": "LinkedIn", "linked_in": "LinkedIn",
    "youtube": "YouTube", "you_tube": "YouTube", "youtube_short": "YouTube",
}
# Mot trouvé dans la valeur → type le plus proche. Ce n'est qu'une suggestion.
_CONTENT_TYPE_HINTS = (
    ("etude_de_cas", "branding_projet"), ("temoignage", "branding_projet"), ("realisation", "branding_projet"),
    ("projet", "branding_projet"),
    ("conseil", "educatif"), ("explication", "educatif"), ("astuce", "educatif"), ("tutoriel", "educatif"),
    ("sensibilisation", "educatif"), ("educat", "educatif"), ("information", "educatif"),
    ("equipe", "branding_equipe"), ("dirigeant", "branding_equipe"),
    ("expertise", "branding_entreprise"), ("entreprise", "branding_entreprise"), ("marque", "branding_entreprise"),
    ("invitation", "formation"), ("offre", "formation"), ("atelier", "formation"), ("cours", "formation"),
    ("application", "logiciel"), ("outil", "logiciel"), ("produit", "logiciel"),
)


def _spelling(value: Any, spellings: Dict[str, str]) -> Optional[str]:
    normalized = key(value)
    return spellings.get(normalized) or spellings.get(_singular(normalized))


def content_type_hint(value: Any) -> Optional[str]:
    normalized = key(value)
    return next((target for word, target in _CONTENT_TYPE_HINTS if word in normalized), None)


# ── Durées ────────────────────────────────────────────────────────────────────

_SECONDS = r"(?:s|sec|secs|seconde|secondes|seconds)"
_MINUTES = r"(?:m|mn|min|mins|minute|minutes)"


def parse_duration(value: Any) -> Optional[int]:
    """Durée en secondes, ou ``None`` si elle n'est pas claire."""
    if isinstance(value, (bool, datetime, date, time)):
        return None
    text = _text(value).lower().replace(",", ".").rstrip(".")
    seconds: Optional[float] = None
    if match := re.fullmatch(rf"(\d+(?:\.\d+)?)\s*{_SECONDS}?", text):
        seconds = float(match[1])
    elif match := re.fullmatch(rf"(\d+(?:\.\d+)?)\s*{_MINUTES}", text):
        seconds = float(match[1]) * 60
    elif match := re.fullmatch(rf"(\d+)\s*(?:{_MINUTES}|:)\s*(?:et\s*)?([0-5]?\d)\s*{_SECONDS}?", text):
        seconds = int(match[1]) * 60 + int(match[2])
    if seconds is None or seconds <= 0 or not float(seconds).is_integer():
        return None
    return int(seconds)


# ── Dates ─────────────────────────────────────────────────────────────────────

_MONTHS = {
    name: number for number, names in enumerate((
        ("janvier", "janv"), ("fevrier", "fevr", "fev"), ("mars",), ("avril", "avr"), ("mai",), ("juin",),
        ("juillet", "juil"), ("aout",), ("septembre", "sept"), ("octobre", "oct"), ("novembre", "nov"),
        ("decembre", "dec"),
    ), start=1) for name in names
}
_WEEKDAYS = r"(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)"
_DAY_FORMS = (
    r"(?P<y>\d{4})[-/.](?P<m>\d{1,2})[-/.](?P<d>\d{1,2})",
    r"(?P<d>\d{1,2})[-/.](?P<m>\d{1,2})[-/.](?P<y>\d{4}|\d{2})(?!\d)",
    r"(?P<d>\d{1,2})(?:er)?\s+(?P<month>[a-z]+)\.?\s+(?P<y>\d{4})",
)
_TIME = re.compile(r"(\d{1,2})\s*(?:h|:|-)\s*(?:(\d{2})\s*(?:(?::|-)\s*(\d{2})(?:\.\d+)?|min|mn)?)?")


def parse_written_date(value: Any) -> tuple[Optional[datetime], bool]:
    """Lit une date écrite à la main. Renvoie la date et si l'heure est indiquée."""
    text = unicodedata.normalize("NFKD", _text(value))
    text = "".join(c for c in text if not unicodedata.combining(c)).lower()
    text = re.sub(rf"^{_WEEKDAYS}\s*,?\s*(?:le\s+)?", "", re.sub(r"\s+", " ", text))
    for form in _DAY_FORMS:
        if match := re.match(form, text):
            break
    else:
        return None, False
    parts = match.groupdict()
    month = int(parts["m"]) if parts.get("m") else _MONTHS.get(parts.get("month") or "", 0)
    year = int(parts["y"]) + (2000 if len(parts["y"]) == 2 else 0)
    rest = re.sub(r"^(?:\s|,|:|-|t(?=\d)|a(?=\s))+", "", text[match.end():]).strip()
    try:
        if not rest:
            return datetime(year, month, int(parts["d"])), False
        clock = _TIME.fullmatch(rest)
        if clock is None:
            return None, False
        return datetime(year, month, int(parts["d"]), *(int(part or 0) for part in clock.groups())), True
    except ValueError:
        return None, False


def _is_midnight_by_default(value: Any, parsed: datetime) -> bool:
    """La date ne dit pas d'heure ; une cellule de date Excel vaut alors minuit."""
    if parsed.time() != time(0):
        return False
    return not (isinstance(value, str) and parse_written_date(value)[1])


# ── Une ligne ─────────────────────────────────────────────────────────────────

@dataclass
class RowReview:
    """Corrections faites d'office et questions restantes pour une ligne."""
    fixes: List[dict] = field(default_factory=list)
    issues: List[dict] = field(default_factory=list)

    def fix(self, column: str, before: Any, after: str) -> None:
        self.fixes.append({"column": column, "before": _text(before), "after": after})

    def ask(self, column: str, kind: str, value: Any, message: str, **details: Any) -> None:
        self.issues.append({
            "column": column, "kind": kind, "value": _text(value), "message": message,
            "options": [], "suggestion": None, "blocking": True, **details,
        })


def _review_choice(
    raw: Dict[str, Any], review: RowReview, column: str, spellings: Dict[str, str],
    options: tuple[str, ...], hint: Callable[[Any], Optional[str]] = lambda _value: None,
) -> Optional[str]:
    value = raw.get(column)
    found = _spelling(value, spellings) if _text(value) else None
    if found is None:
        message = f"« {_text(value)} » n'est pas une valeur connue." if _text(value) else "La case est vide."
        review.ask(column, "select", value, message, options=list(options), suggestion=hint(value))
        return None
    raw[column] = found
    # « tiktok » ou « Vidéo » étaient déjà acceptés : rien à signaler.
    if key(value) != key(found):
        review.fix(column, value, found)
    return found


def review_row(
    raw: Dict[str, Any],
    text_columns: List[str],
    parse_date: Callable[[object], Optional[datetime]],
) -> RowReview:
    """Corrige ``raw`` sur place et liste ce qui reste à décider."""
    review = RowReview()
    _review_choice(raw, review, "type_contenu", _CONTENT_TYPE_SPELLINGS, CONTENT_TYPES, content_type_hint)
    kind = _review_choice(
        raw, review, "type_publication", _PUBLICATION_SPELLINGS, PUBLICATION_TYPES,
        lambda value: "message_linkedin" if re.search("message|post|texte", key(value)) else "video",
    )
    platform = _review_choice(raw, review, "plateforme_cible", _PLATFORM_SPELLINGS, PLATFORMS)
    if kind == "message_linkedin" and platform not in (None, "LinkedIn"):
        review.ask(
            "plateforme_cible", "select", platform, "Un message LinkedIn ne peut partir que sur LinkedIn.",
            options=["LinkedIn"], suggestion="LinkedIn",
        )

    duration = raw.get("duree_souhaitee")
    seconds = parse_duration(duration)
    if seconds is not None:
        raw["duree_souhaitee"] = seconds
        if not re.fullmatch(r"\d+(?:\.0+)?", _text(duration)):
            review.fix("duree_souhaitee", duration, f"{seconds} secondes")
    elif kind == "video":
        first = re.search(r"\d+", _text(duration)) if isinstance(duration, str) else None
        review.ask(
            "duree_souhaitee", "number", duration,
            f"« {_text(duration)} » n'est pas une durée claire." if _text(duration) else "La durée est vide.",
            suggestion=str(int(first[0]) if first and 10 <= int(first[0]) <= 600 else DEFAULT_DURATION),
        )

    for column in text_columns:
        if not _text(raw.get(column)):
            review.ask(column, "text", "", "La case est vide.")

    value = raw.get("date_publication")
    send_time = _text(raw.get(SEND_TIME))
    planned = parse_date(value)
    if planned is None and _text(value):
        planned, _ = parse_written_date(value)
        if planned is not None:
            review.fix("date_publication", value, f"{planned:%d/%m/%Y %H:%M}")
    if planned is None:
        review.ask(
            "date_publication", "datetime", value,
            f"« {_text(value)} » n'est pas une date lisible." if _text(value) else "La date est vide.",
        )
        return review
    if _is_midnight_by_default(value, planned):
        if clock := re.fullmatch(r"([01]\d|2[0-3]):([0-5]\d)", send_time):
            planned = planned.replace(hour=int(clock[1]), minute=int(clock[2]))
        elif planned.date() >= datetime.now().date():
            review.ask(
                SEND_TIME, "time", "", "La date est écrite sans heure : l'envoi partirait à minuit.",
                suggestion=DEFAULT_SEND_TIME, blocking=False,
            )
    raw["date_publication"] = planned
    return review


# ── Tout le tableau ───────────────────────────────────────────────────────────

def group(reviews: List[tuple[int, str, RowReview]]) -> tuple[List[dict], List[dict]]:
    """Regroupe corrections et questions identiques : une seule réponse pour vingt « conseil »."""
    fixes: Dict[tuple, dict] = {}
    issues: Dict[tuple, dict] = {}
    for row_number, label, review in reviews:
        for item in review.fixes:
            entry = fixes.setdefault((item["column"], item["before"], item["after"]), {**item, "rows": []})
            entry["rows"].append(row_number)
        for item in review.issues:
            # Un texte ou une date se remplit ligne par ligne.
            own_row = row_number if item["kind"] in ("text", "datetime") else None
            identity = (item["column"], item["value"], item["message"], own_row)
            entry = issues.setdefault(identity, {**item, "rows": [], "label": label if own_row else None})
            entry["rows"].append(row_number)
    ordered = sorted(issues.values(), key=lambda issue: (not issue["blocking"], issue["rows"][0]))
    return list(fixes.values()), ordered
