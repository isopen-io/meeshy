"""
Un son reçu ne s'ouvre que dans un format que Meeshy connaît (#26415).

Les outils réels tournent ici : un double de ffprobe ne dirait rien de ce qu'il ouvre.
"""

import asyncio
import base64
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent / "src"))

from utils.media_input import (
    MEDIA_INPUT_OPTIONS,
    UnreadableRecording,
    admit_recording,
    media_input,
    write_recording,
)

pytestmark = pytest.mark.audio

TONE = ("-f", "lavfi", "-i", "sine=frequency=440:duration=1")

RECORDINGS = {
    "vocal.m4a": ("-c:a", "aac"),
    "vocal.mp4": ("-c:a", "aac"),
    "vocal.aac": ("-c:a", "aac", "-f", "adts"),
    "vocal.mp3": ("-c:a", "libmp3lame", "-metadata", "title=Bonjour"),
    "vocal.ogg": ("-c:a", "libopus"),
    "vocal.webm": ("-c:a", "libopus"),
    "vocal.wav": (),
    "vocal.flac": (),
    "vocal.aiff": (),
    "vocal.caf": ("-c:a", "pcm_s16le"),
}


def recorded(folder: Path, name: str) -> Path:
    path = folder / name
    subprocess.run(
        ["ffmpeg", "-v", "error", *TONE, *RECORDINGS[name], "-y", str(path)],
        check=True,
        timeout=30,
    )
    return path


@pytest.fixture
def other_format(tmp_path):
    """Un format que l'outil connaît, et que Meeshy ne reçoit pas."""
    recorded(tmp_path, "vocal.m4a")
    return b"ffconcat version 1.0\nfile vocal.m4a\nduration 1\n"


class TestEveryKnownRecordingIsAdmitted:
    @pytest.mark.parametrize("name", sorted(RECORDINGS))
    def test_a_real_recording_opens(self, tmp_path, name):
        path = recorded(tmp_path, name)
        assert admit_recording(path) == str(path)

    def test_a_container_named_after_another_opens(self, tmp_path):
        """Un client nomme `.wav` ce qui est un MP4 : le contenu décide, pas le nom."""
        path = tmp_path / "vocal-mal-nomme.wav"
        path.write_bytes(recorded(tmp_path, "vocal.m4a").read_bytes())
        assert admit_recording(path) == str(path)


class TestAnythingElseIsRefused:
    def test_the_tool_alone_would_open_it(self, tmp_path, other_format):
        """Sans la règle, l'outil l'ouvre : le refus vient donc de la règle."""
        path = tmp_path / "autre.mp3"
        path.write_bytes(other_format)
        opened = subprocess.run(["ffprobe", "-v", "error", "-i", str(path)], capture_output=True, timeout=30)
        assert opened.returncode == 0

    def test_another_format_is_refused(self, tmp_path, other_format):
        path = tmp_path / "autre.mp3"
        path.write_bytes(other_format)
        with pytest.raises(UnreadableRecording):
            admit_recording(path)

    @pytest.mark.parametrize("content", [b"", b"bonjour", bytes(4096)], ids=["vide", "texte", "zeros"])
    def test_what_is_no_recording_is_refused(self, tmp_path, content):
        path = tmp_path / "rien.mp3"
        path.write_bytes(content)
        with pytest.raises(UnreadableRecording):
            admit_recording(path)

    def test_a_missing_file_is_refused(self, tmp_path):
        with pytest.raises(UnreadableRecording):
            admit_recording(tmp_path / "absent.mp3")

    def test_a_missing_tool_refuses(self, tmp_path, monkeypatch):
        path = recorded(tmp_path, "vocal.wav")
        monkeypatch.setenv("PATH", str(tmp_path))
        with pytest.raises(UnreadableRecording):
            admit_recording(path)

    def test_a_refusal_never_names_the_file(self, tmp_path):
        path = tmp_path / "vocal-de-alice.mp3"
        path.write_bytes(b"bonjour")
        with pytest.raises(UnreadableRecording) as refused:
            admit_recording(path)
        assert "alice" not in str(refused.value)


class TestWriteRecording:
    def test_a_recording_is_written(self, tmp_path):
        content = recorded(tmp_path, "vocal.ogg").read_bytes()
        path = tmp_path / "recu.ogg"
        assert write_recording(path, content) == str(path)
        assert path.read_bytes() == content

    def test_a_refused_one_leaves_no_file(self, tmp_path, other_format):
        path = tmp_path / "recu.mp3"
        with pytest.raises(UnreadableRecording):
            write_recording(path, other_format)
        assert not path.exists()


class TestTheCommandCarriesTheRule:
    def test_the_options_come_before_the_file(self):
        assert media_input("a.mp3") == [*MEDIA_INPUT_OPTIONS, "-i", "a.mp3"]
        assert MEDIA_INPUT_OPTIONS[:2] == ("-protocol_whitelist", "file")


