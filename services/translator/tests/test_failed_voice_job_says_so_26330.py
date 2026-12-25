"""#26330 — une traduction vocale qui échoue s'annonce comme un échec, et sa tâche ne laisse rien sur le disque."""

import base64
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from services import translation_pipeline_service as pipeline_module
from services.audio_pipeline.translation_stage import TranslatedAudioVersion
from services.translation_pipeline_service import JobStatus, TranslationJob, TranslationPipelineService
from services.voice_api.operation_handlers import OperationHandlers
from services.voice_api.voice_api_handler import VoiceAPIHandler
from services.zmq_voice_handler import VoiceHandler


@pytest.fixture
async def service(tmp_path):
    original = TranslationPipelineService._instance
    TranslationPipelineService._instance = None
    transcription = MagicMock()
    transcription.transcribe = AsyncMock(
        return_value=SimpleNamespace(text="Bonjour", language="fr", duration_ms=1000, confidence=0.9, segments=[])
    )
    made = TranslationPipelineService(max_concurrent_jobs=1, audio_output_dir=str(tmp_path), transcription_service=transcription)
    await made.initialize()
    yield made
    await made.close()
    TranslationPipelineService._instance = original


async def run(service, tmp_path, languages, translations, **job_fields):
    audio = tmp_path / "vocal.wav"
    audio.write_bytes(b"son")
    outcome = translations if isinstance(translations, Exception) else None
    service.translation_stage.process_languages = AsyncMock(return_value=translations, side_effect=outcome)
    job = TranslationJob(id="mshy_26330", user_id="u1", audio_path=str(audio), target_languages=languages, **job_fields)
    service._jobs[job.id] = job
    published = []

    async def send(frame):
        published.append(json.loads(frame))

    service.on_job_completed = lambda done: VoiceHandler._on_translation_job_completed(
        SimpleNamespace(pub_socket=SimpleNamespace(send=send)), done
    )
    await service._process_job(job.id, 0)
    return job, published[0], audio


@pytest.mark.parametrize("translations", [{}, RuntimeError("tts")])
async def test_when_no_language_succeeds_the_job_is_a_failure(service, tmp_path, translations):
    job, message, _ = await run(service, tmp_path, ["en"], translations)

    assert job.status == JobStatus.FAILED
    assert message["type"] == "voice_translation_failed"
    assert message["errorCode"] == "translation_failed"
    assert message["error"] == pipeline_module.VOICE_LANGUAGE_FAILED


async def test_a_failed_language_never_travels_as_an_empty_translation(service, tmp_path):
    served = {"en": TranslatedAudioVersion.text_only_version("en", "Hello")}

    job, message, _ = await run(service, tmp_path, ["en", "de"], served)

    assert message["type"] == "voice_translation_completed"
    assert [(t["targetLanguage"], t["translatedText"]) for t in message["result"]["translations"]] == [("en", "Hello")]
    assert job._pipeline_result.translations["de"]["success"] is False


@pytest.mark.parametrize("translations", [{"en": TranslatedAudioVersion.text_only_version("en", "Hello")}, RuntimeError("tts")])
async def test_an_owned_input_leaves_the_disk_with_its_job(service, tmp_path, translations):
    _, _, audio = await run(service, tmp_path, ["en"], translations, owns_audio=True)

    assert not audio.exists()


async def test_the_translated_sound_travels_with_its_text(service, tmp_path):
    track = tmp_path / "piste.opus"
    track.write_bytes(b"voix anglaise")
    spoken = TranslatedAudioVersion(
        language="en", translated_text="Hello", audio_path=str(track), audio_url="/outputs/x.opus", duration_ms=900,
        format="opus", voice_cloned=False, voice_quality=0.0, processing_time_ms=1, audio_mime_type="audio/opus",
    )

    job, message, _ = await run(service, tmp_path, ["en"], {"en": spoken})

    entry = message["result"]["translations"][0]
    assert base64.b64decode(entry["audioBase64"]) == b"voix anglaise"
    assert entry["audioMimeType"] == "audio/opus"
    assert job.result["translations"][0]["audioBase64"] is None


