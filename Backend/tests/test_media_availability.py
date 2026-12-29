"""Vignettes des fonds et lecture vidéo quand le stockage distant ne répond pas."""
import io
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from fastapi import HTTPException
from minio.error import S3Error
from PIL import Image

from app.api.v1.endpoints import branding as branding_api
from app.api.v1.endpoints import pipeline as pipeline_api

USER = SimpleNamespace(id="u1", email="a@b.c")


def _db(result):
    db = MagicMock()
    db.query.return_value.filter.return_value.first.return_value = result
    return db


def test_system_background_thumbnail_does_not_need_the_storage():
    row = SimpleNamespace(backgrounds=[{"id": "b1", "url": "https://injoignable/x.jpeg", "system_key": "fond1"}])
    with patch.object(branding_api.VideoComposer, "_load_image", side_effect=AssertionError("réseau appelé")):
        response = branding_api.background_thumbnail("b1", _db(row), USER)
    image = Image.open(io.BytesIO(response.body))
    assert max(image.size) == 640
    assert len(response.body) < 150_000


def test_thumbnail_of_a_background_outside_the_gallery_is_refused():
    with pytest.raises(HTTPException) as error:
        branding_api.background_thumbnail("autre", _db(SimpleNamespace(backgrounds=[])), USER)
    assert error.value.status_code == 404


def test_failed_thumbnail_is_not_kept_in_cache():
    row = SimpleNamespace(backgrounds=[{"id": "b2", "url": "https://stockage/essai.png"}])
    with patch.object(branding_api.VideoComposer, "_load_image", side_effect=[OSError("coupure"), Image.new("RGB", (900, 900))]):
        with pytest.raises(HTTPException) as error:
            branding_api.background_thumbnail("b2", _db(row), USER)
        assert error.value.status_code == 503
        assert branding_api.background_thumbnail("b2", _db(row), USER).status_code == 200


@pytest.mark.parametrize("failure, expected", [
    (OSError("délai dépassé"), 503),
    (S3Error(MagicMock(), "NoSuchKey", "absent", "video.mp4", "r", "h"), 404),
])
def test_stream_separates_missing_file_from_unreachable_storage(failure, expected):
    row = SimpleNamespace(status="READY", video_url="pipeline/x/video.mp4", batch_id="lot")
    client = MagicMock()
    client.stat_object.side_effect = failure
    with patch("app.core.minio_client.minio_client", client), \
            patch.object(pipeline_api, "_get_legacy_minio_object", return_value=None), \
            patch.object(pipeline_api, "get_file", return_value=None):
        with pytest.raises(HTTPException) as error:
            pipeline_api.stream_pipeline_video("r1", SimpleNamespace(headers={}), _db(row), USER)
    assert error.value.status_code == expected
