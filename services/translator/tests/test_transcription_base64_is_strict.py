"""
#25046 (QA) — `audio_base64` est décodé STRICTEMENT par `POST /v1/audio/transcriptions`.

Le décodage d'avant (`base64.b64decode` sans `validate`) jetait en silence tout
caractère hors alphabet : un préfixe `data:` ou une variante urlsafe donnait des
octets décalés que Whisper recevait comme de l'audio. Ces entrées rendent
désormais la 400 au détail fixe, comme une chaîne non ASCII (qui lève
`ValueError`, pas `binascii.Error`) et un base64 sans remplissage.
"""

import base64
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import FastAPI

import api.audio_api as audio_api
from service_token import service_client

ROUTE = "/v1/audio/transcriptions"
AUDIO_BYTES = b"RIFF0000WAVEfmt "


def _service():
    async def transcribe(audio_path, mobile_transcription, return_timestamps):
        Path(audio_path).read_bytes()
        return SimpleNamespace(text="t", language="fr", confidence=1.0, duration_ms=1, source="whisper")

    return MagicMock(transcribe=AsyncMock(side_effect=transcribe))


def _post(tmp_path, monkeypatch, service, payload):
    upload_dir = tmp_path / "uploads"
    monkeypatch.setenv("UPLOAD_DIR", str(upload_dir))
    monkeypatch.setenv("OUTPUT_DIR", str(tmp_path / "outputs"))
    app = FastAPI()
    app.include_router(audio_api.create_audio_router(transcription_service=service))
    client = service_client(app, raise_server_exceptions=False)
    return client.post(ROUTE, data={"audio_base64": payload, "audio_format": "wav"}), upload_dir


STRICTLY_REFUSED = {
    "caractères hors alphabet d'une longueur décodable": "QUJD!!!!",
    "variante urlsafe": base64.urlsafe_b64encode(b"\xfb\xef\xbe" * 4).decode(),
    "préfixe data: URI": "data:audio/wav;base64," + base64.b64encode(AUDIO_BYTES).decode(),
    "chaîne non ASCII": "éééé",
    "remplissage manquant": base64.b64encode(b"ab").decode().rstrip("="),
}


@pytest.mark.parametrize("payload", list(STRICTLY_REFUSED.values()), ids=list(STRICTLY_REFUSED))
def test_non_canonical_base64_is_the_fixed_400(tmp_path, monkeypatch, payload):
    service = _service()

    response, upload_dir = _post(tmp_path, monkeypatch, service, payload)

    assert response.status_code == 400
    assert response.json() == {"detail": audio_api.INVALID_AUDIO_BASE64_DETAIL}
    service.transcribe.assert_not_called()
    assert not upload_dir.exists() or list(upload_dir.iterdir()) == []
