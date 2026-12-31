"""Import tolérant : écritures corrigées d'office, choix proposés pour le reste."""

import io
import json
from datetime import datetime, timedelta

import openpyxl
import pytest

from app.models.pipeline import PipelineStatus
from app.services.excel_corrections import parse_duration, parse_written_date
from app.services.excel_importer import ExcelImporter, serialize_excel_row
from app.services.google_sheets_service import google_sheets_service
from app.services.scheduler_service import _imported_sheet_rows, _sheet_row_key
from tests.test_app_regressions import client, session, user  # noqa: F401 (fixtures)
from tests.test_batch_flow_regressions import make_row

HEADERS = [
    "type_contenu", "type_publication", "plateforme_cible", "duree_souhaitee", "nom_produit",
    "probleme_resolu", "solution_proposee", "benefice_principal", "appel_action", "date_publication",
]
DAY = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=30)


def line(**values):
    base = dict(zip(HEADERS, [
        "logiciel", "video", "TikTok", 60, "Produit", "Problème", "Solution", "Bénéfice", "Appelez",
        DAY.replace(hour=9),
    ]))
    return [{**base, **values}[column] for column in HEADERS]


def xlsx(*lines, headers=HEADERS):
    book = openpyxl.Workbook()
    for values in (headers, *lines):
        book.active.append(values)
    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def read(*lines, corrections=None):
    return ExcelImporter().parse(xlsx(*lines), "campagne.xlsx", corrections)


@pytest.mark.parametrize("written, seconds", [
    (60, 60), ("60", 60), (60.0, 60), ("60s", 60), ("60 secondes", 60), ("1 min", 60), ("1m30", 90),
    ("1 min 30 s", 90), ("1:30", 90), ("1,5 min", 90), ("60-90s", None), ("courte", None), ("", None),
    (0, None), ("-5", None), (45.5, None), (True, None),
])
def test_durations(written, seconds):
    assert parse_duration(written) == seconds


@pytest.mark.parametrize("written, expected", [
    ("15/01/2027 9h30", datetime(2027, 1, 15, 9, 30)),
    ("15/01/2027 à 9h", datetime(2027, 1, 15, 9)),
    ("15-01-2027 09:30", datetime(2027, 1, 15, 9, 30)),
    ("2027-01-15T09:30:00", datetime(2027, 1, 15, 9, 30)),
    ("2027-01-04 :09-00-00", datetime(2027, 1, 4, 9)),
    ("Lundi 4 janvier 2027 à 18h05", datetime(2027, 1, 4, 18, 5)),
    ("1er août 2027", datetime(2027, 8, 1)),
    ("15/01/27", datetime(2027, 1, 15)),
    ("01/15/2027", None), ("2027-01-15T09:30:00Z", None), ("15/01/2027 25h", None), ("bientôt", None),
])
def test_written_dates(written, expected):
    assert parse_written_date(written)[0] == expected


def test_obvious_spellings_are_fixed_and_shown():
    result = read(line(type_contenu="Branding entreprise", type_publication="Vidéos", plateforme_cible="Tik Tok",
                       duree_souhaitee="60s"))
    [row] = result.valid_rows
    assert (row.type_contenu, row.plateforme_cible, row.duree_souhaitee) == ("branding_entreprise", "TikTok", 60)
    assert result.issues == []
    # « Branding entreprise » se lit comme la valeur attendue : rien à signaler.
    assert [(fix["before"], fix["after"], fix["rows"]) for fix in result.fixes] == [
        ("Vidéos", "video", [2]), ("Tik Tok", "TikTok", [2]), ("60s", "60 secondes", [2]),
    ]


def test_accepted_file_is_left_alone():
    result = read(line(), line(plateforme_cible="tiktok", type_publication="Vidéo", duree_souhaitee="60"))
    assert (len(result.valid_rows), result.fixes, result.issues) == (2, [], [])


def test_same_unknown_value_is_asked_once_with_a_suggestion():
    result = read(line(type_contenu="conseil"), line(), line(type_contenu="conseil"), line(type_contenu="autres"))
    assert len(result.valid_rows) == 1
    conseil, autres = result.issues
    assert (conseil["value"], conseil["rows"], conseil["suggestion"]) == ("conseil", [2, 4], "educatif")
    assert (autres["rows"], autres["suggestion"], autres["blocking"]) == ([5], None, True)


