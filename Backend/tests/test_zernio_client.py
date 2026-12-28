"""Tests unitaires du client Zernio et du chemin TikTok en simulation."""

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from app.services.pipeline_publication_service import PipelinePublicationService
from app.services.oauth_service import oauth_manager
from app.services.social_publishing import social_publishing_manager
from app.services.zernio_client import ZernioAPIError, ZernioClient


class FakeQuery:
    def __init__(self, value=None):
        self.value = value

    def filter(self, *args, **kwargs):
        return self

    def order_by(self, *args, **kwargs):
        return self

    def first(self):
        return self.value


class FakeDb:
    def __init__(self, existing=None):
        self.existing = existing
        self.added = []
        self.commit_count = 0

    def query(self, _model):
        return FakeQuery(self.existing)

    def add(self, item):
        self.added.append(item)

    def commit(self):
        self.commit_count += 1

    def refresh(self, _item):
        return None


def test_get_tiktok_connect_url_rejects_response_without_auth_url():
    async def run_test():
        client = ZernioClient(api_key="test-key")
        client._request = AsyncMock(return_value=(200, {"profileId": "profile-42"}))

        with pytest.raises(ZernioAPIError, match="authUrl"):
            await client.get_connect_url("tiktok", profile_id="profile-42")

    asyncio.run(run_test())


def test_build_tiktok_post_payload_requires_directly_downloadable_https_url():
    with pytest.raises(ValueError, match="URL vidéo HTTPS"):
        ZernioClient.build_tiktok_post_payload(
            account_id="account-42",
            video_url="http://localhost:8000/videos/42.mp4",
            caption="Test",
        )


def test_get_post_status_rejects_missing_post_id():
    async def run_test():
        client = ZernioClient(api_key="test-key")

        with pytest.raises(ValueError, match="post_id Zernio obligatoire"):
            await client.get_post_status(post_id=" ")

        client._request.assert_not_awaited() if isinstance(client._request, AsyncMock) else None

    asyncio.run(run_test())


def test_pipeline_tiktok_simulation_ne_lit_pas_la_configuration_zernio():
    async def run_test():
        service = PipelinePublicationService()
        db = FakeDb()
        row = SimpleNamespace(
            id="row-1",
            user_id="user-1",
            project_id="project-1",
            id_video="video-1",
            plateforme_cible="tiktok",
            caption="Une légende",
            script="Un script",
        )
        video = SimpleNamespace(
            id=42,
            uuid="video-uuid-42",
            project_id="project-1",
            video_url="internal://video-42.mp4",
        )

        with patch(
            "app.services.zernio_client.zernio_client.get_tiktok_creator_info",
            new=AsyncMock(side_effect=AssertionError("Zernio ne doit pas être appelé en simulation")),
        ), patch(
            "app.services.zernio_client.zernio_client.dry_run_post",
            new=AsyncMock(side_effect=AssertionError("dryRun externe interdit en simulation")),
        ), patch(
            "app.services.zernio_client.zernio_client.create_tiktok_post",
            new=AsyncMock(side_effect=AssertionError("publication externe interdite en simulation")),
        ):
            result = await service.publish_pipeline_row(
                pipeline_row=row,
                video_version=video,
                db=db,
                publication_mode="SIMULATION",
                real_publication_confirmed=False,
            )

        assert result.provider == "tiktok_zernio"
        assert result.mode == "SIMULATION"
        assert result.external_call is False
        assert result.status == "simulated"
        assert db.added[0].error_message == "Simulation locale Zernio : aucun appel externe effectué."

    asyncio.run(run_test())


def test_linkedin_direct_is_not_registered_as_connectable_or_publishable():
    assert "linkedin" not in oauth_manager.providers
    assert "linkedin" not in social_publishing_manager.publishers
