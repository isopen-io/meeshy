"""
#24996 — les routes audio et TTS du traducteur servent une 500 au detail FIXE.

`POST /translate` le fait depuis #24668 / #24959. Les routes du routeur audio
(transcription, TTS, enregistrement de voix, pipeline vocal) et du routeur des
modèles TTS (téléchargement, bascule) renvoyaient encore `detail=str(e)` et
journalisaient `{e}` : le texte d'une exception (chemin, contenu, message d'une
dépendance) partait au client et dans les journaux. Chaque témoin fait lever au
service une exception portant une SENTINELLE et vérifie qu'elle ne paraît ni
dans la réponse ni dans le journal.
"""

import logging
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import FastAPI

import api.audio_api as audio_api
import api.tts_models_api as tts_models_api
from fixtures.real_recording import REAL_RECORDING
from service_token import service_client

SENTINEL = "SENTINELLE-24996-SECRET"


def _boom():
    return AsyncMock(side_effect=RuntimeError(SENTINEL))


def _audio_client(tmp_path, monkeypatch, **services):
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path / "uploads"))
    monkeypatch.setenv("OUTPUT_DIR", str(tmp_path / "outputs"))
    app = FastAPI()
    app.include_router(audio_api.create_audio_router(**services))
    return service_client(app, raise_server_exceptions=False)


def _tts_models_client(service):
    app = FastAPI()
    app.include_router(tts_models_api.create_tts_models_router(unified_tts_service=service))
    return service_client(app, raise_server_exceptions=False)


def _assert_fixed_500(response, caplog, detail):
    assert response.status_code == 500
    assert response.json() == {"detail": detail}
    assert SENTINEL not in response.text
    assert SENTINEL not in caplog.text
    assert "RuntimeError" in caplog.text


def test_transcription_failure_serves_a_fixed_detail(tmp_path, monkeypatch, caplog):
    transcription = MagicMock(transcribe=_boom())
    client = _audio_client(tmp_path, monkeypatch, transcription_service=transcription)

    with caplog.at_level(logging.DEBUG):
        response = client.post(
            "/v1/audio/transcriptions",
            files={"file": ("a.wav", REAL_RECORDING, "audio/wav")},
        )

    _assert_fixed_500(response, caplog, audio_api.TRANSCRIPTION_FAILED_DETAIL)


def test_transcription_without_input_keeps_its_400(tmp_path, monkeypatch):
    client = _audio_client(tmp_path, monkeypatch, transcription_service=MagicMock())

    response = client.post("/v1/audio/transcriptions", data={"model": "large-v3"})

    assert response.status_code == 400
    assert response.json() == {"detail": "Either file or audio_base64 is required"}


def test_tts_failure_serves_a_fixed_detail(tmp_path, monkeypatch, caplog):
    tts = MagicMock(synthesize=_boom())
    client = _audio_client(tmp_path, monkeypatch, tts_service=tts)

    with caplog.at_level(logging.DEBUG):
        response = client.post("/v1/tts", data={"text": "Hello", "language": "en"})

    _assert_fixed_500(response, caplog, audio_api.TTS_FAILED_DETAIL)


def test_tts_voice_model_failure_is_logged_without_its_message(tmp_path, monkeypatch, caplog):
    tts = MagicMock(synthesize=AsyncMock(side_effect=RuntimeError("synthesis down")))
    voice_clone = MagicMock(get_or_create_voice_model=_boom())
    client = _audio_client(tmp_path, monkeypatch, tts_service=tts, voice_clone_service=voice_clone)

    with caplog.at_level(logging.DEBUG):
        response = client.post("/v1/tts", data={"text": "Hello", "voice_id": "user_123"})

    assert response.status_code == 500
    assert SENTINEL not in caplog.text
    assert SENTINEL not in response.text


def test_voice_registration_failure_serves_a_fixed_detail(tmp_path, monkeypatch, caplog):
    voice_clone = MagicMock(get_or_create_voice_model=_boom())
    client = _audio_client(tmp_path, monkeypatch, voice_clone_service=voice_clone)

    with caplog.at_level(logging.DEBUG):
        response = client.post(
            "/v1/register-voice",
            files={"audio": ("v.m4a", REAL_RECORDING, "audio/mp4")},
            data={"user_id": "user_123"},
        )

    _assert_fixed_500(response, caplog, audio_api.VOICE_REGISTRATION_FAILED_DETAIL)


def test_voice_registration_keeps_its_400_on_an_invalid_user_id(tmp_path, monkeypatch):
    client = _audio_client(tmp_path, monkeypatch, voice_clone_service=MagicMock())

    response = client.post(
        "/v1/register-voice",
        files={"audio": ("v.m4a", REAL_RECORDING, "audio/mp4")},
        data={"user_id": "../etc"},
    )

    assert response.status_code == 400


