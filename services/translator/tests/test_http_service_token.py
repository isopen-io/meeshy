"""
#18728 — les routeurs HTTP vocaux, audio et modèles TTS exigent un jeton de service.

Aucun client du dépôt ne les appelle ; sans garde, n'importe qui joignant le port
HTTP pouvait supprimer le profil vocal d'autrui ou cloner sa voix via /v1/tts.
"""

import os
import re
import sys
from typing import Callable, Dict, List, Tuple
from unittest.mock import MagicMock, patch

import pytest
from fastapi import APIRouter, FastAPI
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from service_token import SERVICE_TOKEN  # noqa: E402

TOKEN_ENV = "TRANSLATOR_SERVICE_TOKEN"
GENERIC_BODY = {"detail": "Unauthorized"}


@pytest.fixture(autouse=True)
def _isolated_dirs(tmp_path, monkeypatch):
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path / "uploads"))
    monkeypatch.setenv("OUTPUT_DIR", str(tmp_path / "outputs"))
    monkeypatch.setenv("AUDIO_OUTPUT_DIR", str(tmp_path / "audio_output"))


def _voice_router() -> APIRouter:
    from api.voice_api import create_voice_api_router
    return create_voice_api_router()


def _audio_router() -> APIRouter:
    from api.audio_api import create_audio_router
    return create_audio_router()


def _tts_models_router() -> APIRouter:
    from api.tts_models_api import create_tts_models_router
    return create_tts_models_router()


ROUTERS: List[Tuple[str, Callable[[], APIRouter], str, str]] = [
    ("voice", _voice_router, "GET", "/api/v1/voice/profile"),
    ("audio", _audio_router, "GET", "/v1/audio/stats"),
    ("tts_models", _tts_models_router, "GET", "/v1/tts/models"),
]
ROUTER_IDS = [name for name, *_ in ROUTERS]


def _client(factory: Callable[[], APIRouter]) -> TestClient:
    app = FastAPI()
    app.include_router(factory())
    return TestClient(app, raise_server_exceptions=False)


def _concrete_path(path: str) -> str:
    return re.sub(r"\{[^}]+\}", "x", path)


def _every_call(factory: Callable[[], APIRouter]) -> List[Tuple[str, str]]:
    return [
        (method, _concrete_path(route.path))
        for route in factory().routes
        if isinstance(route, APIRoute)
        for method in sorted(route.methods)
    ]


@pytest.mark.parametrize("name,factory,method,path", ROUTERS, ids=ROUTER_IDS)
class TestServiceTokenGuard:
    def test_missing_header_is_refused(self, name, factory, method, path, monkeypatch):
        monkeypatch.setenv(TOKEN_ENV, SERVICE_TOKEN)
        response = _client(factory).request(method, path)
        assert response.status_code == 401
        assert response.json() == GENERIC_BODY

    def test_wrong_token_is_refused(self, name, factory, method, path, monkeypatch):
        monkeypatch.setenv(TOKEN_ENV, SERVICE_TOKEN)
        response = _client(factory).request(method, path, headers={"X-Service-Token": SERVICE_TOKEN + "x"})
        assert response.status_code == 401
        assert response.json() == GENERIC_BODY

    @pytest.mark.parametrize(
        "near_miss",
        [SERVICE_TOKEN[:-1], SERVICE_TOKEN.upper(), SERVICE_TOKEN[1:], f" {SERVICE_TOKEN}"],
        ids=["prefix", "case", "suffix", "leading-space"],
    )
    def test_near_miss_token_is_refused(self, name, factory, method, path, monkeypatch, near_miss):
        monkeypatch.setenv(TOKEN_ENV, SERVICE_TOKEN)
        response = _client(factory).request(method, path, headers={"X-Service-Token": near_miss})
        assert response.status_code == 401
        assert response.json() == GENERIC_BODY

    def test_empty_presented_token_is_refused(self, name, factory, method, path, monkeypatch):
        monkeypatch.setenv(TOKEN_ENV, SERVICE_TOKEN)
        response = _client(factory).request(method, path, headers={"X-Service-Token": ""})
        assert response.status_code == 401
        assert response.json() == GENERIC_BODY

    def test_non_ascii_presented_token_is_refused(self, name, factory, method, path, monkeypatch):
        monkeypatch.setenv(TOKEN_ENV, SERVICE_TOKEN)
        response = _client(factory).request(method, path, headers={"X-Service-Token": "jéton".encode("utf-8")})
        assert response.status_code == 401
        assert response.json() == GENERIC_BODY

    def test_bearer_authorization_is_not_the_service_channel(self, name, factory, method, path, monkeypatch):
        monkeypatch.setenv(TOKEN_ENV, SERVICE_TOKEN)
        response = _client(factory).request(method, path, headers={"Authorization": f"Bearer {SERVICE_TOKEN}"})
        assert response.status_code == 401
        assert response.json() == GENERIC_BODY

    @pytest.mark.parametrize("presented", [SERVICE_TOKEN, "changeme", "default", "secret", "None", "null"])
    def test_unset_server_token_refuses_even_a_presented_token(self, name, factory, method, path, monkeypatch, presented):
        monkeypatch.delenv(TOKEN_ENV, raising=False)
        response = _client(factory).request(method, path, headers={"X-Service-Token": presented})
        assert response.status_code == 401
        assert response.json() == GENERIC_BODY

    def test_empty_server_token_refuses_an_empty_presented_token(self, name, factory, method, path, monkeypatch):
        monkeypatch.setenv(TOKEN_ENV, "")
        response = _client(factory).request(method, path, headers={"X-Service-Token": ""})
        assert response.status_code == 401
        assert response.json() == GENERIC_BODY

    def test_valid_token_passes_the_guard(self, name, factory, method, path, monkeypatch):
        monkeypatch.setenv(TOKEN_ENV, SERVICE_TOKEN)
        response = _client(factory).request(method, path, headers={"X-Service-Token": SERVICE_TOKEN})
        assert response.status_code not in (401, 404)

    def test_token_is_read_at_request_time(self, name, factory, method, path, monkeypatch):
        monkeypatch.setenv(TOKEN_ENV, "first-token")
        client = _client(factory)
        monkeypatch.setenv(TOKEN_ENV, SERVICE_TOKEN)
        assert client.request(method, path, headers={"X-Service-Token": "first-token"}).status_code == 401
        assert client.request(method, path, headers={"X-Service-Token": SERVICE_TOKEN}).status_code != 401


