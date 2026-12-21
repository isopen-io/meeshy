"""
#24668 (QA) — ce qui part sur le FIL quand le pool ZMQ échoue.

Le témoin du lot regarde le résultat remis à `publish_func`. Celui-ci regarde
ce que le VRAI publieur (`TranslationHandler._publish_translation_result`)
écrit sur le socket PUB : aucun octet n'y porte le texte de l'exception, pour
un message ordinaire comme pour un sous-titre d'appel, en direct comme en lot.
"""

from unittest.mock import AsyncMock, MagicMock, create_autospec

import pytest

from services.zmq_models import TranslationTask
from services.zmq_pool import translation_processor as tp
from services.zmq_translation_handler import TranslationHandler
from services.translation_ml_service import TranslationMLService

SENTINEL = "SENTINELLE-24668-FIL"
LEAKING_MESSAGE = f"{SENTINEL} tokenizer failed on input"

ORDINARY_ID = "c" * 24
CAPTION_ID = "call-caption:call456:3000"


def _task(message_id: str, text: str = "on se voit demain") -> TranslationTask:
    return TranslationTask(
        task_id=f"task-{message_id}",
        message_id=message_id,
        text=text,
        source_language="fr",
        target_languages=["en"],
        conversation_id="d" * 24,
    )


def _failing_service() -> TranslationMLService:
    service = create_autospec(TranslationMLService, instance=True)
    service.translate_with_structure.side_effect = RuntimeError(LEAKING_MESSAGE)
    service._ml_translate_batch.side_effect = RuntimeError(LEAKING_MESSAGE)
    return service


def _handler_on_a_recording_socket():
    pub_socket = MagicMock()
    pub_socket.send = AsyncMock()
    handler = TranslationHandler(pool_manager=MagicMock(), pub_socket=pub_socket)
    return handler, pub_socket


def _sent_bytes(pub_socket) -> list:
    return [call.args[0] for call in pub_socket.send.await_args_list]


@pytest.mark.parametrize("message_id", [ORDINARY_ID, CAPTION_ID])
async def test_a_single_failure_puts_no_exception_text_on_the_wire(message_id, monkeypatch):
    monkeypatch.setattr(
        tp, "_translate_single_language", AsyncMock(side_effect=RuntimeError(LEAKING_MESSAGE))
    )
    handler, pub_socket = _handler_on_a_recording_socket()

    await tp.process_single_translation(
        task=_task(message_id),
        worker_name="w1",
        translation_service=_failing_service(),
        translation_cache=None,
        publish_func=handler._publish_translation_result,
    )

    assert all(SENTINEL.encode() not in frame for frame in _sent_bytes(pub_socket))


@pytest.mark.parametrize("message_id", [ORDINARY_ID, CAPTION_ID])
async def test_a_batch_failure_puts_no_exception_text_on_the_wire(message_id):
    handler, pub_socket = _handler_on_a_recording_socket()

    await tp.process_batch_translation(
        tasks=[_task(message_id), _task(message_id, text="et toi ?")],
        worker_name="w1",
        translation_service=_failing_service(),
        publish_func=handler._publish_translation_result,
    )

    assert all(SENTINEL.encode() not in frame for frame in _sent_bytes(pub_socket))


@pytest.mark.parametrize("message_id", [ORDINARY_ID, CAPTION_ID])
async def test_a_single_language_failure_puts_no_exception_text_on_the_wire(message_id):
    handler, pub_socket = _handler_on_a_recording_socket()

    await tp.process_single_translation(
        task=_task(message_id),
        worker_name="w1",
        translation_service=_failing_service(),
        translation_cache=None,
        publish_func=handler._publish_translation_result,
    )

    assert all(SENTINEL.encode() not in frame for frame in _sent_bytes(pub_socket))
