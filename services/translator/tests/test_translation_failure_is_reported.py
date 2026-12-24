"""#26284 — le translator DIT ses échecs, et une tâche finie redevient relançable.

Une langue abandonnée (budget d'inférence dépassé, refus de qualité) était
journalisée « PAS D'ENVOI à la Gateway » puis oubliée : la passerelle ne voyait
qu'un silence, repoussait la même tâche, et chaque renvoi était ignoré « déjà en
vol » jusqu'à une échéance que rien n'avançait. La langue ne partait jamais.

Tout est négocié par `acceptsErrorCodes` : une passerelle plus ancienne garde le
silence d'avant, qu'elle ne saurait pas distinguer d'une panne.
"""

import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from services.zmq_models import TranslationTask
from services.zmq_pool import translation_processor as tp
from services.zmq_pool.zmq_pool_manager import TranslationPoolManager
from services.zmq_translation_handler import TranslationHandler

ALL_CODES = (
    "UNSUPPORTED_LANGUAGE",
    "TRANSLATION_REJECTED",
    "TRANSLATION_FAILED",
    "TRANSLATION_IN_PROGRESS",
)
SECRET = "un texte que nul journal ne doit porter"


def _task(targets=("en",), accepts=ALL_CODES, task_id="task-1"):
    return TranslationTask(
        task_id=task_id,
        message_id="a" * 24,
        text=SECRET,
        source_language="fr",
        target_languages=list(targets),
        conversation_id="b" * 24,
        model_type="medium",
        accepted_error_codes=tuple(accepts),
    )


def _handler(pool=None):
    pub_socket = MagicMock()
    pub_socket.send = AsyncMock()
    return TranslationHandler(pool_manager=pool or MagicMock(), pub_socket=pub_socket), pub_socket


def _sent(pub_socket):
    return [json.loads(call.args[0].decode("utf-8")) for call in pub_socket.send.call_args_list]


def _service(outcomes):
    async def translate_with_structure(target_language, **_):
        outcome = outcomes[target_language]
        if isinstance(outcome, Exception):
            raise outcome
        return outcome

    return SimpleNamespace(translate_with_structure=translate_with_structure)


OK = {"translated_text": "Hello", "confidence": 0.95}
REJECTED = {"translated_text": "x", "error": "rejetée", "error_code": "TRANSLATION_REJECTED"}
UNAVAILABLE = {"translated_text": "x", "error": "indisponible"}


async def _run(handler, task, outcomes, batch=False):
    if batch:
        await tp.process_batch_translation(
            tasks=[task], worker_name="w", translation_service=_service(outcomes),
            publish_func=handler._publish_translation_result,
        )
        return
    await tp.process_single_translation(
        task=task, worker_name="w", translation_service=_service(outcomes),
        translation_cache=None, publish_func=handler._publish_translation_result,
    )


@pytest.mark.unit
@pytest.mark.parametrize("batch", [False, True], ids=["seule", "lot"])
@pytest.mark.parametrize("outcome,code", [
    (asyncio.TimeoutError(), "TRANSLATION_FAILED"),
    (RuntimeError(SECRET), "TRANSLATION_FAILED"),
    (UNAVAILABLE, "TRANSLATION_FAILED"),
    (REJECTED, "TRANSLATION_REJECTED"),
    ({"translated_text": "", "confidence": 0.95}, "TRANSLATION_REJECTED"),
], ids=["delai", "exception", "modele-indisponible", "qualite", "vide"])
async def test_a_lost_language_is_reported_with_its_reason(outcome, code, batch):
    handler, pub_socket = _handler()

    await _run(handler, _task(["es"]), {"es": outcome}, batch)

    sent = _sent(pub_socket)
    assert [(m["type"], m["taskId"], m["targetLanguage"], m["errorCode"]) for m in sent] == [
        ("translation_error", "task-1", "es", code)
    ]
    assert sent[0]["messageId"] == "a" * 24
    assert sent[0]["conversationId"] == "b" * 24
    assert SECRET not in json.dumps(sent)


@pytest.mark.unit
async def test_the_other_languages_of_the_task_still_arrive():
    handler, pub_socket = _handler()

    await _run(handler, _task(["en", "es"]), {"en": OK, "es": REJECTED})

    assert [m["type"] for m in _sent(pub_socket)] == ["translation_completed", "translation_error"]


@pytest.mark.unit
@pytest.mark.parametrize("accepts", [(), ("UNSUPPORTED_LANGUAGE",)], ids=["aucune-annonce", "passerelle-d-avant"])
@pytest.mark.parametrize("outcome", [asyncio.TimeoutError(), REJECTED], ids=["delai", "qualite"])
async def test_an_older_gateway_keeps_the_silence(outcome, accepts):
    handler, pub_socket = _handler()

    await _run(handler, _task(["es"], accepts=accepts), {"es": outcome})

    assert _sent(pub_socket) == []


def _request(accepts=ALL_CODES):
    return {
        "type": "translation", "taskId": "task-1", "messageId": "a" * 24, "text": SECRET,
        "sourceLanguage": "fr", "targetLanguages": ["en"], "conversationId": "b" * 24,
        "acceptsErrorCodes": list(accepts),
    }


