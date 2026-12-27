"""
#18692 — le handler de profil vocal ne sert ni ne journalise le texte d'une
exception.

Le socket ZMQ n'est pas authentifié et la réponse part vers la passerelle,
qui la journalise et la relaie. Le texte d'une exception interne porte des
chemins disque et des messages de bibliothèques : il ne quitte pas le
processus. Attendu à chaque site : seul le NOM du type de l'exception est
journalisé, sans traceback, et une charge servie porte un libellé FIXE à la
place de `str(e)`, sans changer de forme.
"""

import base64
import logging
import sys
import tempfile
from pathlib import Path
from types import ModuleType, SimpleNamespace

import pytest

from fixtures.real_recording import REAL_RECORDING
import services.voice_profile_handler as module
from services.voice_profile_handler import (
    MIN_PROFILE_AUDIO_DURATION_MS,
    VoiceProfileHandler,
)

SENTINEL = "SENTINELLE-18692 /secret/path"
OBJECT_ID = "65a1f0c2b3d4e5f6a7b8c9d0"
AUDIO_B64 = base64.b64encode(REAL_RECORDING).decode()


class SecretLeakingError(RuntimeError):
    pass


def _boom(*_args, **_kwargs):
    raise SecretLeakingError(SENTINEL)


async def _aboom(*_args, **_kwargs):
    raise SecretLeakingError(SENTINEL)


class FakeCloneService:
    def __init__(self, create_model=None):
        self.create_model = create_model

    async def _get_audio_duration_ms(self, _path):
        return MIN_PROFILE_AUDIO_DURATION_MS

    async def _create_voice_model(self, **_kwargs):
        if self.create_model is not None:
            return await self.create_model()
        return SimpleNamespace(
            voice_characteristics=None,
            embedding=None,
            fingerprint=None,
            profile_id="vp_test",
            quality_score=0.9,
            total_duration_ms=MIN_PROFILE_AUDIO_DURATION_MS,
            embedding_path=None,
            generate_fingerprint=lambda: None,
        )

    async def _save_model_to_cache(self, _model):
        return None


class FailingTranscription:
    async def transcribe(self, **_kwargs):
        raise SecretLeakingError(SENTINEL)


class FailingTTS:
    async def synthesize(self, **_kwargs):
        raise SecretLeakingError(SENTINEL)


class SilentTTS:
    async def synthesize(self, **_kwargs):
        return None


class FailingTranslation:
    async def translate(self, **_kwargs):
        raise SecretLeakingError(SENTINEL)


@pytest.fixture
def isolated_tmp(tmp_path, monkeypatch):
    target = tmp_path / "tmp"
    target.mkdir()
    monkeypatch.setattr(tempfile, "tempdir", str(target))
    return target


@pytest.fixture
def fake_voice_clone_module(monkeypatch):
    fake = ModuleType("services.voice_clone_service")
    fake.VoiceFingerprint = SimpleNamespace(from_dict=_boom)
    fake.get_voice_analyzer = _boom
    monkeypatch.setitem(sys.modules, "services.voice_clone_service", fake)
    return fake


def _analyze_request(**extra):
    return {
        "type": "voice_profile_analyze",
        "request_id": "req-18692",
        "user_id": OBJECT_ID,
        "audio_data": AUDIO_B64,
        "audio_format": "wav",
        **extra,
    }


def _verify_request():
    return {
        "type": "voice_profile_verify",
        "request_id": "req-18692",
        "user_id": OBJECT_ID,
        "audio_data": AUDIO_B64,
        "audio_format": "wav",
        "existing_fingerprint": {"fingerprint_id": "vfp_x"},
    }


def _assert_log_carries_type_only(caplog, capsys):
    records = [r for r in caplog.records if r.name == module.__name__]
    assert records, "le site doit journaliser l'échec"
    assert any("SecretLeakingError" in r.getMessage() for r in records)
    for record in records:
        assert SENTINEL not in record.getMessage()
        assert "SENTINELLE-18692" not in record.getMessage()
        assert record.exc_info is None
        assert "Traceback" not in record.getMessage()
    assert "SENTINELLE-18692" not in caplog.text
    captured = capsys.readouterr()
    assert "SENTINELLE-18692" not in captured.out + captured.err


def _assert_payload_clean(result):
    assert "SENTINELLE-18692" not in repr(result)
    assert "/secret/path" not in repr(result)


async def test_invalid_base64_serves_a_fixed_label(isolated_tmp, monkeypatch):
    handler = VoiceProfileHandler(voice_clone_service=FakeCloneService())
    monkeypatch.setattr(base64, "b64decode", _boom)

    result = await handler.handle_analyze(_analyze_request())

    _assert_payload_clean(result)
    assert result["success"] is False
    assert result["error"] == module.INVALID_BASE64_AUDIO_ERROR
    assert result["error"] == "Invalid base64 audio data"


async def test_analyze_failure_serves_a_fixed_label(isolated_tmp):
    handler = VoiceProfileHandler(voice_clone_service=FakeCloneService(create_model=_aboom))

    result = await handler.handle_analyze(_analyze_request())

    _assert_payload_clean(result)
    assert result["success"] is False
    assert result["user_id"] == OBJECT_ID
    assert result["error"] == module.VOICE_PROFILE_ANALYZE_FAILED
    assert isinstance(result["error"], str) and result["error"]


