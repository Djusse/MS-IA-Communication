"""Annuler, déplacer et voir les envois programmés."""

from datetime import datetime, timedelta

import pytest

from app.crud.project import delete_project
from app.models.pipeline import PipelineStatus
from app.models.social_oauth import SocialPost
from app.models.user import User
from app.services.pipeline_orchestrator import app_now
from app.services.publication_alerts import publication_alerts
from app.services.publication_schedule import _to_utc, claim_due_post
from tests.test_app_regressions import client, session, user  # noqa: F401 (fixtures)
from tests.test_batch_flow_regressions import orchestrator  # noqa: F401
from tests.test_planned_production import connect, make_due, plan, run
from tests.test_sending_switch import networks, set_sending  # noqa: F401

LATER = (app_now() + timedelta(days=9)).replace(microsecond=0)


def post(db, owner, **values):
    item = SocialPost(**{
        "user_id": owner.id, "provider_name": "youtube", "status": "pending", "title": "Vidéo",
        "scheduled_at": datetime.utcnow() + timedelta(days=2), **values,
    })
    db.add(item)
    db.commit()
    return item


def calendar(client):  # noqa: F811
    now = app_now()
    return client.get("/schedule/", params={
        "start": (now - timedelta(days=20)).isoformat(), "end": (now + timedelta(days=30)).isoformat(),
    }).json()


def test_cancelled_row_is_never_sent_and_can_be_planned_again(session, user, orchestrator, networks, client):  # noqa: F811
    connect(session, user)
    row = plan(session, user)
    run(orchestrator.produce_planned_rows(session))
    assert client.post(f"/schedule/row/{row.id}/cancel").status_code == 204
    session.refresh(row)
    assert (row.display_status, bool(row.video_url)) == ("CANCELLED", True)
    assert publication_alerts(session, user.id) == []
    [item] = client.get("/monitor/videos").json()
    assert (item["status"], item["publication_status"]) == ("READY", "NOT_PUBLISHED")

    make_due(session, row)
    assert run(orchestrator.process_due_scheduled_rows(session)) == 0
    assert networks == []

    assert client.patch(f"/schedule/row/{row.id}", json={"date": LATER.isoformat()}).status_code == 204
    session.refresh(row)
    assert (row.is_waiting_for_date, row.date_publication) == (True, LATER)
    make_due(session, row)
    run(orchestrator.process_due_scheduled_rows(session))
    assert networks == ["tiktok"]
    orchestrator._video_composer.compose.assert_called_once()


def test_row_cancelled_before_production_is_made_after_replanning(session, user, orchestrator, client):  # noqa: F811
    row = plan(session, user)
    client.post(f"/schedule/row/{row.id}/cancel")
    assert run(orchestrator.produce_planned_rows(session)) == 0
    assert [item["status"] for item in calendar(client)] == ["CANCELLED"]
    client.patch(f"/schedule/row/{row.id}", json={"date": LATER.isoformat()})
    assert run(orchestrator.produce_planned_rows(session)) == 1
    session.refresh(row)
    assert (row.is_waiting_for_date, row.date_publication) == (True, LATER)


def test_linkedin_message_can_be_replanned(session, user, orchestrator, client):  # noqa: F811
    connect(session, user)
    row = plan(session, user, type_publication="message_linkedin", plateforme_cible="LinkedIn")
    run(orchestrator.produce_planned_rows(session))
    client.post(f"/schedule/row/{row.id}/cancel")
    client.patch(f"/schedule/row/{row.id}", json={"date": LATER.isoformat()})
    run(orchestrator.produce_planned_rows(session))
    session.refresh(row)
    assert row.is_waiting_for_date
    assert row.script == "Le texte relu."


