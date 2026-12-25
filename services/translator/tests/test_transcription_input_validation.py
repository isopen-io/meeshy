"""
#25046 — `POST /v1/audio/transcriptions` valide ses entrées AVANT d'écrire quoi que ce soit.

Un `audio_base64` illisible partait dans `base64.b64decode` à l'intérieur du
`try` et ressortait en 500 « Transcription failed » ; il doit rendre une 400 au
détail FIXE, sans recopier le contenu soumis ni dans la réponse ni dans le
journal. `audio_format` était interpolé tel quel dans le chemin du fichier
temporaire (`UPLOAD_DIR / f"temp_{uuid}.{audio_format}"`) : seule une liste
fermée de formats est admise, tout le reste rend une 400 au détail fixe, et
rien n'est écrit hors de `UPLOAD_DIR`.
"""

import base64
import logging
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import FastAPI

import api.audio_api as audio_api
from fixtures.real_recording import REAL_RECORDING
from service_token import service_client

SENTINEL = "SENTINELLE25046"
AUDIO_BYTES = REAL_RECORDING
ROUTE = "/v1/audio/transcriptions"


def _transcription_result():
    return SimpleNamespace(text="bonjour", language="fr", confidence=0.9, duration_ms=1200, source="whisper")


def _transcription_service(written):
    async def transcribe(audio_path, mobile_transcription, return_timestamps):
        path = Path(audio_path)
        written.append((path, path.read_bytes()))
        return _transcription_result()

    return MagicMock(transcribe=AsyncMock(side_effect=transcribe))


def _client(tmp_path, monkeypatch, service):
    upload_dir = tmp_path / "root" / "uploads"
    monkeypatch.setenv("UPLOAD_DIR", str(upload_dir))
    monkeypatch.setenv("OUTPUT_DIR", str(tmp_path / "root" / "outputs"))
    app = FastAPI()
    app.include_router(audio_api.create_audio_router(transcription_service=service))
    return service_client(app, raise_server_exceptions=False), upload_dir


def _tree(root):
    return sorted(str(p.relative_to(root)) for p in root.rglob("*"))


def _encoded():
    return base64.b64encode(AUDIO_BYTES).decode()


@pytest.mark.parametrize("payload", [f"{SENTINEL}!!!", f"%%{SENTINEL}%%", "abc"])
def test_invalid_base64_is_a_fixed_400_that_never_echoes_the_payload(tmp_path, monkeypatch, caplog, payload):
    written = []
    service = _transcription_service(written)
    client, upload_dir = _client(tmp_path, monkeypatch, service)

    with caplog.at_level(logging.DEBUG):
        response = client.post(ROUTE, data={"audio_base64": payload, "audio_format": "wav"})

    assert response.status_code == 400
    assert response.json() == {"detail": audio_api.INVALID_AUDIO_BASE64_DETAIL}
    assert payload not in response.text
    assert SENTINEL not in caplog.text
    assert payload not in caplog.text
    service.transcribe.assert_not_called()
    assert _tree(upload_dir) == []


@pytest.mark.parametrize("audio_format", ["../../x", "wav/../../x", "../outputs/evil", "exe", "WAV.sh", " ", "wav "])
def test_audio_format_outside_the_allowlist_is_a_fixed_400_and_writes_nothing(
    tmp_path, monkeypatch, caplog, audio_format
):
    written = []
    service = _transcription_service(written)
    client, upload_dir = _client(tmp_path, monkeypatch, service)
    root = tmp_path / "root"
    before = _tree(root)

    with caplog.at_level(logging.DEBUG):
        response = client.post(ROUTE, data={"audio_base64": _encoded(), "audio_format": audio_format})

    assert response.status_code == 400
    assert response.json() == {"detail": audio_api.INVALID_AUDIO_FORMAT_DETAIL}
    assert _tree(root) == before
    assert list(tmp_path.iterdir()) == [root]
    service.transcribe.assert_not_called()
    if audio_format.strip():
        assert audio_format.strip() not in caplog.text


@pytest.mark.parametrize("audio_format", ["wav", "mp3", "ogg", "webm", "m4a", "WAV", "Mp3", "flac", "opus", "aac", "mp4", "caf", "3gp", "x-m4a"])
def test_allowed_base64_formats_are_transcribed_from_a_temp_file_inside_upload_dir(
    tmp_path, monkeypatch, audio_format
):
    written = []
    client, upload_dir = _client(tmp_path, monkeypatch, _transcription_service(written))

    response = client.post(ROUTE, data={"audio_base64": _encoded(), "audio_format": audio_format})

    assert response.status_code == 200
    assert response.json() == {
        "text": "bonjour", "language": "fr", "confidence": 0.9, "duration_ms": 1200, "source": "whisper",
    }
    [(path, content)] = written
    assert path.parent == upload_dir
    assert path.suffix == f".{audio_format.lower()}"
    assert content == AUDIO_BYTES
    assert _tree(upload_dir) == []


@pytest.mark.parametrize("form", [{}, {"audio_format": ""}])
def test_base64_without_format_keeps_its_wav_default(tmp_path, monkeypatch, form):
    written = []
    client, upload_dir = _client(tmp_path, monkeypatch, _transcription_service(written))

    response = client.post(ROUTE, data={"audio_base64": _encoded(), **form})

    assert response.status_code == 200
    [(path, _)] = written
    assert path.parent == upload_dir
    assert path.suffix == ".wav"


def test_line_wrapped_base64_is_still_accepted(tmp_path, monkeypatch):
    written = []
    client, _ = _client(tmp_path, monkeypatch, _transcription_service(written))
    wrapped = base64.encodebytes(AUDIO_BYTES * 8).decode()
    assert "\n" in wrapped.strip()

    response = client.post(ROUTE, data={"audio_base64": wrapped, "audio_format": "ogg"})

    assert response.status_code == 200
    [(_, content)] = written
    assert content == AUDIO_BYTES * 8


@pytest.mark.parametrize("filename", ["../../evil.wav", "a/b/../../../evil.m4a", "voice.mp3"])
def test_uploaded_file_name_never_leaves_upload_dir(tmp_path, monkeypatch, filename):
    written = []
    client, upload_dir = _client(tmp_path, monkeypatch, _transcription_service(written))
    root = tmp_path / "root"
    before = _tree(root)

    response = client.post(ROUTE, files={"file": (filename, AUDIO_BYTES, "audio/wav")})

    assert response.status_code == 200
    [(path, content)] = written
    assert path.parent == upload_dir
    assert path.suffix == Path(filename).suffix
    assert content == AUDIO_BYTES
    assert _tree(root) == before


def test_uploaded_file_ignores_audio_format_as_before(tmp_path, monkeypatch):
    written = []
    client, upload_dir = _client(tmp_path, monkeypatch, _transcription_service(written))

    response = client.post(
        ROUTE,
        files={"file": ("voice.m4a", AUDIO_BYTES, "audio/mp4")},
        data={"audio_format": "../../x"},
    )

    assert response.status_code == 200
    [(path, _)] = written
    assert path.parent == upload_dir
    assert path.suffix == ".m4a"