@pytest.mark.parametrize("sent_to_gateway,kept", [(True, False), (False, True)])
async def test_a_track_the_gateway_received_leaves_the_translator(service, tmp_path, sent_to_gateway, kept):
    track = tmp_path / "piste.opus"
    track.write_bytes(b"voix")
    spoken = TranslatedAudioVersion(
        language="en", translated_text="Hello", audio_path=str(track), audio_url="/x", duration_ms=1, format="opus",
        voice_cloned=False, voice_quality=0.0, processing_time_ms=1, audio_mime_type="audio/opus",
    )

    _, message, _ = await run(service, tmp_path, ["en"], {"en": spoken}, forgets_tracks=sent_to_gateway)

    assert base64.b64decode(message["result"]["translations"][0]["audioBase64"]) == b"voix"
    assert track.exists() is kept


async def test_a_job_received_from_the_gateway_forgets_what_it_sent_back():
    submit_job = AsyncMock(return_value=SimpleNamespace(id="j"))
    handler = OperationHandlers.__new__(OperationHandlers)
    handler.translation_pipeline = SimpleNamespace(submit_job=submit_job)

    await handler.handle_translate_async("/a", ["en"], "fr", "u1", False, None, 1, job_id="j", owns_audio=True)

    assert submit_job.await_args.kwargs["owns_audio"] is True
    assert submit_job.await_args.kwargs["forgets_tracks"] is True


async def test_the_job_carries_the_id_its_requester_recorded(service):
    recorded = "3f2b8a52-3c1e-4a55-9d2f-0a5e6f7b8c9d"

    first = await service.submit_job(user_id="u1", audio_path="/a", target_languages=["en"], job_id=recorded)
    again = await service.submit_job(user_id="u1", audio_path="/a", target_languages=["en"], job_id=recorded)
    foreign = await service.submit_job(user_id="u1", audio_path="/a", target_languages=["en"], job_id="../etc")

    assert first.id == recorded and again is first
    assert foreign.id.startswith("mshy_")


async def test_an_input_the_job_does_not_own_stays(service, tmp_path):
    _, _, audio = await run(service, tmp_path, ["en"], {"en": TranslatedAudioVersion.text_only_version("en", "Hello")})

    assert audio.exists()


async def _announcements(service, tmp_path, announces_to):
    audio, frames = tmp_path / "vocal.wav", []
    audio.write_bytes(b"son")

    async def process_languages(on_translation_ready=None, **_):
        for follows in (True, False):
            if on_translation_ready:
                await on_translation_ready({
                    "translation": TranslatedAudioVersion.text_only_version("en", "Hello"), "sound_follows": follows,
                })
        return {"en": TranslatedAudioVersion.text_only_version("en", "Hello")}

    async def send(frame):
        frames.append(json.loads(frame))

    service.translation_stage.process_languages = process_languages
    service.on_job_completed = None
    service.on_text_ready = lambda job, text: VoiceHandler._on_translated_text_ready(
        SimpleNamespace(pub_socket=SimpleNamespace(send=send)), job, text
    )
    job = TranslationJob(
        id="j1", user_id="u1", audio_path=str(audio), target_languages=["en"], announces_to=announces_to,
    )
    service._jobs[job.id] = job
    await service._process_job(job.id, 0)
    return frames


async def test_the_translated_text_reaches_its_piece_before_the_voice(service, tmp_path):
    frames = await _announcements(service, tmp_path, {"messageId": "m1", "attachmentId": "a1"})

    assert [(f["type"], f["messageId"], f["attachmentId"], f["language"]) for f in frames] == [
        ("audio_translations_progressive", "m1", "a1", "en")
    ]
    assert frames[0]["translatedAudio"]["translatedText"] == "Hello"
    assert frames[0]["translatedAudio"]["textOnly"] is True


async def test_a_job_without_a_piece_announces_no_text(service, tmp_path):
    assert await _announcements(service, tmp_path, None) == []


async def test_the_piece_travels_from_the_request_to_the_job():
    piece = {"messageId": "m1", "attachmentId": "a1"}
    submit_job = AsyncMock(return_value=SimpleNamespace(id="j"))
    operations = OperationHandlers.__new__(OperationHandlers)
    operations.translation_pipeline = SimpleNamespace(submit_job=submit_job)
    handler = VoiceAPIHandler.__new__(VoiceAPIHandler)
    handler.operation_handlers = operations
    handler.request_handler = SimpleNamespace(
        validate_translate_request=lambda _: (True, None, None), save_audio_base64=AsyncMock(return_value="/a"),
    )

    await handler._handle_translate_async({"userId": "u1", "audioBase64": "c29u", "targetLanguages": ["en"], "announcesTo": piece})

    assert submit_job.await_args.kwargs["announces_to"] == piece
