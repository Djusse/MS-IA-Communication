import pytest

from app.api.v1.endpoints import auth


@pytest.mark.parametrize(
    "setting, email, expected",
    [
        ("", "qui@ailleurs.com", True),
        ("chef@exemple.com", "Chef@Exemple.com", True),
        ("chef@exemple.com", "autre@exemple.com", False),
        ("chef@gmail.com, @exemple.com", "autre@exemple.com", True),
        ("@exemple.com", "pirate@faux-exemple.com", False),
    ],
)
def test_signup_allowlist(monkeypatch, setting, email, expected):
    monkeypatch.setattr(auth.settings, "INSCRIPTION_EMAILS", setting)
    assert auth._signup_allowed(email) is expected
