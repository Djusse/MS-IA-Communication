"""Excel et Google Sheets : tout est fabriqué dès l'import, puis envoyé à l'heure prévue."""

import asyncio
from datetime import timedelta
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.models.pipeline import PipelineRow, PipelineStatus
from app.models.project import Project, WorkflowStatus
from app.models.social_oauth import SocialPost
from app.models.zernio import ZernioLinkedInConnection, ZernioTikTokConnection
from app.services.pipeline_orchestrator import MAX_RESUMES, app_now, fail_interrupted_rows
from app.services.publication_alerts import publication_alerts
from tests.test_app_regressions import client, session, user  # noqa: F401 (fixtures)
from tests.test_batch_flow_regressions import excel_row, make_row, orchestrator  # noqa: F401
from tests.test_sending_switch import networks, set_sending  # noqa: F401

SOON = timedelta(days=2)


def plan(db, owner, *, mode="REAL_ALLOWED", **values):
    source = excel_row(**{"date_publication": app_now() + SOON, **values})
    row = make_row(db, owner, status=PipelineStatus.SCHEDULED, source=source, current_step="scheduled",
                   script="Le texte relu.", caption="Légende")
    row.batch.publication_mode = mode
    row.batch.real_publication_confirmed = mode == "REAL_ALLOWED"
    db.commit()
    return row


def connect(db, owner):
    db.add(ZernioTikTokConnection(user_id=owner.id, profile_id="p", account_id="a", connection_status="CONNECTED"))
    set_sending(db, owner, True)


def make_due(db, row):
    row.date_publication = app_now() - timedelta(minutes=1)
    db.commit()


def run(coroutine):
    return asyncio.run(coroutine)


def test_video_is_made_at_import_and_sent_at_its_date(session, user, orchestrator, networks, client):  # noqa: F811
    connect(session, user)
    row = plan(session, user)

    assert run(orchestrator.produce_planned_rows(session)) == 1
    assert (row.status, row.current_step) == (PipelineStatus.SCHEDULED, "ready")
    assert row.video_url
    assert session.get(Project, row.project_id).status == WorkflowStatus.VIDEO_READY
    assert networks == []
    [item] = client.get("/monitor/videos").json()
    assert (item["status"], item["publication_status"]) == ("READY", "SCHEDULED")

    # Rien à refaire, et rien à envoyer avant l'heure.
    assert run(orchestrator.produce_planned_rows(session)) == 0
    assert run(orchestrator.process_due_scheduled_rows(session)) == 0

    make_due(session, row)
    assert run(orchestrator.process_due_scheduled_rows(session)) == 1
    assert networks == ["tiktok"]
    assert row.status == PipelineStatus.PUBLISHING
    orchestrator._video_composer.compose.assert_called_once()


def test_closest_date_is_made_first_and_a_failure_does_not_stop_the_others(session, user, orchestrator):  # noqa: F811
    late = plan(session, user, date_publication=app_now() + 2 * SOON)
    soon = plan(session, user)
    orchestrator._video_composer.compose.side_effect = [RuntimeError("disque plein"), "http://stockage/v.mp4"]
    assert run(orchestrator.produce_planned_rows(session)) == 2
    assert (soon.status, late.status) == (PipelineStatus.FAILED, PipelineStatus.SCHEDULED)
    assert late.is_waiting_for_date


def test_date_passed_during_production_is_sent_at_once(session, user, orchestrator, networks):  # noqa: F811
    connect(session, user)
    row = plan(session, user, date_publication=app_now() - timedelta(minutes=1))
    run(orchestrator.produce_planned_rows(session))
    assert networks == ["tiktok"]
    assert row.status == PipelineStatus.PUBLISHING


def test_simulated_batch_is_ready_without_waiting(session, user, orchestrator, networks):  # noqa: F811
    row = plan(session, user, mode="SIMULATION")
    run(orchestrator.produce_planned_rows(session))
    assert (row.display_status, row.error_message, networks) == ("READY", None, [])


