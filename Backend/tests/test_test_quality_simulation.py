"""Une vidéo de qualité Test n'est jamais envoyée : sa publication est toujours simulée."""

import asyncio
from unittest.mock import patch

import pytest

from app.models.pipeline import PipelineBatch, PipelineRow, PipelineStatus
from app.models.social_oauth import SocialPost
from app.services.pipeline_publication_service import PipelinePublicationService
from app.services.video_validation import is_test_video
from tests.test_app_regressions import client, session, user  # noqa: F401 (fixtures)
from tests.test_sending_switch import networks, run_due, schedule, set_sending, video  # noqa: F401 (fixtures)


def file_is(fps, short_side):
    return patch("app.services.video_validation._open_and_read", return_value=(fps, short_side))


@pytest.mark.parametrize("fps, short_side, expected", [
    (10.0, 270, True), (30.0, 540, True), (15.0, 720, True), (30.0, 720, False), (24.0, 810, False), (30.0, 1080, False),
])
def test_the_file_decides_not_the_current_setting(fps, short_side, expected):
    with file_is(fps, short_side):
        assert is_test_video("videos/a.mp4", object()) is expected


def test_unreadable_file_is_left_to_the_network_checks():
    with patch("app.services.video_validation._open_and_read", return_value=None):
        assert is_test_video("videos/a.mp4", object()) is False


@pytest.mark.parametrize("platform", ["tiktok", "linkedin", "facebook", "youtube"])
@pytest.mark.parametrize("later", [False, True])
def test_confirmed_real_request_becomes_a_simulation(client, session, user, video, networks, platform, later):  # noqa: F811
    set_sending(session, user, True)
    body = {
        "video_version_id": str(video.id), "platforms": [platform], "title": "T", "description": "D",
        "publication_mode": "REAL", "real_publication_confirmed": True, "schedule_mode": "NOW",
    }
    if later:
        body |= {"schedule_mode": "LATER", "scheduled_at": "2099-01-01T10:00:00Z"}
    with file_is(10.0, 270):
        response = client.post("/social/publish", json=body)
    assert response.status_code == 200, response.text
    assert response.json()["publication_mode"] == "SIMULATION"
    assert "qualité Test" in response.json()["message"]
    assert networks == []
    [post] = session.query(SocialPost).all()
    assert post.status == "simulated"
    assert "qualité Test" in post.error_message


@pytest.mark.parametrize("platform", ["tiktok", "facebook"])
def test_post_scheduled_by_an_older_version_is_simulated_when_due(client, session, user, video, networks, platform):  # noqa: F811
    set_sending(session, user, True)
    schedule(client, video, platform)
    with file_is(10.0, 270):
        run_due(session)
    run_due(session)
    assert networks == []
    assert session.query(SocialPost).one().status == "simulated"


@pytest.mark.parametrize("short_side, sent, status", [(270, [], "simulated"), (720, ["facebook"], "published")])
def test_excel_batch_allowed_to_publish(session, user, video, networks, short_side, sent, status):  # noqa: F811
    set_sending(session, user, True)
    batch = PipelineBatch(user_id=user.id, filename="lot.xlsx", total_rows=1)
    session.add(batch)
    session.flush()
    row = PipelineRow(batch_id=batch.id, user_id=user.id, project_id=video.project_id, row_number=1,
                      type_publication="video", plateforme_cible="Facebook", status=PipelineStatus.COMPOSING)
    session.add(row)
    session.commit()
    with file_is(30.0, short_side):
        result = asyncio.run(PipelinePublicationService().publish_pipeline_row(
            pipeline_row=row, video_version=video, db=session,
            publication_mode="REAL_ALLOWED", real_publication_confirmed=True,
        ))
    assert networks == sent
    assert result.status == status


@pytest.mark.parametrize("short_side, expected", [(270, True), (720, False)])
def test_publication_page_is_told(client, video, short_side, expected):  # noqa: F811
    with file_is(30.0, short_side):
        draft = client.get("/social/publication-draft", params={"project_id": video.project_id})
    assert draft.status_code == 200, draft.text
    assert draft.json()["simulation_only"] is expected
