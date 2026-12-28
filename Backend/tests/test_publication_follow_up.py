"""Après l'envoi : suivi du résultat, alertes et chiffres de chaque publication."""

import asyncio
from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.models.pipeline import PipelineRow, PipelineStatus
from app.models.social_metrics import SocialPostMetrics
from app.models.social_oauth import SocialPost
from app.models.video_version import VideoVersion
from app.services import post_metrics, zernio_tracking
from app.services.publication_alerts import publication_alerts
from app.services.zernio_client import ZernioAPIError, ZernioPostResult
from tests.test_app_regressions import (  # noqa: F401 (fixtures)
    client, make_pipeline_video, make_project, session, user,
)

NOW = datetime(2026, 12, 28, 10, 0)


@pytest.fixture()
def project(session, user):  # noqa: F811
    return make_project(session, user)


def add_post(session, project, status="processing", ago=0, **fields):  # noqa: F811
    when = NOW - timedelta(minutes=ago)
    post = SocialPost(**{
        "user_id": project.user_id, "project_id": project.id, "provider_name": "tiktok_zernio",
        "post_id": "z1", "status": status, "created_at": when, "updated_at": when, **fields,
    })
    session.add(post)
    session.commit()
    return post


def alerts(session, owner):  # noqa: F811
    return publication_alerts(session, owner.id, now=NOW, local_now=NOW + timedelta(hours=1))


def follow(session, answer, now=NOW):  # noqa: F811
    zernio = MagicMock(get_post_status=AsyncMock(side_effect=answer if isinstance(answer, Exception) else None,
                                                 return_value=answer))
    with patch.object(zernio_tracking, "client_for_user", return_value=zernio):
        return asyncio.run(zernio_tracking.follow_pending_posts(session, now))


def outcome(status, **fields):
    return ZernioPostResult(**{"post_id": "z1", "status": status, "post_url": None, "raw": {}, **fields})


def test_result_reaches_the_batch_row_without_any_page_open(session, project):  # noqa: F811
    row, _ = make_pipeline_video(session, project)
    row.status = PipelineStatus.PUBLISHING
    post = add_post(session, project)
    follow(session, outcome("published", post_url="https://t/1", published_at="2026-12-28T10:00:00Z"))
    session.refresh(row)
    assert post.status == "published" and post.post_url == "https://t/1"
    assert row.status == PipelineStatus.PUBLISHED and row.published_url == "https://t/1"
    assert project.status.value == "PUBLISHED"


def test_old_waiting_posts_are_checked_every_quarter_hour(session, project):  # noqa: F811
    add_post(session, project, ago=180)
    assert follow(session, outcome("pending"), NOW + timedelta(minutes=1)) == 0
    assert follow(session, outcome("pending"), NOW + timedelta(minutes=15)) == 1


def test_post_deleted_in_zernio_ends_as_failed(session, project):  # noqa: F811
    post = add_post(session, project)
    follow(session, ZernioAPIError("x", status_code=503, payload={"error": {"code": "temporarily_unavailable"}}))
    assert post.status == "processing"
    follow(session, ZernioAPIError("x", status_code=404, payload={"error": {"code": "post_not_found"}}))
    assert post.status == "failed" and "n'existe plus" in post.error_message


def test_alerts_cover_failed_held_and_late(session, user):  # noqa: F811
    cases = {
        "échec": dict(status="failed", error_message="spam_risk"),
        "retenu": dict(status="processing", error_message="Compte déconnecté"),
        "muet": dict(status="processing", ago=45),
        "programmé": dict(status="pending", scheduled_at=NOW - timedelta(minutes=45)),
        "normal": dict(status="processing", ago=5),
        "à venir": dict(status="pending", scheduled_at=NOW + timedelta(hours=1)),
        "en ligne": dict(status="published"),
        "simulé": dict(status="simulated"),
        "ancien": dict(status="failed", ago=60 * 24 * 8),
    }
    for name, fields in cases.items():
        project = make_project(session, user)
        project.name = name
        add_post(session, project, **fields)
    found = {alert["title"]: alert["kind"] for alert in alerts(session, user)}
    assert found == {"échec": "failed", "retenu": "late", "muet": "late", "programmé": "late"}


def test_successful_retry_clears_the_failure(session, user, project):  # noqa: F811
    add_post(session, project, "failed", ago=30, error_message="x")
    assert len(alerts(session, user)) == 1
    add_post(session, project, "published", ago=5)
    assert alerts(session, user) == []


