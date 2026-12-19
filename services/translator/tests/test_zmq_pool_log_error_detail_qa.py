"""
#24815 — QA : ce que les témoins du lot ne tenaient pas.

- un LOT tel que `ConnectionManager._enqueue_batch` le construit : la tâche
  externe ne recopie pas `at_rest` de ses membres (défaut `False`) et porte
  le `message_id` ordinaire du premier. Le régime se lit sur les MEMBRES ;
  le lire sur l'externe journaliserait l'erreur d'un lot au repos ;
- le régime d'une tâche ne survit pas à son `_process_task` : ni le silence
  d'une tâche protégée ne prive la suivante de son diagnostic, ni la
  déclaration ordinaire d'une tâche ne reste posée sur le worker après elle
  (hors de toute tâche, le régime redevient non déclaré, donc muet) ;
- une liste `_batch_tasks` vide retombe sur la tâche elle-même.
"""

import logging
from unittest.mock import AsyncMock

import pytest

from services.task_privacy import text_may_be_logged
from services.zmq_models import TranslationTask
import services.zmq_pool.zmq_pool_manager as mgr_mod
from services.zmq_pool.zmq_pool_manager import TranslationPoolManager

SENTINEL = "SENTINELLE-24815-QA"
CAPTION = "rendez-vous chez Amina demain 9h"
LEAKING_MESSAGE = f"{SENTINEL} tokenizer failed on input: '{CAPTION}'"

ORDINARY_ID = "c" * 24
OTHER_ID = "d" * 24
CAPTION_ID = "call-caption:call42:900"


def _task(message_id: str, *, at_rest: bool = False, task_id: str = "t1") -> TranslationTask:
    return TranslationTask(
        task_id=task_id,
        message_id=message_id,
        text=CAPTION,
        source_language="fr",
        target_languages=["en"],
        conversation_id="e" * 24,
        at_rest=at_rest,
    )


def _enqueued_batch(members) -> TranslationTask:
    outer = TranslationTask(
        task_id=f"batch_{members[0].task_id}_{len(members)}",
        message_id=members[0].message_id,
        text="",
        source_language=members[0].source_language,
        target_languages=members[0].target_languages,
        conversation_id=members[0].conversation_id,
    )
    outer._batch_tasks = members
    return outer


def _manager(error: Exception) -> TranslationPoolManager:
    original = mgr_mod.CACHE_AVAILABLE
    mgr_mod.CACHE_AVAILABLE = False
    try:
        mgr = TranslationPoolManager(normal_pool_size=10, any_pool_size=10, normal_workers=1, any_workers=1)
    finally:
        mgr_mod.CACHE_AVAILABLE = original
    mgr._process_single_translation = AsyncMock(side_effect=error)
    mgr._process_batch_translation = AsyncMock(side_effect=error)
    return mgr


@pytest.mark.parametrize("members", [
    [_task(ORDINARY_ID, at_rest=True, task_id="r1"), _task(OTHER_ID, at_rest=True, task_id="r2")],
    [_task(ORDINARY_ID, task_id="o1"), _task(OTHER_ID, at_rest=True, task_id="r2")],
    [_task(ORDINARY_ID, at_rest=True, task_id="r1")],
], ids=["lot-au-repos", "lot-mixte", "lot-d-un-seul-membre-au-repos"])
async def test_an_enqueued_batch_reads_its_regime_from_its_members(members, caplog):
    mgr = _manager(RuntimeError(LEAKING_MESSAGE))
    batch = _enqueued_batch(members)

    with caplog.at_level(logging.DEBUG):
        await mgr._process_task(batch, "w1")

    assert mgr.stats["tasks_failed"] == 1
    assert batch.task_id in caplog.text
    assert SENTINEL not in caplog.text
    assert CAPTION not in caplog.text


async def test_an_empty_batch_list_falls_back_to_the_task_itself(caplog):
    mgr = _manager(RuntimeError(LEAKING_MESSAGE))
    task = _task(CAPTION_ID)
    task._batch_tasks = []

    with caplog.at_level(logging.DEBUG):
        await mgr._process_task(task, "w1")

    assert mgr.stats["tasks_failed"] == 1
    assert SENTINEL not in caplog.text


async def test_a_protected_failure_does_not_silence_the_next_ordinary_task(caplog):
    mgr = _manager(RuntimeError(LEAKING_MESSAGE))

    with caplog.at_level(logging.DEBUG):
        await mgr._process_task(_task(CAPTION_ID, task_id="first"), "w1")
        caplog.clear()
        await mgr._process_task(_task(ORDINARY_ID, task_id="second"), "w1")

    assert mgr.stats["tasks_failed"] == 2
    assert SENTINEL in caplog.text


async def test_an_ordinary_failure_leaves_no_declared_regime_on_the_worker():
    mgr = _manager(RuntimeError(LEAKING_MESSAGE))
    assert text_may_be_logged() is False

    await mgr._process_task(_task(ORDINARY_ID), "w1")

    assert mgr.stats["tasks_failed"] == 1
    assert text_may_be_logged() is False
