"""
#21138 — les routes /debug/* de l'app de traduction exigent le jeton de service.
#21141 — un jeton serveur trop court ou entouré d'espaces est refusé (fail-closed).
#21142 — GET /v1/audio/stats est atteinte, pas avalée par /audio/{filename}.
"""

import logging
import os
import sys
from typing import Optional
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from starlette.requests import Request

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from service_token import SERVICE_TOKEN  # noqa: E402

TOKEN_ENV = "TRANSLATOR_SERVICE_TOKEN"
GENERIC_BODY = {"detail": "Unauthorized"}
DEBUG_CALLS = [("GET", "/debug/cache"), ("POST", "/debug/clear-cache")]


@pytest.fixture(autouse=True)
def _isolated_dirs(tmp_path, monkeypatch):
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path / "uploads"))
    monkeypatch.setenv("OUTPUT_DIR", str(tmp_path / "outputs"))
    monkeypatch.setenv("AUDIO_OUTPUT_DIR", str(tmp_path / "audio_output"))


def _translation_service() -> MagicMock:
    service = MagicMock()
    service.cache_service.get_stats = AsyncMock(return_value={"entries": 3})
    service.cache_service.clear_all = AsyncMock()
    return service


def _translation_api(translation_service: MagicMock):
    with patch("api.translation_api.set_services"), patch("api.translation_api.AUDIO_API_AVAILABLE", False):
        from api.translation_api import TranslationAPI

        return TranslationAPI(
            translation_service=translation_service,
            database_service=MagicMock(),
            zmq_server=MagicMock(),
        )


def _request_with(presented: Optional[str]) -> Request:
    headers = [] if presented is None else [(b"x-service-token", presented.encode("utf-8"))]
    return Request({"type": "http", "method": "GET", "path": "/", "headers": headers})


def _guard_admits(server_token: str, presented: str, monkeypatch) -> bool:
    from api.service_auth import require_service_token

    monkeypatch.setenv(TOKEN_ENV, server_token)
    try:
        require_service_token(_request_with(presented))
    except HTTPException as refusal:
        assert refusal.status_code == 401
        assert refusal.detail == GENERIC_BODY["detail"]
        return False
    return True


class TestDebugRoutesRequireTheServiceToken:
    @pytest.mark.parametrize("method,path", DEBUG_CALLS)
    def test_missing_token_is_refused(self, method, path):
        client = TestClient(_translation_api(_translation_service()).app)
        response = client.request(method, path)
        assert response.status_code == 401
        assert response.json() == GENERIC_BODY

    @pytest.mark.parametrize("method,path", DEBUG_CALLS)
    def test_wrong_token_is_refused(self, method, path):
        client = TestClient(_translation_api(_translation_service()).app)
        response = client.request(method, path, headers={"X-Service-Token": SERVICE_TOKEN + "x"})
        assert response.status_code == 401
        assert response.json() == GENERIC_BODY

    @pytest.mark.parametrize("headers", [{}, {"X-Service-Token": "wrong"}], ids=["missing", "wrong"])
    def test_refused_clear_cache_leaves_the_cache_untouched(self, headers):
        service = _translation_service()
        TestClient(_translation_api(service).app).post("/debug/clear-cache", headers=headers)
        service.cache_service.clear_all.assert_not_awaited()

    def test_valid_token_reads_the_cache_stats(self):
        client = TestClient(_translation_api(_translation_service()).app)
        response = client.get("/debug/cache", headers={"X-Service-Token": SERVICE_TOKEN})
        assert response.status_code == 200
        assert response.json() == {"cache_stats": {"entries": 3}}

    def test_valid_token_clears_the_cache(self):
        service = _translation_service()
        client = TestClient(_translation_api(service).app)
        response = client.post("/debug/clear-cache", headers={"X-Service-Token": SERVICE_TOKEN})
        assert response.status_code == 200
        assert response.json() == {"message": "Cache cleared"}
        service.cache_service.clear_all.assert_awaited_once()

    def test_every_debug_route_declares_the_service_token_dependency(self):
        from api.service_auth import require_service_token

        debug_routes = [
            route
            for route in _translation_api(_translation_service()).app.routes
            if isinstance(route, APIRoute) and route.path.startswith("/debug")
        ]
        assert {route.path for route in debug_routes} == {"/debug/cache", "/debug/clear-cache"}
        unguarded = [
            route.path
            for route in debug_routes
            if require_service_token not in [dep.call for dep in route.dependant.dependencies]
        ]
        assert unguarded == []

    def test_translation_routes_stay_open(self):
        client = TestClient(_translation_api(_translation_service()).app, raise_server_exceptions=False)
        assert client.post("/translate/batch", json=[]).status_code != 401
        assert client.get("/health").status_code != 401