def test_batch_rows_alert_once_and_use_local_time(session, user, project):  # noqa: F811
    row, _ = make_pipeline_video(session, project)
    local = NOW + timedelta(hours=1)
    # À l'heure locale l'échéance vient de passer ; comparée à l'heure UTC, elle serait à venir.
    row.status, row.date_publication, row.updated_at = PipelineStatus.SCHEDULED, local - timedelta(minutes=10), NOW
    session.commit()
    assert alerts(session, user) == []
    row.date_publication = local - timedelta(minutes=40)
    session.commit()
    assert [alert["kind"] for alert in alerts(session, user)] == ["late"]
    row.status, row.error_message, row.updated_at = PipelineStatus.FAILED, "x", NOW
    session.commit()
    add_post(session, project, "failed", error_message="spam_risk")
    assert [alert["message"] for alert in alerts(session, user)] == ["spam_risk"]


def test_alert_endpoint_only_shows_own_publications(client, session, user, project):  # noqa: F811
    post = add_post(session, project, "failed", error_message="spam_risk")
    post.updated_at = datetime.utcnow()
    session.commit()
    (alert,) = client.get("/monitor/alerts").json()
    assert alert["message"] == "spam_risk" and alert["link"] == f"/projects/{project.id}/publications"
    assert publication_alerts(session, "autre") == []


def read_metrics(session, rows=None, error=None):  # noqa: F811
    zernio = MagicMock(is_configured=True, get_post_metrics=AsyncMock(return_value=rows, side_effect=error))
    with patch.object(post_metrics, "client_for_user", return_value=zernio):
        asyncio.run(post_metrics.refresh_metrics(session, NOW))


def test_numbers_are_kept_when_a_later_reading_fails(client, session, project):  # noqa: F811
    video = VideoVersion(project_id=project.id, version=1, status="READY", video_url="http://s/v.mp4", bucket_name="internal")
    session.add(video)
    session.commit()
    add_post(session, project, "published", published_at=NOW, video_version_id=video.id)
    read_metrics(session, rows=[
        {"postId": "z1", "platform": "linkedin", "metrics": {"views": 999}},
        {"postId": "z1", "platform": "tiktok", "metrics": {"views": 1200, "likes": 0, "shares": None}},
    ])
    read_metrics(session, error=ZernioAPIError("x", status_code=500))
    shown = client.get(f"/publications/project/{project.id}").json()[0]["metrics"]
    assert (shown["views"], shown["likes"], shown["shares"]) == (1200, 0, None)
    (item,) = client.get("/monitor/videos").json()
    assert item["metrics"]["views"] == 1200


def test_pending_numbers_are_unknown_not_zero(client, session, project):  # noqa: F811
    add_post(session, project, "published", published_at=NOW)
    read_metrics(session, rows=[{"postId": "z1", "platform": "tiktok", "metrics": {"views": None}}])
    shown = client.get(f"/publications/project/{project.id}").json()[0]["metrics"]
    assert shown["views"] is None and "pas encore" in shown["note"]


def test_facebook_keeps_likes_when_views_are_refused():
    def get(url, params, **_):
        if params["fields"].startswith("views"):
            return SimpleNamespace(ok=False)
        return SimpleNamespace(ok=True, json=lambda: {
            "likes": {"summary": {"total_count": 7}}, "comments": {"summary": {"total_count": 2}},
        })

    with patch.object(post_metrics.requests, "get", side_effect=get):
        assert post_metrics._read_facebook("https://g", "t", ["f1"]) == {"f1": {"views": None, "likes": 7, "comments": 2}}


def test_youtube_hidden_likes_stay_unknown():
    answer = MagicMock(json=lambda: {"items": [{"id": "y1", "statistics": {"viewCount": "31"}}]})
    with patch.object(post_metrics.requests, "get", return_value=answer):
        assert post_metrics._read_youtube("https://y", "t", ["y1"]) == {"y1": {"views": 31, "likes": None, "comments": None}}


def test_deleting_a_post_removes_its_numbers(session, project):  # noqa: F811
    post = add_post(session, project, "published", published_at=NOW)
    read_metrics(session, rows=[])
    session.delete(post)
    session.commit()
    assert session.query(SocialPostMetrics).count() == 0
