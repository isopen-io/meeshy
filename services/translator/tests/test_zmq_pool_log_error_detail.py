"""
#24815 — les journaux du gestionnaire de pool ZMQ ne disent jamais le texte
d'une exception qui pourrait citer un sous-titre d'appel ou un texte au repos.

Trois sites journalisaient `{e}` brut : les boucles `_normal_worker_loop` et
`_any_worker_loop`, et `_process_task`. Un message d'exception de tokenizer
peut CITER l'entrée. Régime #16682 :

- les boucles tournent HORS de toute tâche : aucun régime n'y est déclaré,
  `shown()` y tairait tout. Elles ne disent que le NOM du type ;
- `_process_task` connaît sa tâche (ou son lot) : son journal suit `shown()`
  évalué sous le régime de cette tâche — silence pour un sous-titre d'appel
  ou un texte au repos, diagnostic pour un message ordinaire déclaré ; un lot
  n'est ordinaire que si chacun de ses membres l'est (#16716).

Ni les compteurs, ni le flux de contrôle ne changent.
"""

import asyncio
import logging
from unittest.mock import AsyncMock

import pytest

from services.zmq_models import TranslationTask
import services.zmq_pool.zmq_pool_manager as mgr_mod
from services.zmq_pool.zmq_pool_manager import TranslationPoolManager

SENTINEL = "SENTINELLE-24815-POOL"
CAPTION = "on se retrouve demain chez Amina à 9h"
LEAKING_MESSAGE = f"{SENTINEL} tokenizer failed on input: '{CAPTION}'"

ORDINARY_ID = "a" * 24
CAPTION_ID = "call-caption:call123:1500"


class SecretLeakingError(RuntimeError):
    pass


def _task(message_id: str, *, at_rest: bool = False, task_id: str = "t1") -> TranslationTask:
    return TranslationTask(
        task_id=task_id,
        message_id=message_id,
        text=CAPTION,
        source_language="fr",
        target_languages=["en"],
        conversation_id="b" * 24,
        at_rest=at_rest,
    )


def _manager() -> TranslationPoolManager:
    original = mgr_mod.CACHE_AVAILABLE
    mgr_mod.CACHE_AVAILABLE = False
    try:
        return TranslationPoolManager(
            normal_pool_size=10,
            any_pool_size=10,
            normal_workers=1,
            any_workers=1,
        )
    finally:
        mgr_mod.CACHE_AVAILABLE = original


def _assert_silent(caplog, capsys) -> None:
    assert SENTINEL not in caplog.text
    assert "tokenizer failed" not in caplog.text
    assert CAPTION not in caplog.text
    assert all(record.exc_info is None for record in caplog.records)
    captured = capsys.readouterr()
    assert SENTINEL not in captured.out
    assert SENTINEL not in captured.err


def _one_task_then_stop(mgr: TranslationPoolManager, pool, task: TranslationTask):
    served = {"n": 0}

    async def get_next(*_args):
        served["n"] += 1
        if served["n"] == 1:
            return task
        pool.workers_running = False
        return None

    return get_next


@pytest.mark.parametrize("loop_name, pool_name", [
    ("_normal_worker_loop", "normal_pool"),
    ("_any_worker_loop", "any_pool"),
])
async def test_a_worker_loop_failure_logs_only_the_exception_type(loop_name, pool_name, caplog, capsys):
    mgr = _manager()
    pool = getattr(mgr, pool_name)
    mgr._get_next_task = _one_task_then_stop(mgr, pool, _task(CAPTION_ID))
    mgr._process_task = AsyncMock(side_effect=SecretLeakingError(LEAKING_MESSAGE))
    pool.workers_running = True

    with caplog.at_level(logging.DEBUG):
        await asyncio.wait_for(getattr(mgr, loop_name)("w1"), timeout=2.0)

    assert pool.stats["tasks_failed"] == 1
    assert "SecretLeakingError" in caplog.text
    _assert_silent(caplog, capsys)


@pytest.mark.parametrize("task", [
    _task(CAPTION_ID),
    _task(ORDINARY_ID, at_rest=True),
], ids=["call-caption", "at-rest"])
async def test_a_protected_task_failure_keeps_its_text_out_of_the_log(task, caplog, capsys):
    mgr = _manager()
    mgr._process_single_translation = AsyncMock(side_effect=SecretLeakingError(LEAKING_MESSAGE))

    with caplog.at_level(logging.DEBUG):
        await mgr._process_task(task, "w1")

    assert mgr.stats["tasks_failed"] == 1
    assert mgr.stats["tasks_processed"] == 0
    assert task.task_id in caplog.text
    _assert_silent(caplog, capsys)


async def test_an_ordinary_task_failure_keeps_its_diagnostic(caplog):
    mgr = _manager()
    mgr._process_single_translation = AsyncMock(side_effect=SecretLeakingError(LEAKING_MESSAGE))

    with caplog.at_level(logging.DEBUG):
        await mgr._process_task(_task(ORDINARY_ID), "w1")

    assert mgr.stats["tasks_failed"] == 1
    assert SENTINEL in caplog.text


async def test_a_batch_with_one_call_caption_keeps_its_text_out_of_the_log(caplog, capsys):
    mgr = _manager()
    mgr._process_batch_translation = AsyncMock(side_effect=SecretLeakingError(LEAKING_MESSAGE))
    outer = _task(ORDINARY_ID, task_id="outer")
    outer._batch_tasks = [_task(ORDINARY_ID, task_id="t1"), _task(CAPTION_ID, task_id="t2")]

    with caplog.at_level(logging.DEBUG):
        await mgr._process_task(outer, "w1")

    assert mgr.stats["tasks_failed"] == 1
    _assert_silent(caplog, capsys)


async def test_an_ordinary_batch_failure_keeps_its_diagnostic(caplog):
    mgr = _manager()
    mgr._process_batch_translation = AsyncMock(side_effect=SecretLeakingError(LEAKING_MESSAGE))
    outer = _task(ORDINARY_ID, task_id="outer")
    outer._batch_tasks = [_task(ORDINARY_ID, task_id="t1"), _task(ORDINARY_ID, task_id="t2")]

    with caplog.at_level(logging.DEBUG):
        await mgr._process_task(outer, "w1")

    assert mgr.stats["tasks_failed"] == 1
    assert SENTINEL in caplog.text
