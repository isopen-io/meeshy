"""
#19473 — un job de traduction vocale qui échoue sert une raison FIXE, jamais
le texte de son exception.

Le texte d'une exception interne porte des chemins disque, des messages de
bibliothèques, parfois des fragments de contenu. Il va au journal, et nulle
part ailleurs : ni `job.error`, ni `to_dict()` (donc le webhook et toute vue
qui le sérialise), ni la réponse ZMQ publiée vers la passerelle, ni la vue HTTP
d'état du job, ni l'exception que `translate_sync` relance à ses appelants.
Le type d'exception reste dans `error_code`, comme avant.
"""

import json
import os
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI

from services import translation_pipeline_service as pipeline_module
from services.translation_pipeline_service import JobStatus, TranslationJob, TranslationPipelineService
from services.zmq_voice_handler import VoiceHandler
from service_token import SERVICE_TOKEN, service_client

SENTINEL = "/secret/path SENTINELLE-19473"
OWNER_TOKEN = "Bearer owner-token-AAAAAAAA"
OWNER_ID = "user_AAAAAAAA"


class SecretLeakingError(RuntimeError):
    pass


@pytest.fixture
def pipeline(tmp_path):
    original = TranslationPipelineService._instance
    TranslationPipelineService._instance = None
    transcription = MagicMock()
    transcription.transcribe = AsyncMock(side_effect=SecretLeakingError(SENTINEL))
    service = TranslationPipelineService(
        max_concurrent_jobs=1,
        audio_output_dir=str(tmp_path),
        transcription_service=transcription,
    )
    yield service
    TranslationPipelineService._instance = original


async def _failed_job(pipeline, tmp_path) -> TranslationJob:
    audio = tmp_path / "input.wav"
    audio.write_bytes(b"fake_audio")
    job = TranslationJob(
        id="job_19473",
        user_id=OWNER_ID,
        audio_path=str(audio),
        target_languages=["fr"],
        generate_voice_clone=False,
    )
    pipeline._jobs[job.id] = job
    await pipeline._process_job(job.id, 0)
    return await pipeline.get_job(job.id)


async def test_a_failed_job_serves_a_fixed_reason_and_keeps_its_error_code(pipeline, tmp_path):
    job = await _failed_job(pipeline, tmp_path)

    assert job.status == JobStatus.FAILED
    assert "SENTINELLE-19473" not in job.error
    assert isinstance(job.error, str) and job.error
    assert job.error == pipeline_module.VOICE_JOB_FAILED
    assert job.error_code == "SecretLeakingError"


async def test_the_job_view_carries_no_fragment_of_the_exception(pipeline, tmp_path):
    job = await _failed_job(pipeline, tmp_path)

    view = json.dumps(job.to_dict())

    assert "SENTINELLE-19473" not in view
    assert "/secret/path" not in view


async def test_the_zmq_failure_response_carries_no_fragment_of_the_exception(pipeline, tmp_path):
    job = await _failed_job(pipeline, tmp_path)
    pub_socket = MagicMock()
    pub_socket.send = AsyncMock()
    handler = VoiceHandler(pub_socket=pub_socket)

    await handler._on_translation_job_completed(job)

    sent = pub_socket.send.await_args.args[0].decode("utf-8")
    response = json.loads(sent)
    assert response["type"] == "voice_translation_failed"
    assert "SENTINELLE-19473" not in sent
    assert response["errorCode"] == "SecretLeakingError"
    assert response["error"] == pipeline_module.VOICE_JOB_FAILED


async def test_the_http_status_view_carries_no_fragment_of_the_exception(pipeline, tmp_path):
    job = await _failed_job(pipeline, tmp_path)
    with patch.dict(os.environ, {"TRANSLATOR_SERVICE_TOKEN": SERVICE_TOKEN}):
        from api.voice_api import create_voice_api_router

        app = FastAPI()
        app.include_router(create_voice_api_router(translation_pipeline=pipeline))
        client = service_client(app)

        response = client.get(f"/api/v1/voice/job/{job.id}", headers={"Authorization": OWNER_TOKEN})

    assert response.status_code == 200
    assert response.json()["status"] == "failed"
    assert "SENTINELLE-19473" not in response.text
    assert response.json()["error"] == pipeline_module.VOICE_JOB_FAILED


async def test_translate_sync_raises_without_the_exception_text(pipeline, tmp_path):
    audio = tmp_path / "sync.wav"
    audio.write_bytes(b"fake_audio")
    await pipeline.initialize()
    try:
        with pytest.raises(Exception) as raised:
            await pipeline.translate_sync(
                user_id=OWNER_ID,
                audio_path=str(audio),
                target_languages=["fr"],
                generate_voice_clone=False,
            )
    finally:
        await pipeline.close()

    assert "SENTINELLE-19473" not in str(raised.value)
    assert pipeline_module.VOICE_JOB_FAILED in str(raised.value)


async def test_a_failed_language_serves_a_fixed_reason(tmp_path):
    original = TranslationPipelineService._instance
    TranslationPipelineService._instance = None
    transcription = MagicMock()
    transcription.transcribe = AsyncMock(
        return_value=SimpleNamespace(text="Hello", language="en", duration_ms=1000, confidence=0.9, segments=[])
    )
    service = TranslationPipelineService(
        max_concurrent_jobs=1,
        audio_output_dir=str(tmp_path),
        transcription_service=transcription,
    )
    try:
        await service.initialize()
        service.translation_stage.process_languages = AsyncMock(side_effect=SecretLeakingError(SENTINEL))
        audio = tmp_path / "lang.wav"
        audio.write_bytes(b"fake_audio")
        job = TranslationJob(
            id="job_19473_lang",
            user_id=OWNER_ID,
            audio_path=str(audio),
            target_languages=["fr"],
            generate_voice_clone=False,
        )
        service._jobs[job.id] = job

        await service._process_job(job.id, 0)

        served = (await service.get_job(job.id))._pipeline_result.translations["fr"]
    finally:
        await service.close()
        TranslationPipelineService._instance = original

    assert served["success"] is False
    assert "SENTINELLE-19473" not in json.dumps(served)
    assert served["error"] == pipeline_module.VOICE_LANGUAGE_FAILED
