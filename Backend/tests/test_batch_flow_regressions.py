"""Non-régression des parcours Excel et Google Sheets : relecture, production, reprise."""

import asyncio
import json
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.models.pipeline import PipelineBatch, PipelineRow, PipelineStatus
from app.models.project import Project, WorkflowStatus
from app.models.script_version import ScriptVersion
from app.models.user import User
from app.services.ai_service_v2 import AIServiceV2
from app.services.excel_importer import ExcelImporter, ExcelRowV2, rows_to_xlsx_bytes, serialize_excel_row
from app.services.pipeline_orchestrator import PipelineOrchestrator, fail_interrupted_rows
from app.services.scheduler_service import _imported_sheet_rows, _sheet_row_key
from app.services.tts_service import TTSResult, WordTiming
from tests.test_app_regressions import client, session, user  # noqa: F401 (fixtures)

SCENES = [
    {"index": 1, "title": "Accroche", "narration": "Première scène."},
    {"index": 2, "title": "Appel", "narration": "Deuxième scène."},
]


def excel_row(**fields) -> ExcelRowV2:
    values = dict(
        id_video="V1", type_contenu="logiciel", type_publication="video", plateforme_cible="TikTok",
        duree_souhaitee=30, nom_produit="MS Compta", probleme_resolu="p", solution_proposee="s",
        benefice_principal="b", appel_action="a", date_publication=datetime(2026, 1, 2, 9, 30), row_number=2,
    )
    return ExcelRowV2(**{**values, **fields})


def make_row(session, owner, *, status, source=None, filename="lot.xlsx", batch_status="READY", **fields):
    batch = PipelineBatch(user_id=owner.id, filename=filename, total_rows=1, status=batch_status)
    session.add(batch)
    session.flush()
    source = source or excel_row()
    row = PipelineRow(
        batch_id=batch.id, user_id=owner.id, row_number=2, id_video=source.id_video,
        type_publication=source.type_publication, plateforme_cible=source.plateforme_cible, status=status,
        date_publication=source.date_publication, excel_snapshot=serialize_excel_row(source), **fields,
    )
    session.add(row)
    session.commit()
    return row


@pytest.fixture()
def orchestrator():
    tts = MagicMock(synthesize=AsyncMock(return_value=TTSResult("audio", [WordTiming("Mot", 0, 100)], 100)))
    return PipelineOrchestrator(
        routing_engine=MagicMock(route=MagicMock(return_value="prompt")),
        ai_service=MagicMock(generate_legende=AsyncMock(return_value="Autre légende")),
        tts_service=tts,
        srt_generator=MagicMock(generate=AsyncMock(return_value="srt")),
        video_composer=MagicMock(compose=MagicMock(return_value="http://stockage/v.mp4")),
        storage_service=MagicMock(),
    )


def produce(orchestrator, session, row, source):
    asyncio.run(orchestrator._process_row(source, row.batch_id, session, asyncio.Semaphore(1)))
    session.refresh(row)


def test_reviewed_scenes_and_caption_reach_the_project(session, user, orchestrator):  # noqa: F811
    source = excel_row(hashtags_suggeres="#Megasoft")
    row = make_row(session, user, status=PipelineStatus.PENDING, source=source,
                   script=json.dumps(SCENES), caption="Légende relue")
    produce(orchestrator, session, row, source)

    assert row.status == PipelineStatus.PUBLISHED, row.error_message
    assert row.caption == "Légende relue\n\n#Megasoft"
    [version] = session.query(ScriptVersion).filter_by(project_id=row.project_id).all()
    assert [scene["title"] for scene in json.loads(version.content)] == ["Accroche", "Appel"]


def test_retry_keeps_one_script_and_does_not_repeat_hashtags(session, user, orchestrator):  # noqa: F811
    source = excel_row(hashtags_suggeres="#Megasoft")
    row = make_row(session, user, status=PipelineStatus.PENDING, source=source,
                   script=json.dumps(SCENES), caption="Légende relue")
    orchestrator._video_composer.compose.side_effect = [RuntimeError("disque plein"), "http://stockage/v.mp4"]
    produce(orchestrator, session, row, source)
    assert row.status == PipelineStatus.FAILED

    with patch.object(orchestrator, "_run_confirmed_batch", AsyncMock()):
        asyncio.run(orchestrator.retry_row(row.id, user.id, session))
    assert row.status == PipelineStatus.PENDING
    produce(orchestrator, session, row, source)

    assert row.status == PipelineStatus.PUBLISHED, row.error_message
    assert row.caption == "Légende relue\n\n#Megasoft"
    assert session.query(ScriptVersion).filter_by(project_id=row.project_id).count() == 1


