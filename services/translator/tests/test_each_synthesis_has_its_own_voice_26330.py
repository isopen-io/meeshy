"""#26330 — chaque synthèse parle avec SA voix : celle qu'on lui donne, sinon celle du modèle."""

import asyncio
import os
import threading
import types
from unittest.mock import AsyncMock

import pytest

import services.redis_service as redis_module
from services.tts.backends.chatterbox_backend import ChatterboxBackend
from services.tts.models import TTS_MODEL_INFO, TTSModel
from services.tts.synthesizer import UnifiedTTSResult
from services.tts.tts_service import UnifiedTTSService


class Model:
    """Le contrat de `ChatterboxMultilingualTTS` : `generate` sans référence relit `self.conds`."""

    sr = 24000

    def __init__(self):
        self.conds = types.SimpleNamespace(voice="modèle")
        self.spoken = []

    def prepare_conditionals(self, path, exaggeration=0.5):
        self.conds = types.SimpleNamespace(voice=path)

    def generate(self, text, audio_prompt_path=None, **_):
        if audio_prompt_path:
            self.prepare_conditionals(audio_prompt_path)
        self.spoken.append((text, self.conds.voice))
        return b"onde"


@pytest.fixture
def backend(monkeypatch):
    model = Model()
    made = ChatterboxBackend(device="cpu")
    made._initialized = made._initialized_multilingual = True
    monkeypatch.setattr(made, "_get_model", lambda _id: model)
    monkeypatch.setattr("utils.wav_write.write_wav", lambda *_: None)
    made.model = model
    return made


async def say(backend, tmp_path, text, language, **voice):
    await backend.synthesize(text=text, language=language, output_path=str(tmp_path / "s.wav"), auto_optimize_params=False, **voice)


@pytest.mark.parametrize("language", ["fr", "en"])
async def test_a_voice_never_outlives_its_own_synthesis(backend, tmp_path, language):
    reference = tmp_path / "personne.wav"
    reference.write_bytes(b"son")

    await say(backend, tmp_path, "par fichier", language, speaker_audio_path=str(reference))
    await say(backend, tmp_path, "sans voix", language)
    await say(backend, tmp_path, "par empreinte", language, conditionals=types.SimpleNamespace(voice="empreinte"))
    await say(backend, tmp_path, "sans voix encore", language)

    assert backend.model.spoken == [
        ("par fichier", str(reference)),
        ("sans voix", "modèle"),
        ("par empreinte", "empreinte"),
        ("sans voix encore", "modèle"),
    ]


async def test_preparing_a_voice_leaves_the_model_its_own(backend, tmp_path):
    reference = tmp_path / "personne.wav"
    reference.write_bytes(b"son")

    prepared, _ = await backend.prepare_voice_conditionals(str(reference))
    await say(backend, tmp_path, "sans voix", "fr")

    assert prepared.voice == str(reference)
    assert backend.model.spoken == [("sans voix", "modèle")]


async def test_simultaneous_first_uses_load_the_model_once(monkeypatch):
    made = ChatterboxBackend(device="cpu")
    loads = []

    async def load():
        loads.append(threading.get_ident())
        await asyncio.sleep(0.02)
        made._initialized_multilingual = True
        return True

    monkeypatch.setattr(made, "_load_multilingual", load, raising=False)
    made._initialized_multilingual = False

    assert await asyncio.gather(*(made.initialize_multilingual() for _ in range(4))) == [True] * 4
    assert len(loads) == 1


@pytest.mark.parametrize("track_kept,synthesised", [(True, 1), (False, 2)])
async def test_a_kept_sound_is_served_only_while_its_file_exists(monkeypatch, tmp_path, track_kept, synthesised):
    track = tmp_path / "piste.opus"
    kept = {}

    async def read(_self, key):
        return kept.get(key)

    async def write(_self, key, _ttl, value):
        kept[key] = value

    model = TTSModel.CHATTERBOX
    monkeypatch.setattr(redis_module, "RedisService", type("Redis", (), {"get": read, "setex": write}))
    monkeypatch.setattr("services.task_privacy.cache_allowed", lambda: True)
    service = UnifiedTTSService.__new__(UnifiedTTSService)
    service.model_manager = types.SimpleNamespace(active_model=model)
    service.requested_model, service.default_format = model, "opus"

    async def speak(**_):
        track.write_bytes(b"onde")
        return UnifiedTTSResult(
            audio_path=str(track), audio_url="/x", duration_ms=1, format="opus", language="en", voice_cloned=False,
            voice_quality=0.0, processing_time_ms=1, text_length=5, model_used=model, model_info=TTS_MODEL_INFO[model],
        )

    service.synthesize_with_voice = AsyncMock(side_effect=speak)
    await service.synthesize(text="Hello", language="en")
    if not track_kept:
        track.unlink()

    served = await service.synthesize(text="Hello", language="en")

    assert os.path.exists(served.audio_path)
    assert service.synthesize_with_voice.await_count == synthesised
