"""Non-régression des anomalies corrigées dans l'API, à travers de vraies requêtes HTTP."""

from io import BytesIO
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api import deps
from app.core import db as core_db
from app.core import security
from app.main import app
from app.models.base import Base
from app.models.company_branding import CompanyBranding
from app.models.enums import VideoStatus
from app.models.pipeline import PipelineBatch, PipelineRow, PipelineStatus
from app.models.project import Project
from app.models.script_version import ScriptVersion
from app.models.social_oauth import SocialPost
from app.models.user import User
from app.models.video_version import VideoVersion
from app.services.source_analyzer import normalize_category

PASSWORD = "MotDePasse123!"


@pytest.fixture()
def session():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )

    # SQLite ignore les clés étrangères par défaut, contrairement à MySQL.
    @event.listens_for(engine, "connect")
    def enforce_foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine)()
    yield db
    db.close()


@pytest.fixture()
def user(session):
    account = User(
        email="alice@example.com", name="Alice", hashed_password=security.get_password_hash(PASSWORD)
    )
    session.add(account)
    session.commit()
    return account


@pytest.fixture()
def client(session, user):
    overrides = {
        core_db.get_db: lambda: session,
        deps.get_db: lambda: session,
        deps.get_current_user: lambda: user,
        deps.get_current_active_user: lambda: user,
    }
    # D'autres modules de tests posent les leurs à l'import : on les leur rend.
    previous = dict(app.dependency_overrides)
    app.dependency_overrides.update(overrides)
    yield TestClient(app)
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous)


def make_project(session, owner, **fields):
    project = Project(name="Projet", platforms=["TIKTOK"], user_id=owner.id, **fields)
    session.add(project)
    session.commit()
    return project


def make_pipeline_video(session, project, *, step="simulated"):
    batch = PipelineBatch(user_id=project.user_id, filename="lot.xlsx", total_rows=1)
    session.add(batch)
    session.flush()
    row = PipelineRow(
        batch_id=batch.id, user_id=project.user_id, project_id=project.id, row_number=1,
        id_video="VID-1", type_publication="video", plateforme_cible="tiktok",
        status=PipelineStatus.PUBLISHED, current_step=step, video_url="http://stockage/v.mp4",
    )
    session.add(row)
    session.flush()
    video = VideoVersion(
        project_id=project.id, version=1, status=VideoStatus.READY, video_url=row.video_url,
        bucket_name="internal", metadata_json={"pipeline_row_id": row.id},
    )
    session.add(video)
    session.commit()
    return row, video


class TestAccount:
    def test_name_is_saved(self, client, session, user):
        assert client.patch("/users/me", json={"name": "  Alice M. "}).json()["name"] == "Alice M."
        session.refresh(user)
        assert user.name == "Alice M."

    def test_email_and_role_cannot_be_changed(self, client, session, user):
        client.patch("/users/me", json={"name": "Alice", "role": "admin", "email": "x@example.com"})
        session.refresh(user)
        assert (user.role, user.email) == ("user", "alice@example.com")

    def test_empty_name_is_refused(self, client):
        assert client.patch("/users/me", json={"name": " "}).status_code == 422


class TestSimulatedVideo:
    def test_is_ready_but_not_published(self, client, session, user):
        make_pipeline_video(session, make_project(session, user))

        item, = client.get("/monitor/videos").json()
        stats = client.get("/monitor/stats").json()

        assert (item["status"], item["publication_status"]) == ("READY", "NOT_PUBLISHED")
        assert (stats["videosGenerated"], stats["mediaPublished"]) == (1, 0)

    def test_published_row_counts_once(self, client, session, user):
        project = make_project(session, user)
        _, video = make_pipeline_video(session, project, step="published")
        session.add(SocialPost(
            user_id=user.id, video_version_id=video.id, provider_name="tiktok_zernio", status="published"
        ))
        session.commit()

        assert client.get("/monitor/stats").json()["mediaPublished"] == 1

    def test_version_stream_uses_the_pipeline_file(self, client, session, user):
        row, video = make_pipeline_video(session, make_project(session, user))
        token = security.create_access_token({"sub": user.email})

        with patch(
            "app.api.v1.endpoints.pipeline.stream_pipeline_video", return_value={"row": row.id}
        ):
            response = client.get(f"/videos/{video.id}/stream", params={"token": token})

        assert response.json() == {"row": row.id}


