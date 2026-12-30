"""Calendrier des publications : voir, déplacer ou annuler un envoi programmé."""

from datetime import datetime, timedelta
from typing import Callable, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, NaiveDatetime
from sqlalchemy.orm import Session

from app.api.deps import get_current_active_user
from app.core.db import get_db
from app.models.user import User
from app.services import publication_schedule
from app.services.publication_schedule import Kind, ScheduleLocked, ScheduleNotFound

router = APIRouter()

MAX_RANGE = timedelta(days=62)


class ScheduleItem(BaseModel):
    """Un envoi du calendrier. ``date`` est à l'heure de l'application, sans fuseau."""
    id: str
    kind: Literal["row", "post"]
    title: str
    platform: str
    content_type: str
    date: datetime
    status: Literal["SCHEDULED", "PRODUCING", "PUBLISHING", "PUBLISHED", "SIMULATED", "CANCELLED", "FAILED"]
    ready: bool
    message: Optional[str] = None
    url: Optional[str] = None
    link: Optional[str] = None


class ScheduleChange(BaseModel):
    date: NaiveDatetime


class CancelledCount(BaseModel):
    cancelled: int


def _apply(change: Callable[[], Optional[int]]) -> Optional[int]:
    try:
        return change()
    except ScheduleNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ScheduleLocked as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/", response_model=List[ScheduleItem])
def list_schedule(
    start: NaiveDatetime = Query(...),
    end: NaiveDatetime = Query(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    if not start < end <= start + MAX_RANGE:
        raise HTTPException(status_code=422, detail="Période invalide.")
    return publication_schedule.calendar(db, str(current_user.id), start, end)


@router.post("/batch/{batch_id}/cancel", response_model=CancelledCount)
def cancel_campaign(
    batch_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    """Annule tous les envois encore programmés d'une campagne."""
    return {"cancelled": _apply(lambda: publication_schedule.cancel_batch(db, batch_id, str(current_user.id)))}


@router.patch("/{kind}/{item_id}", status_code=204)
def move(
    kind: Kind,
    item_id: str,
    payload: ScheduleChange,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    """Change la date d'un envoi, ou reprogramme un envoi annulé."""
    _apply(lambda: publication_schedule.reschedule(db, kind, item_id, str(current_user.id), payload.date))


@router.post("/{kind}/{item_id}/cancel", status_code=204)
def cancel(
    kind: Kind,
    item_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    _apply(lambda: publication_schedule.cancel(db, kind, item_id, str(current_user.id)))