class TestEveryDoorRefusesAnotherFormat:
    """Chaque endroit qui écrit un son reçu passe par la même règle."""

    @pytest.fixture
    def fetcher(self, tmp_path, monkeypatch):
        import services.audio_fetcher as module

        monkeypatch.setattr(module, "TEMP_AUDIO_DIR", tmp_path / "temp")
        (tmp_path / "temp").mkdir()
        return module.AudioFetcherService()

    def test_the_fetcher_refuses_the_binary(self, fetcher, other_format, tmp_path):
        served = asyncio.run(fetcher.acquire_audio("a", audio_binary=other_format, audio_mime_type="audio/mpeg"))
        assert served == (None, "error")
        assert list((tmp_path / "temp").iterdir()) == []

    def test_the_fetcher_refuses_the_base64(self, fetcher, other_format, tmp_path):
        encoded = base64.b64encode(other_format).decode()
        served = asyncio.run(fetcher.acquire_audio("a", audio_base64=encoded, audio_mime_type="audio/mpeg"))
        assert served == (None, "error")
        assert list((tmp_path / "temp").iterdir()) == []

    def test_the_fetcher_keeps_a_real_recording(self, fetcher, tmp_path):
        content = recorded(tmp_path, "vocal.m4a").read_bytes()
        path, source = asyncio.run(fetcher.acquire_audio("a", audio_binary=content, audio_mime_type="audio/mp4"))
        assert source == "binary"
        assert Path(path).read_bytes() == content

    def test_the_fetcher_refuses_a_download(self, fetcher, other_format, tmp_path):
        class Response:
            status = 200
            headers = {"Content-Type": "audio/mpeg"}

            class content:
                @staticmethod
                async def iter_chunked(_size):
                    yield other_format

        assert asyncio.run(fetcher._save_response(Response(), "gate.meeshy.me", "a", "audio/mpeg")) is None
        assert list((tmp_path / "temp").iterdir()) == []

    def test_a_path_from_the_request_is_refused(self, tmp_path, other_format, monkeypatch):
        from utils.audio_path_guard import AudioPathRejected, guard_requested_audio_path

        monkeypatch.setenv("TRANSLATOR_AUDIO_PATH_ROOTS", str(tmp_path))
        path = tmp_path / "autre.mp3"
        path.write_bytes(other_format)
        with pytest.raises(AudioPathRejected):
            guard_requested_audio_path(str(path))

    @pytest.mark.parametrize("carried", ["binary", "base64"])
    def test_the_transcription_door_refuses(self, tmp_path, other_format, monkeypatch, carried):
        import services.zmq_transcription_handler as module

        monkeypatch.setattr("tempfile.gettempdir", lambda: str(tmp_path))
        service = SimpleNamespace(is_initialized=True, transcribe=AsyncMock())
        monkeypatch.setattr(module, "get_transcription_service", lambda: service, raising=False)
        handler = module.TranscriptionHandler(AsyncMock())
        handler._publish_transcription_error = AsyncMock()
        body = other_format
        source = {"_audioBinary": body} if carried == "binary" else {"audioData": base64.b64encode(body).decode()}
        asyncio.run(handler._handle_transcription_only_request({
            "messageId": "m", "attachmentId": "a", "audioFormat": "mp3", **source,
        }))
        service.transcribe.assert_not_awaited()
        handler._publish_transcription_error.assert_awaited_once()
        assert list((tmp_path / "transcription_temp").iterdir()) == []

    def test_the_voice_request_refuses(self, tmp_path, other_format):
        from services.voice_api.request_handler import RequestHandler

        handler = RequestHandler(temp_dir=str(tmp_path / "voix"))
        (tmp_path / "voix").mkdir(exist_ok=True)
        with pytest.raises(ValueError):
            asyncio.run(handler.save_audio_base64(base64.b64encode(other_format).decode(), persist=True))
        assert list((tmp_path / "voix").iterdir()) == []

    @pytest.mark.parametrize("gesture", ["handle_analyze", "handle_verify"])
    def test_the_voice_profile_refuses(self, tmp_path, other_format, gesture):
        from services.voice_profile_handler import VoiceProfileHandler

        clone = MagicMock()
        clone._get_audio_duration_ms = AsyncMock(return_value=60_000)
        handler = VoiceProfileHandler(voice_clone_service=clone)
        handler.temp_dir = tmp_path / "profil"
        handler.temp_dir.mkdir()
        answer = asyncio.run(getattr(handler, gesture)({
            "user_id": "65a1f0c2e4b0a1b2c3d4e5f6",
            "audio_data": base64.b64encode(other_format).decode(),
            "audio_format": "mp3",
            "existing_fingerprint": {"a": 1},
        }))
        assert answer["success"] is False
        clone._get_audio_duration_ms.assert_not_awaited()
        assert list(handler.temp_dir.iterdir()) == []

    def test_the_pipeline_job_refuses(self, tmp_path, other_format):
        from services.translation_pipeline_service import TranslationPipelineService

        job = SimpleNamespace(
            id="j", audio_path=None, audio_url=None, owns_audio=False,
            audio_base64=base64.b64encode(other_format).decode(),
        )
        pipeline = SimpleNamespace(audio_output_dir=tmp_path / "sortie")
        pipeline.audio_output_dir.mkdir()
        with pytest.raises(UnreadableRecording):
            asyncio.run(TranslationPipelineService._prepare_audio_input(pipeline, job))
        assert list(pipeline.audio_output_dir.iterdir()) == []