@pytest.mark.parametrize("kind", ["video", "message_linkedin"])
def test_missing_account_is_simulated_with_a_reason(session, user, orchestrator, networks, client, kind):  # noqa: F811
    set_sending(session, user, True)
    name = "TikTok" if kind == "video" else "LinkedIn"
    row = plan(session, user, type_publication=kind, plateforme_cible=name)
    run(orchestrator.produce_planned_rows(session))
    assert row.is_waiting_for_date
    status_url = f"/v1/pipeline/status/{row.batch_id}"
    assert client.get(status_url).json()[0]["account_missing"] is True

    make_due(session, row)
    run(orchestrator.process_due_scheduled_rows(session))
    assert (row.display_status, networks) == ("READY", [])
    assert f"Aucun compte {name}" in row.error_message
    assert client.get(status_url).json()[0]["account_missing"] is False
    assert [alert["message"] for alert in publication_alerts(session, user.id)] == [row.error_message]


def test_linkedin_message_waits_then_leaves(session, user, orchestrator):  # noqa: F811
    session.add(ZernioLinkedInConnection(user_id=user.id, profile_id="p", account_id="a",
                                         organization_urn="urn:li:organization:1", connection_status="CONNECTED"))
    set_sending(session, user, True)
    row = plan(session, user, type_publication="message_linkedin", plateforme_cible="LinkedIn")
    zernio = MagicMock(dry_run_linkedin_post=AsyncMock(), create_linkedin_post=AsyncMock(
        return_value=MagicMock(status="published", post_id="1", post_url="https://linkedin.com/1")))
    with patch("app.services.pipeline_publication_service.client_for_user", return_value=zernio):
        run(orchestrator.produce_planned_rows(session))
        zernio.create_linkedin_post.assert_not_called()
        make_due(session, row)
        run(orchestrator.process_due_scheduled_rows(session))
    zernio.create_linkedin_post.assert_awaited_once()
    assert (row.status, row.published_url) == (PipelineStatus.PUBLISHED, "https://linkedin.com/1")


def test_video_already_sent_by_hand_is_not_sent_twice(session, user, orchestrator, networks):  # noqa: F811
    connect(session, user)
    row = plan(session, user)
    run(orchestrator.produce_planned_rows(session))
    from app.models.video_version import VideoVersion
    version = session.query(VideoVersion).filter_by(project_id=row.project_id).one()
    session.add(SocialPost(user_id=user.id, project_id=row.project_id, video_version_id=version.id,
                           provider_name="tiktok_zernio", status="published", post_url="https://tiktok.com/1"))
    make_due(session, row)
    run(orchestrator.process_due_scheduled_rows(session))
    assert networks == []
    assert (row.display_status, row.published_url) == ("PUBLISHED", "https://tiktok.com/1")


def test_retry_after_a_refused_sending_keeps_the_video(session, user, orchestrator, networks):  # noqa: F811
    connect(session, user)
    row = plan(session, user)
    run(orchestrator.produce_planned_rows(session))
    make_due(session, row)
    row.status, row.current_step = PipelineStatus.PENDING, "pending"
    session.commit()
    run(orchestrator._process_row(excel_row(), row.batch_id, session, asyncio.Semaphore(1)))
    assert networks == ["tiktok"]
    orchestrator._video_composer.compose.assert_called_once()


def test_restart_resumes_a_planned_production_but_not_forever(session, user):  # noqa: F811
    row = plan(session, user)
    for _ in range(MAX_RESUMES):
        row.status = PipelineStatus.COMPOSING
        session.commit()
        assert fail_interrupted_rows(session) == 0
        assert (row.status, row.current_step) == (PipelineStatus.SCHEDULED, "scheduled")
    row.status = PipelineStatus.COMPOSING
    session.commit()
    assert fail_interrupted_rows(session) == 1
    assert session.query(PipelineRow).one().status == PipelineStatus.FAILED


def test_content_more_than_a_day_late_is_kept_but_not_sent(session, user, orchestrator, networks):  # noqa: F811
    connect(session, user)
    row = plan(session, user)
    run(orchestrator.produce_planned_rows(session))
    row.date_publication = app_now() - timedelta(days=3)
    session.commit()
    run(orchestrator.process_due_scheduled_rows(session))
    assert networks == []
    assert row.display_status == "READY" and "plus d’un jour" in row.error_message