class TestDeletion:
    def test_project_with_a_produced_and_published_video(self, client, session, user):
        project = make_project(session, user)
        row, video = make_pipeline_video(session, project)
        session.add(SocialPost(
            user_id=user.id, video_version_id=video.id, provider_name="tiktok", status="failed"
        ))
        session.commit()

        assert client.delete(f"/projects/{project.id}").status_code == 200

        session.refresh(row)
        assert row.project_id is None
        assert session.query(Project).count() == 0

    def test_video_keeps_its_publication_history(self, client, session, user):
        project = make_project(session, user)
        _, video = make_pipeline_video(session, project)
        session.add(SocialPost(
            user_id=user.id, video_version_id=video.id, provider_name="tiktok", status="published"
        ))
        session.commit()

        assert client.delete(f"/videos/{video.id}").status_code == 200

        post, = client.get(f"/publications/project/{project.id}").json()
        assert post["status"] == "published"


class TestOwnership:
    @pytest.fixture()
    def foreign_project(self, session):
        other = User(email="bob@example.com", name="Bob", hashed_password="x")
        session.add(other)
        session.commit()
        project = make_project(session, other)
        session.add(ScriptVersion(project_id=project.id, version=1, content='{"scenes": []}'))
        session.commit()
        return project

    @pytest.mark.parametrize("path", [
        "/projects/{id}/script", "/publications/project/{id}", "/projects/{id}",
    ])
    def test_other_users_data_stays_hidden(self, client, foreign_project, path):
        assert client.get(path.format(id=foreign_project.id)).status_code in {403, 404}

    def test_service_keys_need_an_account(self):
        assert TestClient(app).get("/external-services/services").status_code == 401

    def test_logs_need_an_account(self):
        assert TestClient(app).get("/monitor/logs").status_code == 401

    def test_service_value_cannot_add_env_lines(self, client):
        response = client.post(
            "/external-services/services/gemini/configure", json={"api_key": "abc\nSECRET_KEY=x"}
        )
        assert response.status_code == 422


class TestBranding:
    @pytest.fixture(autouse=True)
    def storage(self):
        def entry(user_id, key, filename):
            return {"id": f"{filename}-id", "url": f"http://stockage/{filename}", "name": filename, "system_key": key}

        with patch("app.services.branding_seed._upload_default_logo", side_effect=entry), \
                patch("app.services.branding_seed._upload_default_background", side_effect=entry), \
                patch("app.services.branding_seed._ensure_public_logo_policy"):
            yield

    def test_emptied_contact_and_plain_background_survive_a_reload(self, client):
        client.put("/branding/", json={"secondary_phone": ""})
        client.put("/branding/default-background", json={"format": "portrait", "background_id": None})

        saved = client.get("/branding/").json()

        assert saved["secondary_phone"] == ""
        assert saved["default_backgrounds"]["portrait"] is None
        assert saved["default_backgrounds"]["square"]

    def test_preview_has_the_video_proportions(self, client, session, user):
        with patch(
            "app.services.video_composer.VideoComposer._load_image",
            return_value=Image.new("RGBA", (300, 200), "red"),
        ):
            for name, ratio in {"portrait": 9 / 16, "square": 1, "landscape": 16 / 9}.items():
                response = client.post(f"/branding/preview/{name}", json={"tagline": "Brouillon"})
                image = Image.open(BytesIO(response.content))
                assert image.width / image.height == pytest.approx(ratio, abs=0.01)

        # Un aperçu ne doit rien enregistrer.
        assert session.query(CompanyBranding).one().tagline != "Brouillon"


class TestSources:
    def test_upload_refuses_other_file_types(self, client, session, user):
        project = make_project(session, user)
        response = client.post(
            "/source-documents/upload",
            data={"project_id": project.id},
            files={"file": ("../../etc/notes.exe", b"x", "application/octet-stream")},
        )
        assert response.status_code == 415

    @pytest.mark.parametrize("category", [None, "", "inconnue"])
    def test_unknown_category_falls_back(self, category):
        assert normalize_category(category) == normalize_category(None)


def test_export_accepts_accents_in_the_name(client, session, user):
    project = make_project(session, user)
    project.name = "Témoignage client été"
    session.commit()

    response = client.get(f"/projects/{project.id}/export")

    assert response.status_code == 200
    assert "filename*=UTF-8''" in response.headers["content-disposition"]