def test_every_problem_of_a_row_is_listed_and_answers_make_it_valid():
    bad = line(type_contenu="étude de cas", duree_souhaitee="", nom_produit="", date_publication="bientôt")
    result = read(bad)
    assert [issue["column"] for issue in result.issues] == [
        "type_contenu", "duree_souhaitee", "nom_produit", "date_publication",
    ]
    answers = {2: {"type_contenu": "branding_projet", "duree_souhaitee": "45", "nom_produit": "MegaRisk",
                   "date_publication": f"{DAY:%Y-%m-%d}T10:15"}}
    result = read(bad, corrections=answers)
    [row] = result.valid_rows
    assert (result.issues, result.skipped_rows) == ([], [])
    assert (row.type_contenu, row.duree_souhaitee, row.nom_produit) == ("branding_projet", 45, "MegaRisk")
    assert row.date_publication == DAY.replace(hour=10, minute=15)


def test_linkedin_message_on_another_network():
    message = line(type_publication="post LinkedIn", plateforme_cible="Facebook", duree_souhaitee="")
    [issue] = read(message).issues
    assert (issue["column"], issue["options"]) == ("plateforme_cible", ["LinkedIn"])
    [row] = read(message, corrections={2: {"plateforme_cible": "LinkedIn"}}).valid_rows
    assert row.type_publication == "message_linkedin"


def test_send_time_is_offered_but_not_required():
    lines = [line(date_publication=DAY), line(date_publication=f"{DAY:%d/%m/%Y}"),
             line(date_publication=f"{DAY:%d/%m/%Y} 00:00"), line(date_publication=DAY - timedelta(days=90))]
    result = read(*lines)
    assert len(result.valid_rows) == 4
    [issue] = result.issues
    assert (issue["column"], issue["rows"], issue["blocking"]) == ("heure_envoi", [2, 3], False)
    answered = read(*lines, corrections={2: {"heure_envoi": "09:00"}, 3: {"heure_envoi": "18:30"}})
    assert answered.issues == []
    assert [row.date_publication.strftime("%H:%M") for row in answered.valid_rows[:3]] == ["09:00", "18:30", "00:00"]


def test_headers_with_accents_and_units():
    headers = [*HEADERS]
    headers[2], headers[3], headers[9] = "Plateforme cible", "Durée souhaitée (secondes)", "Date-publication"
    result = ExcelImporter().parse(xlsx(line(), headers=headers), "campagne.xlsx")
    assert len(result.valid_rows) == 1


def test_validate_endpoint_takes_the_answers(client, session, user):  # noqa: F811
    files = {"file": ("campagne.xlsx", xlsx(line(type_contenu="conseil")))}
    first = client.post("/v1/pipeline/validate", files=files).json()
    assert (first["valid"], first["errors"], first["issues"][0]["suggestion"]) == (False, [], "educatif")
    answers = {"corrections": json.dumps({"2": {"type_contenu": "educatif"}})}
    second = client.post("/v1/pipeline/validate", files=files, data=answers).json()
    assert (second["valid"], second["issues"], second["rows"][0]["type_contenu"]) == (True, [], "educatif")
    assert client.post("/v1/pipeline/validate", files=files, data={"corrections": "[1"}).status_code == 422


def test_google_sheet_with_only_questions_is_not_an_error():
    rows = [HEADERS, [str(value) for value in line(type_contenu="conseil")]]
    parsed = google_sheets_service._parse_sheets_data(rows, "F1", "A:AF")
    assert (parsed.errors, parsed.excel_rows, len(parsed.issues)) == ([], [], 1)
    parsed = google_sheets_service._parse_sheets_data(rows, "F1", "A:AF", {2: {"type_contenu": "educatif"}})
    assert parsed.valid_rows == 1


def test_chosen_send_time_does_not_make_the_sheet_row_new(session, user):  # noqa: F811
    without_time = line(date_publication=DAY)
    [sent] = read(without_time, corrections={2: {"heure_envoi": "09:00"}}).valid_rows
    row = make_row(session, user, status=PipelineStatus.SCHEDULED, source=sent)
    row.batch.filename, row.batch.status = "google_sheets_F1.xlsx", "READY"
    session.commit()
    [read_again] = read(without_time).valid_rows
    assert _sheet_row_key(serialize_excel_row(read_again)) in _imported_sheet_rows(session, user.id, "F1")