class TestServerTokenShape:
    def test_31_characters_server_token_is_refused(self, monkeypatch):
        token = "a" * 31
        assert _guard_admits(token, token, monkeypatch) is False

    def test_32_characters_server_token_is_admitted(self, monkeypatch):
        token = "a" * 32
        assert _guard_admits(token, token, monkeypatch) is True

    @pytest.mark.parametrize(
        "token",
        [" " + "a" * 40, "a" * 40 + " ", "a" * 40 + "\n", "\t" + "a" * 40, " " * 40],
        ids=["leading-space", "trailing-space", "trailing-newline", "leading-tab", "only-spaces"],
    )
    def test_server_token_surrounded_by_whitespace_is_refused(self, token, monkeypatch):
        assert _guard_admits(token, token, monkeypatch) is False

    def test_newline_terminated_server_token_refuses_the_stripped_value_too(self, monkeypatch):
        token = "a" * 40
        assert _guard_admits(token + "\n", token, monkeypatch) is False

    def test_short_server_token_refuses_over_http_with_the_generic_body(self, monkeypatch):
        from api.audio_api import create_audio_router

        monkeypatch.setenv(TOKEN_ENV, "short-token")
        app = FastAPI()
        app.include_router(create_audio_router())
        response = TestClient(app).get("/v1/audio/stats", headers={"X-Service-Token": "short-token"})
        assert response.status_code == 401
        assert response.json() == GENERIC_BODY


class TestStartupWarning:
    @pytest.mark.parametrize(
        "value,reason",
        [(None, "absent"), ("tiny-secret-value", "trop court"), (" " + "s" * 40 + " ", "espaces")],
        ids=["absent", "too-short", "whitespace"],
    )
    def test_unusable_server_token_is_announced_without_its_value(self, value, reason, monkeypatch, caplog):
        if value is None:
            monkeypatch.delenv(TOKEN_ENV, raising=False)
        else:
            monkeypatch.setenv(TOKEN_ENV, value)
        with caplog.at_level(logging.WARNING):
            _translation_api(_translation_service())
        warnings = [record.getMessage() for record in caplog.records if record.levelno == logging.WARNING]
        announced = [message for message in warnings if TOKEN_ENV in message]
        assert len(announced) == 1
        assert reason in announced[0]
        if value is not None:
            assert value.strip() not in caplog.text

    def test_usable_server_token_is_not_announced(self, monkeypatch, caplog):
        monkeypatch.setenv(TOKEN_ENV, SERVICE_TOKEN)
        with caplog.at_level(logging.WARNING):
            _translation_api(_translation_service())
        assert TOKEN_ENV not in caplog.text


class TestAudioStatsIsReachable:
    def test_audio_stats_answers_with_its_statistics(self):
        from api.audio_api import create_audio_router

        tts_service = MagicMock()
        tts_service.get_stats = AsyncMock(return_value={"syntheses": 7})
        app = FastAPI()
        app.include_router(create_audio_router(tts_service=tts_service))
        response = TestClient(app).get("/v1/audio/stats", headers={"X-Service-Token": SERVICE_TOKEN})
        assert response.status_code == 200
        assert response.json() == {
            "transcription": None,
            "voice_clone": None,
            "tts": {"syntheses": 7},
            "pipeline": None,
        }

    def test_audio_file_route_still_serves_other_names(self):
        from api.audio_api import create_audio_router

        app = FastAPI()
        app.include_router(create_audio_router())
        response = TestClient(app).get("/v1/audio/missing.mp3", headers={"X-Service-Token": SERVICE_TOKEN})
        assert response.status_code == 404
        assert response.json() == {"detail": "Audio file not found"}
