"""
#25100 — le fichier temporaire d'une transcription ne se nomme plus depuis le
message ZMQ.

`_handle_transcription_only_request` écrivait l'audio inline (`_audioBinary`
ou `audioData`) dans `transcription_temp/trans_{taskId}.{audioFormat}`, puis
le supprimait dans son `finally`. `taskId` et `audioFormat` viennent d'un
socket non authentifié : un `audioFormat` ou un `taskId` porteur de `../`
écrivait puis SUPPRIMAIT un fichier hors du dossier temporaire, et les
journaux recopiaient ce chemin.

Attendu : le nom est `trans_<uuid>.<ext>`, `ext` tirée de la liste unique des
formats acceptés (`voice_profile_handler.ACCEPTED_AUDIO_FORMATS`), les
paramètres MIME retirés (`webm;codecs=opus` → `webm`, valeur envoyée par la
passerelle), et un format inconnu, absent ou non-chaîne retombe sur `wav`
sans faire échouer la transcription. Ni le chemin ni la valeur brute ne sont
journalisés.
"""

import base64
import json
import logging
import re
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
UUID_NAME = re.compile(r"trans_[0-9a-f]{32}\.[a-z0-9-]+")

SOURCES = [
    {"_audioBinary": AUDIO},
    {"audioData": base64.b64encode(AUDIO).decode("ascii")},
]
SOURCE_IDS = ["audio_binary", "audio_base64"]


class CapturingSocket:
    def __init__(self):
        self.sent = []

    async def send(self, data):
        self.sent.append(json.loads(data.decode("utf-8")))


def _handler(socket) -> TranscriptionHandler:
    handler = TranscriptionHandler.__new__(TranscriptionHandler)
    handler.pub_socket = socket
    handler.db = None
    handler.transcription_service = None
    return handler


@pytest.fixture
def temp_root(tmp_path, monkeypatch):
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    return tmp_path


@pytest.fixture
def transcription_service(monkeypatch):
    service = create_autospec(TranscriptionService, instance=True)
    service.is_initialized = True
    service.calls = []

    def transcribe(audio_path, mobile_transcription=None, return_timestamps=True):
        path = Path(audio_path)
        service.calls.append(
            {"path": path, "exists": path.exists(), "bytes": path.read_bytes() if path.exists() else None}
        )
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
    await _handler(socket)._handle_transcription_only_request(
        {"messageId": "m1", "attachmentId": "a1", **request}
    )
    return socket


def _assert_confined_call(service, temp_root: Path, extension: str):
    temp_dir = (temp_root / "transcription_temp").resolve()
    assert len(service.calls) == 1
    call = service.calls[0]
    assert call["exists"] and call["bytes"] == AUDIO
    assert call["path"].resolve().parent == temp_dir
    assert UUID_NAME.fullmatch(call["path"].name)
    assert call["path"].suffix == f".{extension}"
    assert not call["path"].exists()


@pytest.mark.parametrize("source", SOURCES, ids=SOURCE_IDS)
async def test_audio_format_traversal_neither_overwrites_nor_deletes_outside(
    transcription_service, temp_root, source
):
    temp_dir = temp_root / "transcription_temp"
    (temp_dir / "trans_t.").mkdir(parents=True)
    victim = temp_root / "victim"
    victim.write_bytes(b"precious")

    socket = await _run({"taskId": "t", "audioFormat": "/../../victim", **source})

    assert victim.read_bytes() == b"precious"
    assert sorted(p.name for p in temp_root.iterdir()) == ["transcription_temp", "victim"]
    _assert_confined_call(transcription_service, temp_root, "wav")
    assert socket.sent[0]["type"] == "transcription_completed"
    assert socket.sent[0]["taskId"] == "t"


