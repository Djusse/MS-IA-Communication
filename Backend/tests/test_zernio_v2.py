"""Client Zernio face à un faux serveur qui répond comme l'API v2."""

import asyncio
import json
from functools import partial
from unittest.mock import patch

import httpx
import pytest

from app.services import zernio_accounts
from app.services.zernio_client import ZernioAPIError, ZernioClient, current_base_url

VIDEO = "https://cdn.example/v.mp4"
RealClient = httpx.AsyncClient


def error(status, code, message="Refused", retryable=False, details=None, headers=None):
    body = {"code": code, "type": "invalid_request_error", "message": message, "param": None,
            "issues": [], "requestId": "r1", "retryable": retryable, "docUrl": "https://docs"}
    if details:
        body["details"] = details
    return httpx.Response(status, json={"error": body}, headers=headers)


def leg(platform="tiktok", status="processing", **fields):
    return {"id": "l1", "accountId": "a1", "platform": platform, "status": status, "publishedAt": None,
            "platformPostUrl": None, "error": None, "deferral": None, **fields}


def post(*legs, status="publishing"):
    return {"id": "z1", "status": status, "platforms": list(legs)}


VALID = {"valid": True, "issues": [], "destinations": [{"platform": "tiktok", "tiktokDirectPost": {"canPublish": True}}]}


@pytest.fixture
def server():
    """``server(*réponses)`` joue les réponses dans l'ordre et garde les requêtes."""
    requests, answers = [], []

    def handler(request):
        requests.append(request)
        answer = answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer if isinstance(answer, httpx.Response) else httpx.Response(200, json=answer)

    def play(*responses):
        answers.extend(responses)
        return requests

    fake = partial(RealClient, transport=httpx.MockTransport(handler))
    with (
        patch("app.services.zernio_client.httpx.AsyncClient", fake),
        patch.object(ZernioClient, "RETRY_DELAYS_SECONDS", (0, 0)),
    ):
        yield play


def client():
    return ZernioClient(api_key="k", base_url="https://api.zernio.com/v2")


def body(request):
    return json.loads(request.content)


def create_tiktok():
    return asyncio.run(client().create_tiktok_post(
        account_id="a1", video_url=VIDEO, caption="Légende", title="Titre", is_aigc=True
    ))


def test_old_settings_file_still_reaches_the_new_api():
    for old in ("https://zernio.com/api/v1", "https://zernio.com/api/v1/", "https://www.zernio.com/api/v1"):
        assert current_base_url(old) == "https://api.zernio.com/v2"
    assert current_base_url("https://api.zernio.com/v2") == "https://api.zernio.com/v2"


def test_connection_opens_with_zernio_own_page_picker(server):
    sent = server(httpx.Response(201, json={"id": "c1", "authUrl": "https://login"}))
    url = asyncio.run(client().get_connect_url(
        "linkedin", profile_id=" p1 ", redirect_uri="https://app/auth/callback"
    ))
    assert url == "https://login"
    assert (sent[0].method, sent[0].url.path) == ("POST", "/v2/connections")
    assert body(sent[0]) == {
        "platform": "linkedin", "profileId": "p1", "redirectUrl": "https://app/auth/callback",
        "hostedSelection": True, "singleSelection": True,
    }


def test_lists_follow_the_cursor(server):
    sent = server(
        {"data": [{"id": "1"}], "pagination": {"nextCursor": "n", "hasMore": True}},
        {"data": [{"id": "2"}], "pagination": {"nextCursor": None, "hasMore": False}},
    )
    assert [item["id"] for item in asyncio.run(client().list_accounts())] == ["1", "2"]
    assert sent[1].url.params["cursor"] == "n"


def test_only_company_pages_are_offered_even_when_refresh_is_refused(server):
    server(
        error(429, "rate_limited"),
        {"data": [{"id": "personal", "kind": "member", "name": "Moi"},
                  {"id": "42", "kind": "organization", "name": "Page", "urn": None}],
         "pagination": {"nextCursor": None}},
    )
    pages = asyncio.run(client().get_linkedin_organizations(account_id="a1"))
    assert [zernio_accounts.organization_urn(page) for page in pages] == ["urn:li:organization:42"]


def test_tiktok_post_uses_only_fields_known_to_v2(server):
    sent = server(httpx.Response(202, json=post(leg())))
    result = create_tiktok()
    assert (result.post_id, result.status, result.post_url) == ("z1", "processing", None)
    assert sent[0].url.path == "/v2/posts" and sent[0].headers["Idempotency-Key"]
    assert body(sent[0]) == {
        "title": "Titre", "content": "Légende", "publishNow": True,
        "mediaItems": [{"type": "video", "url": VIDEO, "mimeType": "video/mp4"}],
        "platforms": [{"platform": "tiktok", "accountId": "a1", "platformOptions": {
            "privacyLevel": "PUBLIC_TO_EVERYONE", "allowComment": True, "allowDuet": True, "allowStitch": True,
            "contentPreviewConfirmed": True, "expressConsentGiven": True, "videoMadeWithAi": True,
        }}],
    }


