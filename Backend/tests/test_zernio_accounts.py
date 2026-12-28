"""Connexion Zernio guidée : une clé, un clic par réseau, aucun identifiant à saisir."""

from unittest.mock import AsyncMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from cryptography.fernet import Fernet
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.api.deps import get_current_active_user
from app.api.v1.endpoints import zernio
from app.core.db import get_db
from app.models.base import Base
from app.models.user import User
from app.models.zernio import ZernioCredential
from app.services import zernio_accounts
from app.services.oauth_service import oauth_manager
from app.services.zernio_client import ZernioAPIError, ZernioClient

KEY = "sk_private_key_abcd"
PROFILES = [
    {"id": "p2", "name": "Autre"},
    {"id": "p1", "name": "Principal", "isDefault": True},
]
TIKTOK = {
    "id": "tt1", "platform": "tiktok", "profileId": "p1",
    "username": "megasoft", "displayName": "Megasoft",
}
LINKEDIN = {"id": "li1", "platform": "linkedin", "profileId": "p1", "displayName": "Delta"}
PAGES = [{"id": "1", "name": "Page A"}, {"urn": "urn:li:organization:2", "name": "Page B"}]


@pytest.fixture
def remote():
    """Zernio simulé : chaque test modifie seulement ce qui l'intéresse."""
    calls = {
        "list_profiles": AsyncMock(return_value=PROFILES),
        "list_accounts": AsyncMock(return_value=[TIKTOK, LINKEDIN]),
        "get_linkedin_organizations": AsyncMock(return_value=PAGES),
        "get_tiktok_creator_info": AsyncMock(
            return_value={"privacyLevels": [{"value": "PUBLIC_TO_EVERYONE"}]}
        ),
        "get_account_health": AsyncMock(return_value={"canPost": True}),
        "get_connect_url": AsyncMock(return_value="https://zernio.example/authorize"),
        "dry_run_linkedin_post": AsyncMock(return_value={}),
    }
    key = Fernet.generate_key()
    with patch.multiple(ZernioClient, **calls), patch.object(
        zernio_accounts.zernio_client, "api_key", None
    ), patch.multiple(oauth_manager, encryption_key=key, cipher_suite=Fernet(key)):
        yield calls


@pytest.fixture
def session():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine)()
    db.add(User(id="u1", email="a@example.com", hashed_password="x"))
    db.commit()
    yield db
    db.close()


@pytest.fixture
def api(remote, session):
    app = FastAPI()
    app.include_router(zernio.router, prefix="/z")
    app.dependency_overrides[get_db] = lambda: session
    app.dependency_overrides[get_current_active_user] = lambda: session.get(User, "u1")
    return TestClient(app)


def test_key_is_checked_encrypted_and_never_returned(api, session):
    response = api.put("/z/key", json={"api_key": f"  {KEY} "})
    body = response.json()
    assert response.status_code == 200
    assert body["key_source"] == "user" and body["key_hint"] == "abcd"
    assert body["profile_id"] == "p1"  # profil par défaut choisi tout seul
    assert KEY not in response.text
    stored = session.get(ZernioCredential, "u1")
    assert KEY not in stored.api_key_cipher
    assert zernio_accounts.client_for_user(session, "u1").api_key == KEY


def test_refused_key_is_not_saved_and_does_not_log_the_user_out(api, session, remote):
    remote["list_profiles"].side_effect = ZernioAPIError("Unauthorized", status_code=401)
    response = api.put("/z/key", json={"api_key": KEY})
    assert response.status_code == 502
    assert "refuse cette clé" in response.json()["detail"]
    assert session.get(ZernioCredential, "u1") is None


def test_tiktok_needs_a_single_call_after_authorization(api):
    api.put("/z/key", json={"api_key": KEY})
    body = api.post("/z/tiktok/attach", json={}).json()
    network = body["overview"]["networks"]["tiktok"]
    assert body["status"] == "connected"
    assert network["ready"] is True
    assert network["connection"]["detail"] == "@megasoft"
    assert api.get("/z/readiness").json()["networks"]["tiktok"]["ready"] is True


def test_private_only_tiktok_account_explains_why_it_is_not_ready(api, remote):
    remote["get_tiktok_creator_info"].return_value = {"privacyLevels": [{"value": "SELF_ONLY"}]}
    api.put("/z/key", json={"api_key": KEY})
    network = api.post("/z/tiktok/attach", json={}).json()["overview"]["networks"]["tiktok"]
    assert network["ready"] is False
    assert "visibilité publique" in network["reason"]


def test_linkedin_asks_for_the_page_only_when_there_are_several(api, remote):
    api.put("/z/key", json={"api_key": KEY})
    choice = api.post("/z/linkedin/attach", json={}).json()
    assert choice["status"] == "choose_page"
    assert [page["urn"] for page in choice["pages"]] == [
        "urn:li:organization:1", "urn:li:organization:2",
    ]
    done = api.post(
        "/z/linkedin/attach",
        json={"account_id": choice["account_id"], "organization_urn": "urn:li:organization:2"},
    ).json()
    assert done["overview"]["networks"]["linkedin"]["connection"]["name"] == "Page B"

    remote["get_linkedin_organizations"].return_value = PAGES[:1]
    assert api.post("/z/linkedin/attach", json={}).json()["status"] == "connected"


def test_several_accounts_are_offered_instead_of_guessed(api, remote):
    remote["list_accounts"].return_value = [TIKTOK, {**TIKTOK, "id": "tt2"}]
    api.put("/z/key", json={"api_key": KEY})
    body = api.post("/z/tiktok/attach", json={}).json()
    assert body["status"] == "choose_account"
    assert len(body["overview"]["networks"]["tiktok"]["available_accounts"]) == 2


def test_browser_returns_to_the_site_it_came_from(api, remote):
    api.put("/z/key", json={"api_key": KEY})
    url = "https://app.example.com/auth/callback"
    assert api.get("/z/tiktok/connect", params={"redirect_url": url}).status_code == 200
    assert remote["get_connect_url"].await_args.kwargs["redirect_uri"] == url
    for refused in ("https://evil.example/steal", "javascript:alert(1)"):
        response = api.get("/z/tiktok/connect", params={"redirect_url": refused})
        assert response.status_code == 422


def test_forgetting_the_key_disconnects_every_network(api):
    api.put("/z/key", json={"api_key": KEY})
    api.post("/z/tiktok/attach", json={})
    body = api.delete("/z/key").json()
    assert body["configured"] is False
    assert body["networks"]["tiktok"]["connection"] is None


def test_message_can_be_tested_without_publishing(api, remote):
    api.put("/z/key", json={"api_key": KEY})
    assert api.post("/z/linkedin/test", json={"content": "Bonjour"}).status_code == 404
    api.post("/z/linkedin/attach", json={"organization_urn": "urn:li:organization:1"})
    assert api.post("/z/linkedin/test", json={"content": "Bonjour"}).json() == {"success": True}
    remote["dry_run_linkedin_post"].assert_awaited_once()