def test_change_during_the_send_loop_wins(session, user, orchestrator, networks):  # noqa: F811
    """La ligne lue par la boucle a été annulée ou déplacée avant son tour."""
    connect(session, user)
    row = plan(session, user)
    make_due(session, row)
    from app.models.pipeline import PipelineRow
    session.query(PipelineRow).filter(PipelineRow.id == row.id).update(
        {"date_publication": LATER}, synchronize_session=False
    )
    run(orchestrator._resume_planned_row(row, session))
    assert (row.status, networks) == (PipelineStatus.SCHEDULED, [])


@pytest.mark.parametrize("state", ["PUBLISHING", "PUBLISHED", "GENERATING", "FAILED"])
def test_started_or_finished_row_is_refused(session, user, client, state):  # noqa: F811
    row = plan(session, user)
    row.status, row.current_step = PipelineStatus[state], "x"
    session.commit()
    assert client.post(f"/schedule/row/{row.id}/cancel").status_code == 409
    assert client.patch(f"/schedule/row/{row.id}", json={"date": LATER.isoformat()}).status_code == 409
    session.refresh(row)
    assert row.status == PipelineStatus[state]


def test_past_date_and_other_account_are_refused(session, user, client):  # noqa: F811
    row = plan(session, user)
    past = (app_now() - timedelta(hours=1)).isoformat()
    assert client.patch(f"/schedule/row/{row.id}", json={"date": past}).status_code == 422
    stranger = User(name="Autre", email="autre@example.com", hashed_password="x")
    session.add(stranger)
    session.commit()
    theirs, their_post = plan(session, stranger), post(session, stranger)
    for path in (f"row/{theirs.id}", f"post/{their_post.id}", f"batch/{theirs.batch_id}"):
        assert client.post(f"/schedule/{path}/cancel").status_code == 404
    assert client.patch(f"/schedule/post/{their_post.id}", json={"date": LATER.isoformat()}).status_code == 404
    assert [item["id"] for item in calendar(client)] == [row.id]


def test_whole_campaign_is_cancelled_except_what_left(session, user, client):  # noqa: F811
    row, gone = plan(session, user), plan(session, user)
    gone.batch_id, gone.status, gone.current_step = row.batch_id, PipelineStatus.PUBLISHED, "published"
    session.commit()
    assert client.post(f"/schedule/batch/{row.batch_id}/cancel").json() == {"cancelled": 1}
    session.refresh(row), session.refresh(gone)
    assert (row.display_status, gone.display_status) == ("CANCELLED", "PUBLISHED")


def test_step_by_step_video_is_moved_then_cancelled(session, user, client):  # noqa: F811
    item = post(session, user, retry_count=2, error_message="ancienne erreur")
    client.patch(f"/schedule/post/{item.id}", json={"date": LATER.isoformat()})
    session.refresh(item)
    assert (item.scheduled_at, item.retry_count, item.error_message) == (_to_utc(LATER), 0, None)
    [shown] = calendar(client)
    assert (shown["kind"], shown["status"], shown["date"]) == ("post", "SCHEDULED", LATER.isoformat())

    assert client.post(f"/schedule/post/{item.id}/cancel").status_code == 204
    session.refresh(item)
    assert (item.status, publication_alerts(session, user.id)) == ("cancelled", [])
    item.status = "published"
    session.commit()
    assert client.post(f"/schedule/post/{item.id}/cancel").status_code == 409


def test_due_post_is_claimed_once(session, user):  # noqa: F811
    now = datetime.utcnow()
    item = post(session, user, scheduled_at=now - timedelta(minutes=1))
    assert claim_due_post(session, item, now) is True
    assert claim_due_post(session, item, now) is False
    moved = post(session, user, scheduled_at=now + timedelta(days=1))
    assert claim_due_post(session, moved, now) is False


def test_deleting_a_project_cancels_its_sending(session, user, orchestrator):  # noqa: F811
    row = plan(session, user)
    run(orchestrator.produce_planned_rows(session))
    delete_project(session, row.project_id, user.id)
    session.refresh(row)
    assert row.display_status == "CANCELLED"
