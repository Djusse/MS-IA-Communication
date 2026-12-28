"""Réglage « Envoi sur les réseaux » : désactivé, rien ne part, même déjà programmé."""

import asyncio
from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.models.enums import VideoStatus
from app.models.pipeline import PipelineBatch, PipelineRow, PipelineStatus
from app.models.project import Project, WorkflowStatus
from app.models.social_oauth import SocialOAuthConnection, SocialPost
from app.models.video_settings import VideoSettings
from app.models.video_version import VideoVersion
from app.models.zernio import ZernioTikTokConnection
from app.services import scheduler_service
from app.services.pipeline_publication_service import PipelinePublicationService
from app.services.social_publishing import social_publishing_manager
from tests.test_app_regressions import client, session, user  # noqa: F401 (fixtures)

SERVICE = "app.services.pipeline_publication_service"


@pytest.fixture()
def video(session, user):  # noqa: F811
    project = Project(name="P", platforms=["TIKTOK"], user_id=user.id, status=WorkflowStatus.VIDEO_READY)
    session.add(project)
    session.flush()
    version = VideoVersion(project_id=project.id, version=1, status=VideoStatus.READY,
                           video_url="http://stockage/v.mp4", provider="pipeline_v2", bucket_name="videos")
    session.add_all([
        version,
        ZernioTikTokConnection(user_id=user.id, profile_id="pro", account_id="acc", connection_status="CONNECTED"),
        SocialOAuthConnection(user_id=user.id, provider_name="facebook", provider_account_id="page",
                              access_token_cipher="x", connection_status="CONNECTED"),
    ])
    session.commit()
    return version


@pytest.fixture()
def networks():
    """Réseaux simulés : ``sent`` liste ce qui est réellement parti."""
    sent = []

    async def zernio_post(**_):
        sent.append("tiktok")
        return SimpleNamespace(status="processing", post_id="z1", post_url=None)

    async def facebook_post(connection, video_version, post_data, db):
        sent.append("facebook")
        return SocialPost(user_id=connection.user_id, video_version_id=video_version.id,
                          provider_name="facebook", status="published", post_id="f1",
                          post_url="https://facebook.com/f1")

    zernio = MagicMock(get_tiktok_creator_info=AsyncMock(return_value={}), dry_run_post=AsyncMock(),
                       create_tiktok_post=AsyncMock(side_effect=zernio_post))
    storage = MagicMock(get_verified_public_video_url=AsyncMock(return_value="https://cdn/v.mp4"))
    facebook = MagicMock(publish_video=AsyncMock(side_effect=facebook_post))
    with (
        patch(f"{SERVICE}.client_for_user", return_value=zernio),
        patch(f"{SERVICE}.storage_service", storage),
        patch(f"{SERVICE}.validate_tiktok_video_fps"),
        patch.object(social_publishing_manager, "get_publisher", return_value=facebook),
    ):
        yield sent


def set_sending(db, owner, enabled):
    settings = db.query(VideoSettings).filter_by(user_id=owner.id).first()
    if settings is None:
        settings = VideoSettings(user_id=owner.id)
        db.add(settings)
    settings.publication_mode = "REAL_ALLOWED" if enabled else "SIMULATION"
    db.commit()


def schedule(client, video, platform):  # noqa: F811
    response = client.post("/social/publish", json={
        "video_version_id": str(video.id), "platforms": [platform], "title": "T", "description": "D",
        "publication_mode": "REAL", "real_publication_confirmed": True, "schedule_mode": "LATER",
        "scheduled_at": (datetime.utcnow() + timedelta(hours=1)).isoformat() + "Z",
    })
    assert response.status_code == 200, response.text


def run_due(db, *, late=timedelta(minutes=1)):
    for post in db.query(SocialPost).filter_by(status="pending"):
        post.scheduled_at = datetime.utcnow() - late
    db.commit()
    with patch("app.core.db.SessionLocal", return_value=db), patch.object(db, "close"):
        asyncio.run(scheduler_service._publish_due_posts())


@pytest.mark.parametrize("platform, status", [("tiktok", "processing"), ("facebook", "published")])
def test_scheduled_post_waits_then_leaves_once(client, session, user, video, networks, platform, status):  # noqa: F811
    set_sending(session, user, True)
    schedule(client, video, platform)
    assert networks == []
    run_due(session)
    run_due(session)
    assert networks == [platform]
    [post] = session.query(SocialPost).all()
    assert post.status == status


@pytest.mark.parametrize("platform", ["tiktok", "facebook"])
def test_switching_off_stops_what_was_scheduled(client, session, user, video, networks, platform):  # noqa: F811
    set_sending(session, user, True)
    schedule(client, video, platform)
    set_sending(session, user, False)
    run_due(session)
    set_sending(session, user, True)
    run_due(session)
    assert networks == []
    [post] = session.query(SocialPost).all()
    assert post.status == "cancelled"
    assert "désactivé" in post.error_message
    assert video.status == VideoStatus.READY


def test_very_late_post_is_not_sent(client, session, user, video, networks):  # noqa: F811
    set_sending(session, user, True)
    schedule(client, video, "facebook")
    run_due(session, late=timedelta(days=3))
    assert networks == []
    assert session.query(SocialPost).one().status == "cancelled"


@pytest.mark.parametrize("enabled, sent, status", [(False, [], "simulated"), (True, ["facebook"], "published")])
def test_batch_prepared_while_enabled_follows_the_current_setting(
    session, user, video, networks, enabled, sent, status,  # noqa: F811
):
    set_sending(session, user, enabled)
    batch = PipelineBatch(user_id=user.id, filename="lot.xlsx", total_rows=1)
    session.add(batch)
    session.flush()
    row = PipelineRow(batch_id=batch.id, user_id=user.id, project_id=video.project_id, row_number=1,
                      type_publication="video", plateforme_cible="Facebook", status=PipelineStatus.COMPOSING)
    session.add(row)
    session.commit()
    result = asyncio.run(PipelinePublicationService().publish_pipeline_row(
        pipeline_row=row, video_version=video, db=session,
        publication_mode="REAL_ALLOWED", real_publication_confirmed=True,
    ))
    assert networks == sent
    assert (result.status, result.external_call) == (status, enabled)
    assert session.query(SocialPost).one().status == status


def test_linkedin_message_is_kept_when_sending_is_off(session, user):  # noqa: F811
    set_sending(session, user, False)
    result = asyncio.run(PipelinePublicationService().publish_linkedin_message(
        pipeline_row=SimpleNamespace(id="r", user_id=user.id, project_id=None), message="Bonjour", db=session,
        publication_mode="REAL_ALLOWED", real_publication_confirmed=True,
    ))
    assert (result.status, result.external_call) == ("simulated", False)
