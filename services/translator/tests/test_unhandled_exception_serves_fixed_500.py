"""
#25045 — une exception NON GÉRÉE d'une route HTTP du traducteur sert une 500
au detail FIXE et ne journalise que son type.

Le cycle 156 (#24996) a fixé le detail des `except` des routes audio et TTS.
Plusieurs appels restent hors de tout `try` (`GET /v1/audio/stats`, le début de
`POST /v1/tts/models/{name}/download`, `GET /v1/tts/stats`…). Starlette les
confie à `ServerErrorMiddleware`, qui sert « Internal Server Error » puis
RE-LÈVE l'exception : uvicorn journalise alors la trace avec son message. Chaque
témoin fait lever une SENTINELLE hors `try` et vérifie qu'elle ne paraît ni dans
la réponse, ni dans le journal (tous niveaux), ni sur la sortie d'erreur, et que
`TestClient(raise_server_exceptions=True)` ne la relève pas.
"""

import logging
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

import api.tts_models_api as tts_models_api
from service_token import service_client

SENTINEL = "SENTINELLE-25045-SECRET"
FIXED_DETAIL = "Internal server error"
ORIGIN = "https://meeshy.example"


def _boom():
    return AsyncMock(side_effect=RuntimeError(SENTINEL))


def _translation_api(tmp_path, monkeypatch, **audio_services):
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path / "uploads"))
    monkeypatch.setenv("OUTPUT_DIR", str(tmp_path / "outputs"))
    with patch("api.translation_api.set_services"):
        from api.translation_api import TranslationAPI

        return TranslationAPI(translation_service=MagicMock(), **audio_services)


def _assert_fixed_500(response, caplog, capfd):
    captured = capfd.readouterr()
    assert response.status_code == 500
    assert response.json() == {"detail": FIXED_DETAIL}
    assert SENTINEL not in response.text
    assert SENTINEL not in caplog.text
    assert SENTINEL not in captured.err
    assert SENTINEL not in captured.out
    assert "RuntimeError" in caplog.text
    assert "Traceback" not in caplog.text
    assert all(record.exc_info is None for record in caplog.records)


def test_audio_stats_failure_outside_any_try_serves_a_fixed_500(tmp_path, monkeypatch, caplog, capfd):
    transcription = MagicMock(get_stats=_boom())
    api = _translation_api(tmp_path, monkeypatch, transcription_service=transcription)
    client = service_client(api.app, raise_server_exceptions=True)

    with caplog.at_level(logging.DEBUG):
        response = client.get("/v1/audio/stats")

    _assert_fixed_500(response, caplog, capfd)


def test_tts_model_download_failure_before_its_try_serves_a_fixed_500(tmp_path, monkeypatch, caplog, capfd):
    api = _translation_api(tmp_path, monkeypatch)
    tts = MagicMock(get_model_status=_boom())
    api.app.include_router(tts_models_api.create_tts_models_router(unified_tts_service=tts))
    client = service_client(api.app, raise_server_exceptions=True)

    with caplog.at_level(logging.DEBUG):
        response = client.post("/v1/tts/models/chatterbox/download", json={})

    _assert_fixed_500(response, caplog, capfd)


def test_tts_stats_failure_serves_a_fixed_500(tmp_path, monkeypatch, caplog, capfd):
    api = _translation_api(tmp_path, monkeypatch)
    tts = MagicMock(get_stats=_boom())
    api.app.include_router(tts_models_api.create_tts_models_router(unified_tts_service=tts))
    client = service_client(api.app, raise_server_exceptions=True)

    with caplog.at_level(logging.DEBUG):
        response = client.get("/v1/tts/stats")

    _assert_fixed_500(response, caplog, capfd)


def test_unhandled_500_carries_the_same_cors_headers_as_a_handled_error(tmp_path, monkeypatch):
    api = _translation_api(tmp_path, monkeypatch, transcription_service=MagicMock(get_stats=_boom()))
    tts = MagicMock(get_stats=_boom())
    api.app.include_router(tts_models_api.create_tts_models_router(unified_tts_service=tts))
    client = service_client(api.app, raise_server_exceptions=True)

    unhandled = client.get("/v1/audio/stats", headers={"Origin": ORIGIN})
    handled = client.post("/v1/tts/models/inconnu/download", json={}, headers={"Origin": ORIGIN})

    assert unhandled.status_code == 500
    assert handled.status_code == 404
    assert handled.headers.get("access-control-allow-origin") in {ORIGIN, "*"}
    assert unhandled.headers.get("access-control-allow-origin") == handled.headers.get("access-control-allow-origin")
    assert unhandled.headers.get("access-control-allow-credentials") == handled.headers.get(
        "access-control-allow-credentials"
    )


def test_http_exceptions_keep_their_code_and_detail(tmp_path, monkeypatch):
    api = _translation_api(tmp_path, monkeypatch)
    status = MagicMock(is_available=False, is_downloaded=False)
    tts = MagicMock(get_model_status=AsyncMock(return_value=status))
    api.app.include_router(tts_models_api.create_tts_models_router(unified_tts_service=tts))
    client = service_client(api.app, raise_server_exceptions=True)

    not_found = client.post("/v1/tts/models/inconnu/download", json={})
    not_installed = client.post("/v1/tts/models/chatterbox/download", json={})

    assert not_found.status_code == 404
    assert not_found.json()["detail"].startswith("Model not found: inconnu.")
    assert not_installed.status_code == 400
    assert not_installed.json() == {"detail": "Python package for chatterbox is not installed"}


def test_validation_errors_keep_their_422(tmp_path, monkeypatch):
    api = _translation_api(tmp_path, monkeypatch)
    client = service_client(api.app, raise_server_exceptions=True)

    response = client.post("/translate", json={"text": "Hello"})

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "target_language"]


def test_a_successful_route_is_unchanged(tmp_path, monkeypatch):
    stats = {"model": "large-v3"}
    api = _translation_api(
        tmp_path, monkeypatch, transcription_service=MagicMock(get_stats=AsyncMock(return_value=stats))
    )
    client = service_client(api.app, raise_server_exceptions=True)

    response = client.get("/v1/audio/stats")

    assert response.status_code == 200
    assert response.json() == {"transcription": stats, "voice_clone": None, "tts": None, "pipeline": None}


def test_a_failure_after_the_response_started_logs_only_its_type(tmp_path, monkeypatch, caplog, capfd):
    api = _translation_api(tmp_path, monkeypatch)
    router = APIRouter()

    async def chunks():
        yield b"debut"
        raise RuntimeError(SENTINEL)

    @router.get("/stream-25045")
    async def stream():
        return StreamingResponse(chunks(), media_type="text/plain")

    @router.get("/teapot-25045")
    async def teapot():
        raise HTTPException(status_code=418, detail="teapot")

    api.app.include_router(router)
    client = service_client(api.app, raise_server_exceptions=True)

    with caplog.at_level(logging.DEBUG):
        response = client.get("/stream-25045")

    captured = capfd.readouterr()
    assert response.status_code == 200
    assert SENTINEL not in response.text
    assert SENTINEL not in caplog.text
    assert SENTINEL not in captured.err
    assert "RuntimeError" in caplog.text
    assert client.get("/teapot-25045").json() == {"detail": "teapot"}