def test_voice_message_pipeline_failure_serves_a_fixed_detail(tmp_path, monkeypatch, caplog, capsys):
    pipeline = MagicMock(process_audio_message=_boom())
    client = _audio_client(tmp_path, monkeypatch, audio_pipeline=pipeline)

    with caplog.at_level(logging.DEBUG):
        response = client.post(
            "/v1/voice-message",
            files={"audio": ("m.m4a", REAL_RECORDING, "audio/mp4")},
            data={"user_id": "user_123", "target_language": "fr"},
        )

    _assert_fixed_500(response, caplog, audio_api.VOICE_MESSAGE_FAILED_DETAIL)
    assert SENTINEL not in capsys.readouterr().err


def test_voice_message_without_target_translation_keeps_its_500_detail(tmp_path, monkeypatch):
    result = MagicMock(translations={})
    pipeline = MagicMock(process_audio_message=AsyncMock(return_value=result))
    client = _audio_client(tmp_path, monkeypatch, audio_pipeline=pipeline)

    response = client.post(
        "/v1/voice-message",
        files={"audio": ("m.m4a", REAL_RECORDING, "audio/mp4")},
        data={"user_id": "user_123", "target_language": "fr"},
    )

    assert response.status_code == 500
    assert response.json() == {"detail": "Translation failed for language: fr"}


def _tts_service(backend=None):
    from services.tts_service import TTSModel

    async def status(model):
        return MagicMock(is_available=True, is_downloaded=False, is_downloading=False)

    service = MagicMock()
    service.current_model = TTSModel.CHATTERBOX
    service.backends = {}
    service.get_model_status = AsyncMock(side_effect=status)
    service._can_download_model = MagicMock(return_value=True)
    service._create_backend = MagicMock(return_value=backend)
    return service


def test_model_download_failure_serves_a_fixed_detail(caplog):
    backend = MagicMock(download_model=_boom())
    client = _tts_models_client(_tts_service(backend))

    with caplog.at_level(logging.DEBUG):
        response = client.post("/v1/tts/models/chatterbox-turbo/download", json={"background": False})

    _assert_fixed_500(response, caplog, tts_models_api.MODEL_DOWNLOAD_FAILED_DETAIL)


def test_model_download_unknown_model_keeps_its_404():
    client = _tts_models_client(_tts_service())

    response = client.post("/v1/tts/models/nope/download", json={"background": False})

    assert response.status_code == 404


def test_model_switch_failure_serves_a_fixed_detail(caplog):
    service = _tts_service()
    service.switch_model = _boom()
    client = _tts_models_client(service)

    with caplog.at_level(logging.DEBUG):
        response = client.post("/v1/tts/models/switch", json={"model": "chatterbox-turbo"})

    _assert_fixed_500(response, caplog, tts_models_api.MODEL_SWITCH_FAILED_DETAIL)


def test_model_switch_refused_by_the_service_keeps_its_500_detail():
    service = _tts_service()
    service.switch_model = AsyncMock(return_value=False)
    client = _tts_models_client(service)

    response = client.post("/v1/tts/models/switch", json={"model": "chatterbox-turbo"})

    assert response.status_code == 500
    assert response.json() == {"detail": "Failed to switch to model: chatterbox-turbo"}


@pytest.mark.parametrize("model", ["nope"])
def test_model_switch_invalid_model_keeps_its_400(model):
    response = _tts_models_client(_tts_service()).post("/v1/tts/models/switch", json={"model": model})

    assert response.status_code == 400


def test_model_download_refused_by_the_backend_keeps_its_500_detail():
    backend = MagicMock(download_model=AsyncMock(return_value=False))
    client = _tts_models_client(_tts_service(backend))

    response = client.post("/v1/tts/models/chatterbox-turbo/download", json={"background": False})

    assert response.status_code == 500
    assert response.json() == {"detail": "Failed to download model chatterbox-turbo"}


def test_background_model_download_failure_is_logged_without_its_message(caplog):
    import time

    backend = MagicMock(download_model=_boom())
    client = _tts_models_client(_tts_service(backend))

    with caplog.at_level(logging.DEBUG):
        with client:
            response = client.post("/v1/tts/models/chatterbox-turbo/download", json={"background": True})
            deadline = time.monotonic() + 5
            while "RuntimeError" not in caplog.text and time.monotonic() < deadline:
                time.sleep(0.01)

    assert response.status_code == 200
    assert response.json()["status"] == "started"
    assert "RuntimeError" in caplog.text
    assert SENTINEL not in caplog.text
