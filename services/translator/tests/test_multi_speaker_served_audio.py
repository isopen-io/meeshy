"""
#21467 — l'audio traduit multi-locuteurs s'écrit sous la racine que
GET /v1/audio/{filename} sert (`OUTPUT_DIR/translated`), quel que soit le
répertoire courant du processus, et son nom comme son `audio_url` gardent
leur forme (`/audio/{messageId}_{attachmentId}_{langue}_multi.mp3`).
"""

import os
import subprocess
import sys
from types import SimpleNamespace

from fastapi import FastAPI

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from service_token import service_client  # noqa: E402

MESSAGE_ID = "6750a1b2c3d4e5f6a7b8c9d0"
ATTACHMENT_ID = "6750a1b2c3d4e5f6a7b8c9d1"
TARGET_LANG = "fr"
MULTI_NAME = f"{MESSAGE_ID}_{ATTACHMENT_ID}_{TARGET_LANG}_multi.mp3"
CONCATENATED = b"ID3-multi-speaker-concatenated"


def _fake_ffmpeg(monkeypatch):
    def run(cmd, **_kwargs):
        with open(cmd[-1], "wb") as produced:
            produced.write(CONCATENATED)
        return subprocess.CompletedProcess(cmd, 0, b"", b"")

    monkeypatch.setattr(subprocess, "run", run)


def _turn(tmp_path):
    turn_audio = tmp_path / "turn_0.mp3"
    turn_audio.write_bytes(b"ID3-turn")
    translation = SimpleNamespace(audio_path=str(turn_audio), translated_text="Bonjour", duration_ms=1200)
    return {"speaker_id": "s0", "translation": translation, "turn": None}


def _layout(tmp_path, monkeypatch):
    output_dir = tmp_path / "outputs"
    output_dir.mkdir()
    elsewhere = tmp_path / "process-cwd"
    elsewhere.mkdir()
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path / "uploads"))
    monkeypatch.setenv("OUTPUT_DIR", str(output_dir))
    monkeypatch.chdir(elsewhere)
    return output_dir


async def _produce(tmp_path, monkeypatch):
    from services.audio_pipeline.multi_speaker_processor import _concatenate_turns_in_order

    _fake_ffmpeg(monkeypatch)
    return await _concatenate_turns_in_order([_turn(tmp_path)], TARGET_LANG, MESSAGE_ID, ATTACHMENT_ID)


async def test_the_multi_speaker_audio_is_written_under_the_served_translated_root(tmp_path, monkeypatch):
    output_dir = _layout(tmp_path, monkeypatch)

    version = await _produce(tmp_path, monkeypatch)

    assert version is not None
    assert version.audio_path == str(output_dir / "translated" / MULTI_NAME)
    assert version.audio_url == f"/audio/{MULTI_NAME}"


async def test_the_announced_multi_speaker_audio_is_served_by_the_audio_route(tmp_path, monkeypatch):
    _layout(tmp_path, monkeypatch)
    version = await _produce(tmp_path, monkeypatch)
    from api.audio_api import create_audio_router

    app = FastAPI()
    app.include_router(create_audio_router())
    served_name = version.audio_url.removeprefix("/audio/")

    with service_client(app) as client:
        response = client.get(f"/v1/audio/{served_name}")

    assert response.status_code == 200
    assert response.content == CONCATENATED


def test_the_multi_speaker_name_passes_the_served_name_guard():
    from utils.audio_file_guard import AUDIO_FILE_NAME_PATTERN

    assert AUDIO_FILE_NAME_PATTERN.fullmatch(MULTI_NAME) is not None


def test_without_output_dir_the_served_root_stays_the_translator_outputs_audio(monkeypatch):
    from utils.served_audio_root import served_audio_root, served_translated_audio_dir

    monkeypatch.delenv("OUTPUT_DIR", raising=False)
    translator_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))

    assert os.path.abspath(served_audio_root()) == os.path.join(translator_root, "outputs", "audio")
    assert served_translated_audio_dir() == served_audio_root() / "translated"


def _translator_outputs_audio():
    return os.path.join(os.path.abspath(os.path.join(os.path.dirname(__file__), "..")), "outputs", "audio")


def test_without_output_dir_the_default_root_does_not_follow_the_process_cwd(tmp_path, monkeypatch):
    from utils.served_audio_root import served_audio_root

    monkeypatch.delenv("OUTPUT_DIR", raising=False)
    monkeypatch.chdir(tmp_path)

    assert os.path.normpath(served_audio_root()) == _translator_outputs_audio()


async def test_without_output_dir_the_produced_multi_speaker_audio_is_served_by_the_audio_route(tmp_path, monkeypatch):
    import shutil

    outputs_root = os.path.dirname(_translator_outputs_audio())
    outputs_existed = os.path.isdir(outputs_root)
    monkeypatch.delenv("OUTPUT_DIR", raising=False)
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path / "uploads"))
    monkeypatch.chdir(tmp_path)
    version = None
    try:
        version = await _produce(tmp_path, monkeypatch)
        from api.audio_api import create_audio_router

        app = FastAPI()
        app.include_router(create_audio_router())

        with service_client(app) as client:
            response = client.get(f"/v1/{version.audio_url.removeprefix('/')}")

        assert response.status_code == 200
        assert response.content == CONCATENATED
    finally:
        if version is not None and os.path.exists(version.audio_path):
            os.remove(version.audio_path)
        if not outputs_existed:
            shutil.rmtree(outputs_root, ignore_errors=True)
