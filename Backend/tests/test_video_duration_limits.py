"""Une vidéo trop longue pour un réseau est signalée avant l'envoi, avec la marche à suivre."""

from unittest.mock import patch

import pytest

from app.services.video_validation import VideoDurationError, validate_video_duration


def check(platform, seconds, creator_info=None):
    with patch("app.services.video_validation._read_duration", return_value=seconds):
        validate_video_duration(platform, "videos/a.mp4", object(), creator_info)


def test_tiktok_uses_the_limit_of_the_connected_account():
    creator_info = {"postingLimits": {"maxVideoDurationSec": 180}}

    check("tiktok", 179.0, creator_info)
    with pytest.raises(VideoDurationError, match="4 min 05 s et ce compte accepte 3 min"):
        check("tiktok", 245.0, creator_info)


@pytest.mark.parametrize("creator_info", [None, {}, {"postingLimits": {}}])
def test_tiktok_falls_back_to_ten_minutes(creator_info):
    check("tiktok", 590.0, creator_info)
    with pytest.raises(VideoDurationError):
        check("tiktok", 640.0, creator_info)


def test_linkedin_limits():
    check("linkedin", 1700.0)
    with pytest.raises(VideoDurationError):
        check("linkedin", 1900.0)
    with pytest.raises(VideoDurationError, match="trop courte"):
        check("linkedin", 2.0)


@pytest.mark.parametrize("platform,seconds", [("youtube", 5000.0), ("facebook", 5000.0), ("tiktok", None)])
def test_unknown_limit_or_duration_never_blocks(platform, seconds):
    check(platform, seconds)