def test_retry_refuses_a_row_that_did_not_fail(session, user, orchestrator):  # noqa: F811
    row = make_row(session, user, status=PipelineStatus.PUBLISHED)
    with pytest.raises(ValueError):
        asyncio.run(orchestrator.retry_row(row.id, user.id, session))


def test_workbook_cannot_target_another_users_project(session, user, orchestrator):  # noqa: F811
    other = User(email="bob@example.com", name="Bob", hashed_password="x")
    session.add(other)
    session.flush()
    theirs = Project(name="Privé", platforms=["TIKTOK"], user_id=other.id)
    mine = Project(name="À moi", platforms=["TIKTOK"], user_id=user.id)
    session.add_all([theirs, mine])
    session.commit()
    rows = [excel_row(project_id=theirs.id), excel_row(project_id=mine.id), excel_row(project_id="absent")]
    orchestrator._drop_unknown_projects(rows, user.id, session)
    assert [row.project_id for row in rows] == [None, mine.id, None]


def test_confirmed_batch_is_reported_as_such(client, session, user):  # noqa: F811
    row = make_row(session, user, status=PipelineStatus.PENDING)
    url = f"/v1/pipeline/review/{row.batch_id}/preparation-status"
    assert client.get(url).json()["confirmed"] is True

    review = make_row(session, user, status=PipelineStatus.GENERATING, batch_status="REVIEW_PENDING")
    assert client.get(f"/v1/pipeline/review/{review.batch_id}/preparation-status").json()["confirmed"] is False


def test_restart_frees_interrupted_rows(session, user):  # noqa: F811
    project = Project(name="P", platforms=["TIKTOK"], user_id=user.id, status=WorkflowStatus.VIDEO_GENERATING)
    session.add(project)
    session.commit()
    stuck = make_row(session, user, status=PipelineStatus.COMPOSING, project_id=project.id)
    planned = make_row(session, user, status=PipelineStatus.SCHEDULED)
    sending = make_row(session, user, status=PipelineStatus.PUBLISHING)

    assert fail_interrupted_rows(session) == 1
    assert stuck.status == PipelineStatus.FAILED
    assert project.status == WorkflowStatus.FAILED
    assert (planned.status, sending.status) == (PipelineStatus.SCHEDULED, PipelineStatus.PUBLISHING)


def test_google_sheets_rows_keep_their_publication_time():
    [row] = ExcelImporter().parse(rows_to_xlsx_bytes([excel_row()]), "feuille.xlsx").valid_rows
    assert row.date_publication == datetime(2026, 1, 2, 9, 30)


def test_automation_skips_rows_already_imported_by_hand(session, user):  # noqa: F811
    make_row(session, user, status=PipelineStatus.PUBLISHED, filename="google_sheets_F1.xlsx")
    make_row(session, user, status=PipelineStatus.REVIEW_PENDING, filename="google_sheets_F1.xlsx",
             batch_status="CANCELLED", source=excel_row(nom_produit="Annulé"))
    imported = _imported_sheet_rows(session, user.id, "F1")
    assert _sheet_row_key(serialize_excel_row(excel_row(row_number=9))) in imported
    assert _sheet_row_key(serialize_excel_row(excel_row(nom_produit="Annulé"))) not in imported


def test_linkedin_message_never_shows_json():
    raw = json.dumps({"scenes": SCENES, "legende": "x"})
    parser = SimpleNamespace(
        _clean_linkedin_message=AIServiceV2._clean_linkedin_message,
        _extract_video_scenes=AIServiceV2._extract_video_scenes,
    )
    assert AIServiceV2._parse_linkedin_output(parser, raw) == "Première scène.\n\nDeuxième scène."