def test_linkedin_text_has_no_media_and_targets_the_page(server):
    sent = server(httpx.Response(202, json=post(leg("linkedin"))))
    asyncio.run(client().create_linkedin_post(
        account_id="a1", organization_urn="urn:li:organization:42", content="Message"
    ))
    assert body(sent[0]) == {"content": "Message", "publishNow": True, "platforms": [
        {"platform": "linkedin", "accountId": "a1", "platformOptions": {"organizationUrn": "urn:li:organization:42"}},
    ]}


def test_lost_answer_is_resent_with_the_same_key(server):
    sent = server(
        httpx.ReadTimeout("t"), error(409, "idempotency_conflict", headers={"Retry-After": "0"}),
        httpx.Response(202, json=post(leg())),
    )
    assert create_tiktok().post_id == "z1"
    assert len({request.headers["Idempotency-Key"] for request in sent}) == 1 and len(sent) == 3


def test_refusal_is_not_resent_and_silence_warns_of_a_possible_publication(server):
    sent = server(error(400, "invalid_field_value", "Bad media"))
    with pytest.raises(ZernioAPIError, match="Bad media"):
        create_tiktok()
    assert len(sent) == 1
    server(*[httpx.ReadTimeout("t")] * 3)
    with pytest.raises(ZernioAPIError, match="a pu partir"):
        create_tiktok()


def test_two_publications_never_share_a_key(server):
    sent = server(httpx.Response(202, json=post(leg())), httpx.Response(202, json=post(leg())))
    create_tiktok()
    create_tiktok()
    assert sent[0].headers["Idempotency-Key"] != sent[1].headers["Idempotency-Key"]


@pytest.mark.parametrize("report, message", [
    ({"valid": False, "destinations": [], "issues": [
        {"severity": "warning", "message": "Trop long"}, {"severity": "error", "message": "Vidéo illisible"},
    ]}, "Vidéo illisible$"),
    ({"valid": True, "issues": [], "destinations": [
        {"platform": "tiktok", "tiktokDirectPost": {"canPublish": False, "reason": "Limite atteinte"}},
    ]}, "Limite atteinte"),
])
def test_check_reads_the_report_not_just_http_200(server, report, message):
    sent = server(report)
    with pytest.raises(ZernioAPIError, match=message):
        asyncio.run(client().dry_run_post(account_id="a1", video_url=VIDEO, caption="x"))
    assert sent[0].url.path == "/v2/posts/validations"


def test_check_accepts_a_valid_post(server):
    server(VALID)
    assert asyncio.run(client().dry_run_post(account_id="a1", video_url=VIDEO, caption="x"))["valid"]


def test_status_reads_the_requested_network(server):
    online = leg("linkedin", "published", platformPostUrl="https://l/1", publishedAt="2026-12-28T10:00:00Z")
    failed = leg("tiktok", "failed", platformPostUrl="https://t/1", error={"message": "spam_risk"})
    held = leg("tiktok", "pending", hold={"reason": "account_inactive"})
    server(post(failed, online), post(failed, online), post(held))
    status = lambda network: asyncio.run(client().get_post_status(post_id="z1", platform=network))  # noqa: E731
    linkedin, tiktok, waiting = status("linkedin"), status("tiktok"), status("tiktok")
    assert (linkedin.status, linkedin.post_url, linkedin.error) == ("published", "https://l/1", None)
    assert (tiktok.status, tiktok.post_url, tiktok.error) == ("failed", None, "spam_risk")
    assert waiting.status == "pending" and "Reconnectez" in waiting.error


@pytest.mark.parametrize("response, expected", [
    (error(401, "invalid_credentials"), "refuse cette clé"),
    (error(401, "reconnect_required"), "Reconnectez-le"),
    (error(401, "platform_api_error", "TikTok said no"), "TikTok said no"),
    (error(402, "payment_required", details={"reason": "free_tier_exceeded"}), "forfait gratuit"),
    (error(402, "payment_required"), "abonnement"),
    (error(403, "account_read_only", "Read only"), "Read only"),
])
def test_errors_are_explained_from_their_code(server, response, expected):
    server(response)
    with pytest.raises(ZernioAPIError) as caught:
        asyncio.run(client().list_profiles())
    assert expected in zernio_accounts.explain(caught.value)


def test_a_passing_tiktok_limit_blocks_the_sending_but_not_the_account():
    limits = {"platform": "tiktok", "canPostMore": False, "privacyLevels": [{"value": "PUBLIC_TO_EVERYONE"}]}
    ZernioClient.validate_public_tiktok_capabilities(limits)
    with pytest.raises(ZernioAPIError, match="momentanément"):
        ZernioClient.validate_public_tiktok_capabilities(limits, publishing_now=True)
    with pytest.raises(ZernioAPIError, match="visibilité publique"):
        ZernioClient.validate_public_tiktok_capabilities({"privacyLevels": [{"value": "SELF_ONLY"}]})