@pytest.mark.parametrize("name,factory", [(n, f) for n, f, *_ in ROUTERS], ids=ROUTER_IDS)
def test_every_route_of_the_router_refuses_a_caller_without_token(name, factory, monkeypatch):
    monkeypatch.setenv(TOKEN_ENV, SERVICE_TOKEN)
    client = _client(factory)
    calls = _every_call(factory)
    assert calls, f"{name}: aucune route énumérée"
    open_routes = [
        f"{method} {path} -> {status}"
        for method, path in calls
        if (status := client.request(method, path).status_code) != 401
    ]
    assert open_routes == []


@pytest.mark.parametrize("name,factory", [(n, f) for n, f, *_ in ROUTERS], ids=ROUTER_IDS)
def test_every_route_declares_the_service_token_dependency(name, factory):
    from api.service_auth import require_service_token

    unguarded = [
        route.path
        for route in factory().routes
        if isinstance(route, APIRoute)
        and require_service_token not in [dep.call for dep in route.dependant.dependencies]
    ]
    assert unguarded == []


def test_refusal_never_logs_the_presented_token(monkeypatch, caplog):
    monkeypatch.setenv(TOKEN_ENV, SERVICE_TOKEN)
    secret_attempt = "attempted-secret-value-123"
    with caplog.at_level("DEBUG"):
        _client(_voice_router).get("/api/v1/voice/profile", headers={"X-Service-Token": secret_attempt})
    assert secret_attempt not in caplog.text
    assert SERVICE_TOKEN not in caplog.text


def test_translation_family_and_health_stay_open_while_mounted_audio_is_guarded(monkeypatch):
    monkeypatch.setenv(TOKEN_ENV, SERVICE_TOKEN)
    translation_service = MagicMock()

    async def translate_with_structure(**_kwargs) -> Dict[str, object]:
        return {
            "translated_text": "Bonjour",
            "detected_language": "en",
            "model_used": "basic_ml",
            "confidence": 0.9,
            "from_cache": False,
        }

    translation_service.translate_with_structure = translate_with_structure
    with patch("api.translation_api.AUDIO_API_AVAILABLE", True):
        from api.translation_api import TranslationAPI

        api = TranslationAPI(
            translation_service=translation_service,
            database_service=MagicMock(),
            zmq_server=MagicMock(),
        )
    client = TestClient(api.app, raise_server_exceptions=False)

    translated = client.post("/translate", json={"text": "Hello", "source_language": "en", "target_language": "fr"})
    assert translated.status_code != 401
    assert client.post("/translate/batch", json=[]).status_code != 401
    assert client.get("/health").status_code != 401
    assert client.get("/v1/audio/stats").status_code == 401
