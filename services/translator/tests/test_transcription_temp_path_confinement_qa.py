"""
#25100 — QA : le fichier temporaire d'une transcription ne suit ni un lien
pré-posé ni une valeur hostile du message ZMQ.

Complète `test_transcription_temp_path_confinement.py` sur trois angles que le
lot ne nommait pas :
- un lien symbolique posé d'avance sous le nom que l'ancien code aurait
  dérivé de `taskId` (`trans_<taskId>.wav`) n'est pas suivi : sa cible garde
  ses octets ;
- une valeur hostile d'`audioFormat` ou de `taskId` (octet nul, séparateurs
  unicode, très longue, `..`, absolue) ne fait ni écrire hors du dossier ni
  échouer la transcription ;
- deux requêtes portant le même `taskId` (un renvoi de la passerelle) ne
  partagent pas de fichier.
"""

import base64
import json
import os
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import create_autospec

import pytest

from fixtures.real_recording import REAL_RECORDING
import services.zmq_transcription_handler as transcription_module
from services.transcription_service import TranscriptionService
from services.zmq_transcription_handler import TranscriptionHandler

AUDIO = REAL_RECORDING

SOURCES = [
    {"_audioBinary": AUDIO},
    {"audioData": base64.b64encode(AUDIO).decode("ascii")},
]
SOURCE_IDS = ["audio_binary", "audio_base64"]

HOSTILE_VALUES = [
    "../../victim",
    "/abs/victim",
    "wav\x00../../victim",
    "wav\u2215..\u2215victim",
    "ẅav",
    "w" * 100_000,
    "..",
    "\\..\\..\\victim",
    "x-m4a\n../victim",
    "%2e%2e%2fvictim",
]
HOSTILE_IDS = [
    "relative-traversal",
    "absolute",
    "nul-byte",
    "unicode-slash",
    "unicode-letter",
    "very-long",
    "dot-dot",
    "backslashes",
    "newline",
    "percent-encoded",
]


class CapturingSocket:
    def __init__(self):
        self.sent = []

    async def send(self, data):
        self.sent.append(json.loads(data.decode("utf-8")))


@pytest.fixture
def temp_root(tmp_path, monkeypatch):
    system_temp = tmp_path / "tmp"
    system_temp.mkdir()
    monkeypatch.setattr(tempfile, "tempdir", str(system_temp))
    return tmp_path


@pytest.fixture
def transcription_service(monkeypatch):
    service = create_autospec(TranscriptionService, instance=True)
    service.is_initialized = True
    service.calls = []

    def transcribe(audio_path, mobile_transcription=None, return_timestamps=True):
        path = Path(audio_path)
        service.calls.append({"path": path, "bytes": path.read_bytes() if path.exists() else None})
        return SimpleNamespace(
            text="bonjour",
            language="fr",
            confidence=0.9,
            duration_ms=1000,
            source="whisper",
            model="whisper",
            segments=None,
        )

    service.transcribe.side_effect = transcribe
    monkeypatch.setattr(transcription_module, "TRANSCRIPTION_SERVICE_AVAILABLE", True)
    monkeypatch.setattr(transcription_module, "get_transcription_service", lambda: service, raising=False)
    return service


async def _run(request: dict):
    socket = CapturingSocket()
    handler = TranscriptionHandler.__new__(TranscriptionHandler)
    handler.pub_socket = socket
    handler.db = None
    handler.transcription_service = None
    await handler._handle_transcription_only_request({"messageId": "m1", "attachmentId": "a1", **request})
    return socket


def _tree(root: Path) -> set:
    return {str(p.relative_to(root)) for p in root.rglob("*")}


@pytest.mark.parametrize("source", SOURCES, ids=SOURCE_IDS)
async def test_a_symlink_planted_under_the_task_derived_name_is_not_followed(
    transcription_service, temp_root, source
):
    temp_dir = temp_root / "tmp" / "transcription_temp"
    temp_dir.mkdir()
    victim = temp_root / "victim.wav"
    victim.write_bytes(b"precious")
    os.symlink(victim, temp_dir / "trans_t-planted.wav")

    socket = await _run({"taskId": "t-planted", "audioFormat": "wav", **source})

    assert victim.read_bytes() == b"precious"
    assert (temp_dir / "trans_t-planted.wav").is_symlink()
    assert transcription_service.calls[0]["bytes"] == AUDIO
    assert socket.sent[0]["type"] == "transcription_completed"


@pytest.mark.parametrize("source", SOURCES, ids=SOURCE_IDS)
@pytest.mark.parametrize("field", ["audioFormat", "taskId"])
@pytest.mark.parametrize("value", HOSTILE_VALUES, ids=HOSTILE_IDS)
async def test_a_hostile_value_writes_nothing_outside_and_still_transcribes(
    transcription_service, temp_root, source, field, value
):
    victim = temp_root / "victim"
    victim.write_bytes(b"precious")
    before = _tree(temp_root)

    socket = await _run({"taskId": "t-hostile", "audioFormat": "wav", **source, field: value})

    assert victim.read_bytes() == b"precious"
    assert _tree(temp_root) == before | {"tmp/transcription_temp"}
    assert len(transcription_service.calls) == 1
    call = transcription_service.calls[0]
    assert call["bytes"] == AUDIO
    assert call["path"].resolve().parent == (temp_root / "tmp" / "transcription_temp").resolve()
    assert socket.sent[0]["type"] == "transcription_completed"


@pytest.mark.parametrize("source", SOURCES, ids=SOURCE_IDS)
async def test_two_requests_with_the_same_task_id_do_not_share_a_temp_file(
    transcription_service, temp_root, source
):
    await _run({"taskId": "t-retry", "audioFormat": "wav", **source})
    await _run({"taskId": "t-retry", "audioFormat": "wav", **source})

    first, second = (call["path"] for call in transcription_service.calls)
    assert first != second