@pytest.mark.unit
async def test_a_push_repeated_while_the_task_is_held_is_answered_in_progress():
    pool = SimpleNamespace(enqueue_task=AsyncMock(return_value=True))
    handler, pub_socket = _handler(pool)

    await handler._handle_translation_request(_request())
    await handler._handle_translation_request(_request())

    assert pool.enqueue_task.await_count == 1
    assert [m["errorCode"] for m in _sent(pub_socket)] == ["TRANSLATION_IN_PROGRESS"]


@pytest.mark.unit
async def test_a_push_repeated_by_an_older_gateway_stays_unanswered():
    handler, pub_socket = _handler(SimpleNamespace(enqueue_task=AsyncMock(return_value=True)))

    await handler._handle_translation_request(_request(accepts=()))
    await handler._handle_translation_request(_request(accepts=()))

    assert _sent(pub_socket) == []


@pytest.mark.unit
def test_a_repeated_push_extends_the_claim_of_a_task_that_waits_in_the_queue():
    """Production, 2026-12-23 : une langue seule réserve 75 s ; la file en faisait
    attendre 150, et le troisième renvoi était traduit une seconde fois."""
    handler, _ = _handler()
    assert handler.claim_inflight("t", ttl_s=75.0, now_s=0.0) is True
    for now in range(30, 600, 30):
        assert handler.claim_inflight("t", ttl_s=75.0, now_s=float(now), extend=True) is False


@pytest.mark.unit
@pytest.mark.parametrize("accepts,expected", [(ALL_CODES, 1), ((), 2)], ids=["lit-en-cours", "plus-ancienne"])
async def test_only_a_gateway_that_reads_in_progress_has_its_claim_extended(accepts, expected, monkeypatch):
    """Essai croisé du 2026-12-24 : une réserve prolongée absorbait les cinq renvois
    d'une passerelle plus ancienne, et 13 langues sur 54 ne partaient plus."""
    pool = SimpleNamespace(enqueue_task=AsyncMock(return_value=True))
    handler, _ = _handler(pool)
    clock = {"now": 0.0}
    monkeypatch.setattr("services.zmq_translation_handler.time.monotonic", lambda: clock["now"])

    for now in (0.0, 30.0, 60.0, 90.0):
        clock["now"] = now
        await handler._handle_translation_request(_request(accepts=accepts))

    assert pool.enqueue_task.await_count == expected


@pytest.mark.unit
def test_a_claim_never_outlives_its_ceiling():
    """Une tâche perdue sans avoir été libérée ne bloque pas ses relances pour toujours."""
    handler, _ = _handler()
    accepted = [now for now in range(0, 3 * 3600, 30) if handler.claim_inflight("t", ttl_s=75.0, now_s=float(now), extend=True)]
    assert accepted[0] == 0
    assert 600 < accepted[1] <= 3600


def _pool():
    return TranslationPoolManager(
        normal_workers=1, any_workers=1, translation_service=None, enable_dynamic_scaling=False
    )


@pytest.mark.unit
@pytest.mark.parametrize("fails", [False, True], ids=["finie", "en-erreur"])
async def test_a_finished_task_can_be_pushed_again(fails):
    pool = _pool()
    pool.enqueue_task = AsyncMock(return_value=True)
    handler, _ = _handler(pool)
    pool._process_single_translation = AsyncMock(side_effect=RuntimeError("x") if fails else None)

    await handler._handle_translation_request(_request())
    await pool._process_task(pool.enqueue_task.await_args.args[0], "w")
    await handler._handle_translation_request(_request())

    assert pool.enqueue_task.await_count == 2


@pytest.mark.unit
async def test_a_finished_batch_frees_each_of_its_tasks():
    pool = _pool()
    handler, _ = _handler(pool)
    pool._process_batch_translation = AsyncMock()
    tasks = [_task(task_id="t1"), _task(task_id="t2")]
    for task in tasks:
        handler.claim_inflight(task.task_id, ttl_s=75.0)
    carrier = _task(task_id="porteur")
    carrier._batch_tasks = tasks

    await pool._process_task(carrier, "w")

    assert all(handler.claim_inflight(task.task_id, ttl_s=75.0) for task in tasks)


@pytest.mark.unit
async def test_the_service_names_a_quality_refusal_and_only_that():
    from services.translation_ml.translation_service import TranslationService
    from services.translation_ml.translator_engine import TranslationRejectedError

    async def outcome(error):
        service = object.__new__(TranslationService)
        service.is_initialized = True
        service.model_loader = SimpleNamespace(is_model_loaded=lambda _: True)
        service.translator_engine = SimpleNamespace(translate_text=AsyncMock(side_effect=error))
        service._update_stats = lambda *_: None
        return await service.translate("Bonjour", "fr", "es", "medium", "zmq")

    assert (await outcome(TranslationRejectedError("x")))["error_code"] == "TRANSLATION_REJECTED"
    assert "error_code" not in await outcome(RuntimeError("x"))
