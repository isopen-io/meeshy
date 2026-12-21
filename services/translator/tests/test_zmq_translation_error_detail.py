"""
#24668 (sites ZMQ) — un échec de traduction du pool ZMQ ne porte jamais le
texte d'une exception dans son champ `error`.

Les sous-titres d'appel en direct passent par ce pool : un message d'exception
de tokenizer ou de modèle peut CITER le texte d'entrée, c'est-à-dire la parole
d'un appel. Le champ `error` d'un résultat porte un libellé fixe ; le journal
du pool reste sous `shown()` (#16682 : silence pour un sous-titre, diagnostic
pour un message ordinaire déclaré). La forme ne bouge pas : mêmes clés, `error`
reste une chaîne, `translatedText` reste l'original (#3663).

Il en va de même du `health_check` du serveur ZMQ : un libellé fixe, jamais le
texte de l'exception, et un journal qui ne dit que le NOM du type.
"""

import json
import logging
from unittest.mock import AsyncMock, MagicMock, create_autospec

import pytest

from services.zmq_models import TranslationTask
from services.zmq_pool import translation_processor as tp
import services.zmq_server_core as server_core
from services.translation_ml_service import TranslationMLService

SENTINEL = "SENTINELLE-24668-ZMQ"
CAPTION = "on se retrouve demain chez Amina à 9h"
LEAKING_MESSAGE = f"{SENTINEL} tokenizer failed on input: '{CAPTION}'"

ORDINARY_ID = "a" * 24
CAPTION_ID = "call-caption:call123:1500"


class SecretLeakingError(RuntimeError):
    pass


def _task(message_id: str, text: str = CAPTION) -> TranslationTask:
    return TranslationTask(
        task_id=f"task-{message_id}",
        message_id=message_id,
        text=text,
        source_language="fr",
        target_languages=["en"],
        conversation_id="b" * 24,
    )


def _failing_service() -> TranslationMLService:
    service = create_autospec(TranslationMLService, instance=True)
    service.translate_with_structure.side_effect = SecretLeakingError(LEAKING_MESSAGE)
    service._ml_translate_batch.side_effect = SecretLeakingError(LEAKING_MESSAGE)
    return service


def _recording_publish():
    published = []

    async def publish(task_id, result, target_language):
        published.append((task_id, result, target_language))

    return publish, published


def _assert_fixed_error(result: dict) -> None:
    assert isinstance(result["error"], str)
    assert SENTINEL not in json.dumps(result)
    assert "tokenizer failed" not in json.dumps(result)
    assert "caractères tus" not in result["error"]
    assert result["error"] == tp.TRANSLATION_FAILED_ERROR


def _assert_type_only_in_logs(caplog, capsys) -> None:
    assert SENTINEL not in caplog.text
    assert "tokenizer failed" not in caplog.text
    assert "SecretLeakingError" in caplog.text
    assert all(record.exc_info is None for record in caplog.records)
    captured = capsys.readouterr()
    assert SENTINEL not in captured.out
    assert SENTINEL not in captured.err


def _assert_caption_logs_stay_silent(caplog, capsys, message_id: str) -> None:
    """Le journal du pool suit `shown()` (#16682) : un sous-titre d'appel n'y
    laisse que sa longueur ; un message ordinaire DÉCLARÉ garde son diagnostic,
    décision gardée par `test_call_caption_publish_regime.py`."""
    if message_id != CAPTION_ID:
        return
    assert SENTINEL not in caplog.text
    assert CAPTION not in caplog.text
    captured = capsys.readouterr()
    assert SENTINEL not in captured.out
    assert SENTINEL not in captured.err


def test_the_failure_label_is_a_fixed_string():
    assert isinstance(tp.TRANSLATION_FAILED_ERROR, str)
    assert tp.TRANSLATION_FAILED_ERROR
    assert SENTINEL not in tp.TRANSLATION_FAILED_ERROR


@pytest.mark.parametrize("message_id", [ORDINARY_ID, CAPTION_ID])
async def test_single_translation_failure_publishes_a_fixed_error(message_id, monkeypatch, caplog, capsys):
    monkeypatch.setattr(
        tp, "_translate_single_language", AsyncMock(side_effect=SecretLeakingError(LEAKING_MESSAGE))
    )
    publish, published = _recording_publish()
    task = _task(message_id)

    with caplog.at_level(logging.DEBUG):
        results = await tp.process_single_translation(
            task=task,
            worker_name="w1",
            translation_service=_failing_service(),
            translation_cache=None,
            publish_func=publish,
        )

    assert results == []
    assert len(published) == 1
    _, result, target = published[0]
    assert target == "en"
    assert result["messageId"] == message_id
    assert result["translatedText"] == task.text
    _assert_fixed_error(result)
    _assert_caption_logs_stay_silent(caplog, capsys, message_id)


@pytest.mark.parametrize("message_id", [ORDINARY_ID, CAPTION_ID])
async def test_batch_translation_failure_publishes_a_fixed_error(message_id, caplog, capsys):
    service = _failing_service()
    publish, published = _recording_publish()
    tasks = [_task(message_id), _task(message_id, text="et toi ?")]

    with caplog.at_level(logging.DEBUG):
        completed = await tp.process_batch_translation(
            tasks=tasks,
            worker_name="w1",
            translation_service=service,
            publish_func=publish,
        )

    assert completed == 0
    assert len(published) == len(tasks)
    for (_, result, target), task in zip(published, tasks):
        assert target == "en"
        assert result["translatedText"] == task.text
        _assert_fixed_error(result)
    _assert_caption_logs_stay_silent(caplog, capsys, message_id)


@pytest.mark.parametrize("message_id", [ORDINARY_ID, CAPTION_ID])
async def test_single_language_failure_returns_a_fixed_error(message_id, caplog, capsys):
    service = _failing_service()
    task = _task(message_id)

    with caplog.at_level(logging.DEBUG):
        result = await tp._translate_single_language(task, "en", "w1", service, None)

    assert result["modelType"] == "fallback"
    assert result["confidenceScore"] == 0.0
    assert result["translatedText"] == task.text
    _assert_fixed_error(result)
    _assert_caption_logs_stay_silent(caplog, capsys, message_id)


def test_the_health_failure_label_is_a_fixed_string():
    assert isinstance(server_core.ZMQ_SERVER_HEALTH_CHECK_FAILED, str)
    assert server_core.ZMQ_SERVER_HEALTH_CHECK_FAILED
    assert SENTINEL not in server_core.ZMQ_SERVER_HEALTH_CHECK_FAILED


async def test_server_health_check_failure_returns_a_fixed_error(caplog, capsys):
    server = server_core.ZMQTranslationServer.__new__(server_core.ZMQTranslationServer)
    server.get_stats = MagicMock(side_effect=SecretLeakingError(LEAKING_MESSAGE))

    with caplog.at_level(logging.DEBUG):
        health = await server.health_check()

    assert SENTINEL not in json.dumps(health)
    assert health == {
        "status": "unhealthy",
        "error": server_core.ZMQ_SERVER_HEALTH_CHECK_FAILED,
    }
    _assert_type_only_in_logs(caplog, capsys)
