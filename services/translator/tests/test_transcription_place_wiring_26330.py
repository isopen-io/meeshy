"""#26330 — câblage : la transcription publiée, le vocal cède sa place au suivant, même si l'envoi échoue."""
import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from services import zmq_audio_handler as mod
from utils.audio_admission import MESSAGE_VOICE, AudioAdmission


@pytest.mark.asyncio
@pytest.mark.parametrize("sending", [None, RuntimeError("zmq")])
async def test_a_vocal_is_transcribed_while_another_one_waits_for_its_voices(tmp_path, monkeypatch, sending):
    audio = tmp_path / "in.m4a"
    audio.write_bytes(b"AUDIO")
    voices, transcribed = asyncio.Event(), []

    async def process(**kwargs):
        transcribed.append(kwargs["attachment_id"])
        try:
            await kwargs["on_transcription_ready"]({"message_id": "m", "transcription": None})
        except RuntimeError:
            pass
        await voices.wait()
        raise RuntimeError("fin du témoin")

    fetcher = SimpleNamespace(acquire_audio=AsyncMock(return_value=(str(audio), "path")), cleanup_temp_file=lambda path: None)
    pipeline = SimpleNamespace(translation_service=object(), database_service=object(), process_audio_message=process)
    monkeypatch.setattr(mod, "AUDIO_FETCHER_AVAILABLE", True)
    monkeypatch.setattr(mod, "get_audio_fetcher", lambda: fetcher)
    monkeypatch.setattr(mod, "_retry_audio_pipeline_import", lambda: True)
    monkeypatch.setattr(mod, "get_audio_pipeline", lambda: pipeline, raising=False)
    handler = mod.AudioHandler.__new__(mod.AudioHandler)
    handler._publish_transcription_result = AsyncMock(side_effect=sending)
    handler._publish_audio_error = AsyncMock()
    admission = AudioAdmission(concurrency=1)

    def vocal(name):
        request = {"messageId": "b" * 24, "attachmentId": name * 24, "senderId": "c" * 24, "audioDurationMs": 1000}
        return asyncio.create_task(admission.run(MESSAGE_VOICE, lambda: handler._handle_audio_process_request(request)))

    tasks = [vocal("a"), vocal("d")]
    for _ in range(50):
        await asyncio.sleep(0)
    seen = list(transcribed)
    voices.set()
    await asyncio.gather(*tasks)

    assert seen == ["a" * 24, "d" * 24]


@pytest.mark.asyncio
@pytest.mark.parametrize("asked", ["task-de-la-passerelle", None])
async def test_the_answer_carries_the_task_number_of_the_gateway(monkeypatch, asked):
    monkeypatch.setattr(mod, "_retry_audio_pipeline_import", lambda: False)
    handler = mod.AudioHandler.__new__(mod.AudioHandler)
    handler._publish_audio_error = AsyncMock()

    await handler._handle_audio_process_request({"messageId": "b" * 24, "attachmentId": "a" * 24, **({"taskId": asked} if asked else {})})

    answered = handler._publish_audio_error.await_args.kwargs["task_id"]
    assert answered == asked if asked else len(answered) == 36


@pytest.mark.asyncio
async def test_a_vocal_abandoned_when_the_service_stops_leaves_no_file(tmp_path, monkeypatch):
    audio, forgotten, started = tmp_path / "in.m4a", [], asyncio.Event()

    async def process(**_):
        started.set()
        await asyncio.Event().wait()

    fetcher = SimpleNamespace(acquire_audio=AsyncMock(return_value=(str(audio), "binary")), cleanup_temp_file=forgotten.append)
    pipeline = SimpleNamespace(translation_service=object(), database_service=object(), process_audio_message=process)
    monkeypatch.setattr(mod, "AUDIO_FETCHER_AVAILABLE", True)
    monkeypatch.setattr(mod, "get_audio_fetcher", lambda: fetcher)
    monkeypatch.setattr(mod, "_retry_audio_pipeline_import", lambda: True)
    monkeypatch.setattr(mod, "get_audio_pipeline", lambda: pipeline, raising=False)
    handler = mod.AudioHandler.__new__(mod.AudioHandler)
    task = asyncio.create_task(handler._handle_audio_process_request(
        {"messageId": "b" * 24, "attachmentId": "a" * 24, "senderId": "c" * 24, "audioDurationMs": 1000}))
    await started.wait()
    task.cancel()

    with pytest.raises(asyncio.CancelledError):
        await task
    assert forgotten == [str(audio)]
