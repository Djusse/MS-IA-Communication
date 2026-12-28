"""Relevé des résultats de chaque publication : vues, mentions J'aime, commentaires.

TikTok et LinkedIn passent par Zernio, YouTube et Facebook par le compte relié
directement. Un réseau en panne n'empêche pas de relever les autres, et les
derniers chiffres connus restent affichés.
"""

from __future__ import annotations

import asyncio
import logging
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Any, Iterable, Mapping, Optional

import requests
from sqlalchemy.orm import Session

from app.models.social_metrics import SocialPostMetrics
from app.models.social_oauth import SocialPost
from app.services.zernio_accounts import client_for_user, explain
from app.services.zernio_client import ZernioAPIError, ZernioConfigurationError
from app.services.zernio_tracking import ZERNIO_PROVIDERS

logger = logging.getLogger(__name__)

# Une vidéo ancienne ne bouge presque plus : inutile de l'interroger sans fin.
FOLLOWED_FOR = timedelta(days=90)
FIELDS = ("views", "impressions", "likes", "comments", "shares")
NOT_READY = "Le réseau n'a pas encore fourni les chiffres."
UNAVAILABLE = "Les résultats n'ont pas pu être lus sur ce réseau."

Numbers = Mapping[str, Optional[int]]


def _number(value: Any) -> Optional[int]:
    return None if value is None else int(value)


def _chunks(items: list, size: int) -> Iterable[list]:
    return (items[start:start + size] for start in range(0, len(items), size))


async def refresh_metrics(db: Session, now: Optional[datetime] = None) -> int:
    """Relève les résultats des publications récentes ; renvoie le nombre mis à jour."""
    now = now or datetime.utcnow()
    groups: dict[tuple[str, str], list[SocialPost]] = defaultdict(list)
    for post in db.query(SocialPost).filter(
        SocialPost.status == "published",
        SocialPost.published_at >= now - FOLLOWED_FOR,
        SocialPost.post_id.isnot(None),
        SocialPost.provider_name.in_((*ZERNIO_PROVIDERS, "youtube", "facebook")),
    ):
        groups[(post.user_id, post.provider_name)].append(post)

    updated = 0
    for (user_id, provider), posts in groups.items():
        note = NOT_READY
        found: dict[str, Numbers] = {}
        try:
            if provider in ZERNIO_PROVIDERS:
                found = await _read_zernio(db, user_id, provider, posts)
            else:
                found = await _read_direct(db, user_id, provider, posts)
        except ZernioAPIError as exc:
            note = explain(exc)
            logger.warning("Résultats %s non lus : %s", provider, exc)
        except Exception as exc:  # noqa: BLE001 — un réseau ne doit pas bloquer les autres
            note = UNAVAILABLE
            logger.warning("Résultats %s non lus : %s", provider, type(exc).__name__)
        for post in posts:
            numbers = found.get(post.post_id)
            line = db.get(SocialPostMetrics, post.id)
            if line is None:
                line = SocialPostMetrics(post_id=post.id)
                db.add(line)
            if numbers is None:
                line.note = note
                continue
            for field in FIELDS:
                setattr(line, field, numbers.get(field))
            line.note = None
            line.synced_at = now
            updated += 1
        db.commit()
    return updated


async def _read_zernio(
    db: Session, user_id: str, provider: str, posts: list[SocialPost]
) -> dict[str, Numbers]:
    client = client_for_user(db, user_id)
    if not client.is_configured:
        raise ZernioConfigurationError("clé Zernio absente")
    platform = provider.removesuffix("_zernio")
    found: dict[str, Numbers] = {}
    for batch in _chunks(posts, 100):
        for row in await client.get_post_metrics([post.post_id for post in batch]):
            metrics = row.get("metrics") or {}
            if row.get("platform") == platform and any(
                metrics.get(field) is not None for field in FIELDS
            ):
                found[str(row.get("postId"))] = {
                    field: _number(metrics.get(field)) for field in FIELDS
                }
    return found


async def _read_direct(
    db: Session, user_id: str, provider: str, posts: list[SocialPost]
) -> dict[str, Numbers]:
    from app.services.oauth_service import oauth_manager
    from app.services.social_publishing import social_publishing_manager

    connection = oauth_manager.get_publishable_connection(user_id, provider, db=db)
    if not connection:
        raise RuntimeError("compte non relié")
    publisher = social_publishing_manager.get_publisher(provider)
    token = await publisher.get_access_token(connection, db)
    ids = [post.post_id for post in posts]
    if provider == "youtube":
        return await asyncio.to_thread(_read_youtube, publisher.API_URL, token, ids)
    return await asyncio.to_thread(_read_facebook, publisher.connector.base_url, token, ids)


def _read_youtube(api_url: str, token: str, ids: list[str]) -> dict[str, Numbers]:
    found: dict[str, Numbers] = {}
    for batch in _chunks(ids, 50):
        response = requests.get(
            f"{api_url}/videos",
            params={"part": "statistics", "id": ",".join(batch)},
            headers={"Authorization": f"Bearer {token}"},
            timeout=15,
        )
        response.raise_for_status()
        for item in response.json().get("items", []):
            statistics = item.get("statistics") or {}
            # Le propriétaire peut masquer les mentions J'aime : la clé manque alors.
            found[item["id"]] = {
                "views": _number(statistics.get("viewCount")),
                "likes": _number(statistics.get("likeCount")),
                "comments": _number(statistics.get("commentCount")),
            }
    return found


def _read_facebook(base_url: str, token: str, ids: list[str]) -> dict[str, Numbers]:
    found: dict[str, Numbers] = {}
    counters = "likes.summary(true).limit(0),comments.summary(true).limit(0)"
    for post_id in ids:
        # Les vues ne sont pas ouvertes à toutes les applications Facebook : si elles
        # sont refusées, on garde au moins les mentions J'aime et les commentaires.
        for fields in (f"views,{counters}", counters):
            response = requests.get(
                f"{base_url}/{post_id}",
                params={"fields": fields},
                headers={"Authorization": f"Bearer {token}"},
                timeout=15,
            )
            if response.ok:
                data = response.json()
                found[post_id] = {
                    "views": _number(data.get("views")),
                    "likes": _total(data.get("likes")),
                    "comments": _total(data.get("comments")),
                }
                break
    if ids and not found:
        raise RuntimeError("aucune publication lisible")
    return found


def _total(edge: Any) -> Optional[int]:
    summary = edge.get("summary") if isinstance(edge, Mapping) else None
    return _number(summary.get("total_count")) if isinstance(summary, Mapping) else None


def as_dict(line: Optional[SocialPostMetrics]) -> Optional[dict[str, Any]]:
    if line is None:
        return None
    return {**{field: getattr(line, field) for field in FIELDS}, "note": line.note, "synced_at": line.synced_at}


def total(lines: Iterable[SocialPostMetrics]) -> Optional[dict[str, Any]]:
    """Additionne les résultats d'un même contenu envoyé sur plusieurs réseaux."""
    lines = [line for line in lines if line.synced_at]
    if not lines:
        return None
    result: dict[str, Any] = {}
    for field in FIELDS:
        values = [getattr(line, field) for line in lines if getattr(line, field) is not None]
        result[field] = sum(values) if values else None
    return {**result, "note": None, "synced_at": max(line.synced_at for line in lines)}
