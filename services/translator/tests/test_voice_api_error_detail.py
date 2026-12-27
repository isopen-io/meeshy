"""
#24668 (sites 1 et 2) et #18668 — l'API vocale du traducteur ne sert jamais
le texte d'une exception interne.

Le message d'une exception porte des chemins disque, des messages de
bibliothèques, parfois un fragment de contenu. Il ne part ni dans le `detail`
d'une réponse HTTP 500 (soumission d'un job asynchrone, lecture du profil
vocal), ni dans le champ `error` de la charge `voice_api_error` publiée vers
la passerelle — qui le relaie tel quel à l'appelant HTTP. Le journal ne garde
que le NOM du type, sans traceback. La forme ne bouge pas : même statut, même
clé `detail`, mêmes champs de charge, `errorCode` toujours `INTERNAL_ERROR`.
"""

import io
import logging
import os
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI

import api.voice_api as voice_api_module
from fixtures.real_recording import REAL_RECORDING
import services.voice_api.voice_api_handler as handler_module
from services.voice_api.voice_api_handler import VoiceAPIHandler
from service_token import service_client

SENTINEL = "/secret/path SENTINELLE-24668"


class SecretLeakingError(RuntimeError):
    pass


def _client(tmp_path, **services) -> object:
    with patch.dict(os.environ, {
        "UPLOAD_DIR": str(tmp_path / "uploads"),
        "AUDIO_OUTPUT_DIR": str(tmp_path / "outputs"),
    }):
        router = voice_api_module.create_voice_api_router(**services)
    app = FastAPI()
    app.include_router(router)
    return service_client(app, raise_server_exceptions=False)


def test_async_translation_failure_serves_a_fixed_detail(tmp_path):
    pipeline = MagicMock()
    pipeline.submit_job = AsyncMock(side_effect=SecretLeakingError(SENTINEL))
    client = _client(tmp_path, translation_pipeline=pipeline)

    response = client.post(
        "/api/v1/voice/translate/async",
        files={"audio": ("a.wav", io.BytesIO(REAL_RECORDING), "audio/wav")},
        data={"target_languages": "fr"},
    )

    assert response.status_code == 500
    detail = response.json()["detail"]
    assert "SENTINELLE-24668" not in detail
    assert "/secret/path" not in detail
    assert detail == voice_api_module.VOICE_JOB_SUBMIT_FAILED_DETAIL


def test_voice_profile_read_failure_serves_a_fixed_detail_and_logs_the_type_only(tmp_path, caplog):
    voice_clone = MagicMock()
    voice_clone._load_cached_model = AsyncMock(side_effect=SecretLeakingError(SENTINEL))
    client = _client(tmp_path, voice_clone_service=voice_clone)

    with caplog.at_level(logging.DEBUG):
        response = client.get(
            "/api/v1/voice/profile",
            headers={"Authorization": "Bearer token12345678"},
        )

    assert response.status_code == 500
    detail = response.json()["detail"]
    assert "SENTINELLE-24668" not in detail
    assert detail == voice_api_module.VOICE_PROFILE_READ_FAILED_DETAIL
    assert "SENTINELLE-24668" not in caplog.text
    assert "SecretLeakingError" in caplog.text


async def test_handler_failure_publishes_a_fixed_error_and_logs_the_type_only(caplog, capsys):
    handler = VoiceAPIHandler()
    handler._dispatch = AsyncMock(side_effect=SecretLeakingError(SENTINEL))

    with caplog.at_level(logging.DEBUG):
        response = await handler.handle_request({"type": "voice_health", "taskId": "task-24668"})

    assert response["type"] == "voice_api_error"
    assert response["taskId"] == "task-24668"
    assert response["requestType"] == "voice_health"
    assert response["errorCode"] == "INTERNAL_ERROR"
    assert "SENTINELLE-24668" not in repr(response)
    assert response["error"] == handler_module.VOICE_API_INTERNAL_ERROR

    assert "SENTINELLE-24668" not in caplog.text
    assert "SecretLeakingError" in caplog.text
    assert all(record.exc_info is None for record in caplog.records)
    captured = capsys.readouterr()
    assert "SENTINELLE-24668" not in captured.err
    assert "SENTINELLE-24668" not in captured.out


def test_async_translation_failure_logs_the_type_only(tmp_path, caplog):
    pipeline = MagicMock()
    pipeline.submit_job = AsyncMock(side_effect=SecretLeakingError(SENTINEL))
    client = _client(tmp_path, translation_pipeline=pipeline)

    with caplog.at_level(logging.DEBUG):
        client.post(
            "/api/v1/voice/translate/async",
            files={"audio": ("a.wav", io.BytesIO(REAL_RECORDING), "audio/wav")},
            data={"target_languages": "fr"},
        )

    assert "SENTINELLE-24668" not in caplog.text
    assert "SecretLeakingError" in caplog.text
    assert all(record.exc_info is None for record in caplog.records)