@pytest.mark.parametrize("source", SOURCES, ids=SOURCE_IDS)
async def test_task_id_traversal_neither_overwrites_nor_deletes_outside(
    transcription_service, temp_root, source
):
    temp_dir = temp_root / "transcription_temp"
    (temp_dir / "trans_x").mkdir(parents=True)
    victim = temp_root / "victim.wav"
    victim.write_bytes(b"precious")
    task_id = "x/../../victim"

    socket = await _run({"taskId": task_id, "audioFormat": "wav", **source})

    assert victim.read_bytes() == b"precious"
    assert sorted(p.name for p in temp_root.iterdir()) == ["transcription_temp", "victim.wav"]
    _assert_confined_call(transcription_service, temp_root, "wav")
    assert socket.sent[0]["type"] == "transcription_completed"
    assert socket.sent[0]["taskId"] == task_id


@pytest.mark.parametrize("source", SOURCES, ids=SOURCE_IDS)
@pytest.mark.parametrize(
    ("audio_format", "extension"),
    [
        ("webm;codecs=opus", "webm"),
        ("webm; codecs=opus", "webm"),
        (" WEBM ", "webm"),
        ("x-m4a", "x-m4a"),
        ("mp4", "mp4"),
        ("mpeg", "mpeg"),
        ("ogg;codecs=opus", "ogg"),
    ],
)
async def test_gateway_mime_subtypes_keep_their_extension(
    transcription_service, temp_root, source, audio_format, extension
):
    socket = await _run({"taskId": "t-mime", "audioFormat": audio_format, **source})

    _assert_confined_call(transcription_service, temp_root, extension)
    assert socket.sent[0]["type"] == "transcription_completed"


@pytest.mark.parametrize("source", SOURCES, ids=SOURCE_IDS)
@pytest.mark.parametrize(
    "audio_format",
    ["x-unknown-codec", "", ";", None, 42, ["wav"], {"ext": "wav"}],
    ids=["unknown", "empty", "only-params", "none", "int", "list", "dict"],
)
async def test_unknown_or_non_string_format_still_transcribes_with_neutral_extension(
    transcription_service, temp_root, source, audio_format
):
    socket = await _run({"taskId": "t-unknown", "audioFormat": audio_format, **source})

    _assert_confined_call(transcription_service, temp_root, "wav")
    assert socket.sent[0]["type"] == "transcription_completed"


@pytest.mark.parametrize("source", SOURCES, ids=SOURCE_IDS)
async def test_absent_format_still_transcribes_with_neutral_extension(
    transcription_service, temp_root, source
):
    socket = await _run({"taskId": "t-absent", **source})

    _assert_confined_call(transcription_service, temp_root, "wav")
    assert socket.sent[0]["type"] == "transcription_completed"


@pytest.mark.parametrize("source", SOURCES, ids=SOURCE_IDS)
async def test_logs_carry_neither_temp_path_nor_raw_audio_format(
    transcription_service, temp_root, source, caplog
):
    raw_format = "webm;codecs=SENTINEL-FORMAT"
    caplog.set_level(logging.DEBUG)

    await _run({"taskId": "t-logs", "audioFormat": raw_format, **source})

    logged_path = transcription_service.calls[0]["path"]
    assert "SENTINEL-FORMAT" not in caplog.text
    assert "transcription_temp" not in caplog.text
    assert logged_path.name not in caplog.text
    assert str(temp_root) not in caplog.text


@pytest.mark.parametrize("source", SOURCES, ids=SOURCE_IDS)
async def test_a_temp_name_resolving_outside_the_folder_is_refused_and_published_as_an_error(
    transcription_service, temp_root, source, monkeypatch
):
    escaping = SimpleNamespace(uuid4=lambda: SimpleNamespace(hex="/../../escape"))
    monkeypatch.setattr(transcription_module, "uuid", escaping)
    (temp_root / "transcription_temp" / "trans_").mkdir(parents=True)

    socket = await _run({"taskId": "t-guard", "audioFormat": "wav", **source})

    assert not (temp_root / "escape.wav").exists()
    assert transcription_service.calls == []
    assert socket.sent == [
        {**socket.sent[0], "type": "transcription_error", "taskId": "t-guard", "errorCode": "transcription_failed"}
    ]
