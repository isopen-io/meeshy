"""
Témoins de la revue adversariale de #21138, #21141 et #21142.

- la décision d'admission suit hmac.compare_digest (une égalité `==` à court
  circuit ne passe plus inaperçue) ;
- un `\r` ou un `\r\n` final (fichier de secret édité sous Windows) est refusé
  comme le `\n` ;
- les variantes de chemin et de méthode des routes /debug (slash final suivi,
  pré-vol CORS, HEAD) n'atteignent jamais le cache.
"""

import os
import sys
from typing import Optional
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from starlette.requests import Request

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from service_token import SERVICE_TOKEN  # noqa: E402

TOKEN_ENV = "TRANSLATOR_SERVICE_TOKEN"


@pytest.fixture(autouse=True)
def _isolated_dirs(tmp_path, monkeypatch):
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path / "uploads"))
    monkeypatch.setenv("OUTPUT_DIR", str(tmp_path / "outputs"))
    monkeypatch.setenv("AUDIO_OUTPUT_DIR", str(tmp_path / "audio_output"))


def _request_with(presented: Optional[str]) -> Request:
    headers = [] if presented is None else [(b"x-service-token", presented.encode("utf-8"))]
    return Request({"type": "http", "method": "GET", "path": "/", "headers": headers})


def _admits(server_token: str, presented: str, monkeypatch) -> bool:
    from api.service_auth import require_service_token

    monkeypatch.setenv(TOKEN_ENV, server_token)
    try:
        require_service_token(_request_with(presented))
    except HTTPException as refusal:
        assert refusal.status_code == 401
        return False
    return True


def _translation_service() -> MagicMock:
    service = MagicMock()
    service.cache_service.get_stats = AsyncMock(return_value={"entries": 3})
    service.cache_service.clear_all = AsyncMock()
    return service


def _app(translation_service: MagicMock):
    with patch("api.translation_api.set_services"), patch("api.translation_api.AUDIO_API_AVAILABLE", False):
        from api.translation_api import TranslationAPI

        return TranslationAPI(
            translation_service=translation_service,
            database_service=MagicMock(),
            zmq_server=MagicMock(),
        ).app


class TestConstantTimeComparison:
    def test_admission_follows_compare_digest_verdict(self, monkeypatch):
        import api.service_auth as service_auth

        calls = []

        def refusing_compare(a, b):
            calls.append((len(a), len(b)))
            return False

        monkeypatch.setattr(service_auth.hmac, "compare_digest", refusing_compare)
        assert _admits(SERVICE_TOKEN, SERVICE_TOKEN, monkeypatch) is False
        assert calls == [(len(SERVICE_TOKEN), len(SERVICE_TOKEN))]


class TestCarriageReturnIsWhitespace:
    @pytest.mark.parametrize("suffix", ["\r", "\r\n"], ids=["cr", "crlf"])
    def test_server_token_ending_with_carriage_return_is_refused(self, suffix, monkeypatch):
        token = "a" * 40
        assert _admits(token + suffix, token + suffix, monkeypatch) is False
        assert _admits(token + suffix, token, monkeypatch) is False


class TestDebugRouteVariantsNeverReachTheCache:
    @pytest.mark.parametrize(
        "method,path,headers",
        [
            ("POST", "/debug/clear-cache/", {}),
            ("GET", "/debug/cache/", {}),
            ("GET", "/debug/cache?debug=1", {}),
            ("HEAD", "/debug/cache", {}),
            ("OPTIONS", "/debug/clear-cache", {"Origin": "http://evil.example", "Access-Control-Request-Method": "POST"}),
            ("POST", "/debug/clear-cache", {"X-Service-Token": ""}),
            ("POST", "/debug/clear-cache", {"Authorization": f"Bearer {SERVICE_TOKEN}"}),
        ],
        ids=["trailing-slash-post", "trailing-slash-get", "query", "head", "cors-preflight", "empty-token", "bearer"],
    )
    def test_variant_without_valid_token_neither_clears_nor_reads(self, method, path, headers, monkeypatch):
        monkeypatch.setenv(TOKEN_ENV, SERVICE_TOKEN)
        service = _translation_service()
        client = TestClient(_app(service), raise_server_exceptions=False)
        response = client.request(method, path, headers=headers, follow_redirects=True)
        assert "cache_stats" not in response.text
        assert "Cache cleared" not in response.text
        service.cache_service.clear_all.assert_not_awaited()
        service.cache_service.get_stats.assert_not_awaited()