async def test_analyze_failure_logs_the_type_only(isolated_tmp, caplog, capsys):
    handler = VoiceProfileHandler(voice_clone_service=FakeCloneService(create_model=_aboom))

    with caplog.at_level(logging.DEBUG, logger=module.__name__):
        await handler.handle_analyze(_analyze_request())

    _assert_log_carries_type_only(caplog, capsys)


async def test_transcription_failure_logs_the_type_only(isolated_tmp, caplog, capsys):
    handler = VoiceProfileHandler(
        voice_clone_service=FakeCloneService(),
        transcription_service=FailingTranscription(),
    )

    with caplog.at_level(logging.DEBUG, logger=module.__name__):
        result = await handler.handle_analyze(_analyze_request(include_transcription=True))

    assert result["success"] is True
    _assert_payload_clean(result)
    _assert_log_carries_type_only(caplog, capsys)


async def test_preview_generation_failure_logs_the_type_only(isolated_tmp, monkeypatch, caplog, capsys):
    handler = VoiceProfileHandler(voice_clone_service=FakeCloneService(), tts_service=SilentTTS())
    monkeypatch.setattr(handler, "_generate_voice_previews", _aboom)

    with caplog.at_level(logging.DEBUG, logger=module.__name__):
        result = await handler.handle_analyze(_analyze_request(generate_previews=True))

    assert result["success"] is True
    _assert_payload_clean(result)
    _assert_log_carries_type_only(caplog, capsys)


async def test_verify_failure_serves_a_fixed_label(isolated_tmp, monkeypatch):
    handler = VoiceProfileHandler(voice_clone_service=FakeCloneService())
    monkeypatch.setattr(handler, "_verify_fingerprint_match", _aboom)

    result = await handler.handle_verify(_verify_request())

    _assert_payload_clean(result)
    assert result["success"] is False
    assert result["user_id"] == OBJECT_ID
    assert result["error"] == module.VOICE_PROFILE_VERIFY_FAILED
    assert isinstance(result["error"], str) and result["error"]


async def test_verify_failure_logs_the_type_only(isolated_tmp, monkeypatch, caplog, capsys):
    handler = VoiceProfileHandler(voice_clone_service=FakeCloneService())
    monkeypatch.setattr(handler, "_verify_fingerprint_match", _aboom)

    with caplog.at_level(logging.DEBUG, logger=module.__name__):
        await handler.handle_verify(_verify_request())

    _assert_log_carries_type_only(caplog, capsys)


async def test_compare_failure_serves_a_fixed_label(isolated_tmp, fake_voice_clone_module):
    handler = VoiceProfileHandler()

    result = await handler.handle_compare({"fingerprint_a": {"a": 1}, "fingerprint_b": {"b": 2}})

    _assert_payload_clean(result)
    assert set(result) == {"success", "error"}
    assert result["success"] is False
    assert result["error"] == module.FINGERPRINT_COMPARE_FAILED
    assert isinstance(result["error"], str) and result["error"]


async def test_compare_failure_logs_the_type_only(isolated_tmp, fake_voice_clone_module, caplog, capsys):
    handler = VoiceProfileHandler()

    with caplog.at_level(logging.DEBUG, logger=module.__name__):
        await handler.handle_compare({"fingerprint_a": {"a": 1}, "fingerprint_b": {"b": 2}})

    _assert_log_carries_type_only(caplog, capsys)


async def test_preview_translation_failure_logs_the_type_only(isolated_tmp, caplog, capsys):
    handler = VoiceProfileHandler(tts_service=SilentTTS(), translation_service=FailingTranslation())

    with caplog.at_level(logging.DEBUG, logger=module.__name__):
        previews = await handler._generate_voice_previews(
            user_id=OBJECT_ID,
            source_audio_path=str(isolated_tmp / "src.wav"),
            source_text="bonjour",
            source_language="fr",
            target_languages=["en"],
        )

    assert previews == []
    _assert_log_carries_type_only(caplog, capsys)


async def test_preview_synthesis_failure_logs_the_type_only(isolated_tmp, caplog, capsys):
    handler = VoiceProfileHandler(tts_service=FailingTTS())

    with caplog.at_level(logging.DEBUG, logger=module.__name__):
        previews = await handler._generate_voice_previews(
            user_id=OBJECT_ID,
            source_audio_path=str(isolated_tmp / "src.wav"),
            source_text="",
            source_language="fr",
            target_languages=["en"],
        )

    assert previews == []
    _assert_log_carries_type_only(caplog, capsys)


async def test_fingerprint_match_failure_logs_the_type_only(isolated_tmp, fake_voice_clone_module, caplog, capsys):
    handler = VoiceProfileHandler()

    with caplog.at_level(logging.DEBUG, logger=module.__name__):
        result = await handler._verify_fingerprint_match(isolated_tmp / "a.wav", {"fingerprint_id": "vfp_x"})

    assert result == {"is_match": False, "similarity": 0.0}
    _assert_log_carries_type_only(caplog, capsys)
