"""
#3649 — le traducteur se voit sur `GET /metrics` au-delà de l'audio :

1. `translation_cache_requests_total{result}` compte chaque lecture du cache de
   traduction texte, `hit` ou `miss` ; une tâche au repos, qui ne lit rien, ne
   compte rien.
2. `translator_pool_rejections_total{pool}` compte chaque tâche refusée par une
   file pleine, tâche par tâche pour un lot refusé.
3. `translator_queue_depth{pool}` lit la profondeur vivante des trois files.
4. `translator_caption_fast_lane_overflow_total` compte chaque sous-titre d'appel
   débordé d'une voie rapide pleine vers la file régulière (#16933) ; un
   sous-titre qui entre dans la voie rapide ne compte rien, et la série suit
   `get_stats()` même quand la file régulière lève. Série sans étiquette.

Les étiquettes sont fermées (`hit|miss`, `normal|any|fast`) : aucun texte, aucun
identifiant, aucune langue n'entre dans une série.
"""

import asyncio
import json

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from prometheus_client import CollectorRegistry

from utils.audio_pipeline_metrics import PROCESS_AUDIO_PIPELINE_METRICS, metrics_router
from utils.translator_metrics import (
    CACHE_RESULTS,
    QUEUE_POOLS,
    PROCESS_TRANSLATOR_METRICS,
    translator_metrics,
)

SENTINEL = "SENTINELLE-TEXTE-PRIVE-3649"


def _metrics():
    return translator_metrics(CollectorRegistry(auto_describe=True))


def _sample(metrics, name: str, labels: dict) -> float:
    return metrics.registry.get_sample_value(name, labels) or 0.0


class _FakeRedis:
    def __init__(self, store=None):
        self.store = dict(store or {})

    async def get(self, key):
        return self.store.get(key)


def _cache(metrics, store=None):
    from services.redis_service import TranslationCacheService

    return TranslationCacheService(_FakeRedis(store), metrics=metrics)


@pytest.fixture
def ordinary_regime():
    from services.task_privacy import at_rest_scope

    with at_rest_scope(False):
        yield


def test_labels_are_closed_sets():
    assert CACHE_RESULTS == ("hit", "miss")
    assert QUEUE_POOLS == ("normal", "any", "fast")
    metrics = _metrics()
    with pytest.raises(ValueError):
        metrics.count_cache("expired")
    with pytest.raises(ValueError):
        metrics.count_rejections("priority", 1)


def test_a_cache_miss_then_a_hit_are_counted(ordinary_regime):
    metrics = _metrics()
    cache = _cache(metrics)

    assert asyncio.run(cache.get_translation(SENTINEL, "en", "fr")) is None
    cache_hash = cache._compute_hash(SENTINEL, "en", "fr", "premium")
    cache.redis.store[cache.key_pattern.format(hash=cache_hash)] = json.dumps({"translated_text": "Bonjour"})
    assert asyncio.run(cache.get_translation(SENTINEL, "en", "fr"))["translated_text"] == "Bonjour"

    assert _sample(metrics, "translation_cache_requests_total", {"result": "miss"}) == 1
    assert _sample(metrics, "translation_cache_requests_total", {"result": "hit"}) == 1


def test_a_premium_fallback_counts_one_hit_not_a_miss(ordinary_regime):
    metrics = _metrics()
    cache = _cache(metrics)
    premium_hash = cache._compute_hash(SENTINEL, "en", "fr", "premium")
    cache.redis.store[cache.key_pattern.format(hash=premium_hash)] = json.dumps({"translated_text": "Salut"})

    assert asyncio.run(cache.get_translation(SENTINEL, "en", "fr", "basic"))["translated_text"] == "Salut"

    assert _sample(metrics, "translation_cache_requests_total", {"result": "hit"}) == 1
    assert _sample(metrics, "translation_cache_requests_total", {"result": "miss"}) == 0


def test_a_task_at_rest_reads_nothing_and_counts_nothing():
    from services.task_privacy import at_rest_scope

    metrics = _metrics()
    cache = _cache(metrics)
    with at_rest_scope(True):
        assert asyncio.run(cache.get_translation(SENTINEL, "en", "fr")) is None

    assert _sample(metrics, "translation_cache_requests_total", {"result": "miss"}) == 0
    assert _sample(metrics, "translation_cache_requests_total", {"result": "hit"}) == 0


def _task(task_id: str, conv_id: str = "c1"):
    from services.zmq_models import TranslationTask

    return TranslationTask(
        task_id=task_id,
        message_id=f"msg-{task_id}",
        text=f"{SENTINEL} {task_id}",
        source_language="en",
        target_languages=["fr"],
        conversation_id=conv_id,
    )


def _manager(metrics):
    from services.zmq_pool.connection_manager import ConnectionManager

    manager = ConnectionManager(normal_pool_size=1, any_pool_size=1, fast_pool_size=1, metrics=metrics)
    manager.enable_batching = False
    manager.enable_priority_queue = False
    return manager


def test_a_full_pool_counts_each_refused_task_by_pool():
    metrics = _metrics()
    manager = _manager(metrics)

    async def scenario():
        assert await manager._enqueue_single_task(_task("n1")) is True
        assert await manager._enqueue_single_task(_task("n2")) is False
        assert await manager._enqueue_single_task(_task("a1", "any")) is True
        assert await manager._enqueue_single_task(_task("a2", "any")) is False
        assert await manager._enqueue_batch([_task("b1"), _task("b2"), _task("b3")]) is False

    asyncio.run(scenario())

    assert _sample(metrics, "translator_pool_rejections_total", {"pool": "normal"}) == 4
    assert _sample(metrics, "translator_pool_rejections_total", {"pool": "any"}) == 1
    assert manager.stats["pool_full_rejections"] == 5


def test_queue_depth_reads_the_live_size_of_each_pool():
    metrics = _metrics()
    manager = _manager(metrics)
    manager.normal_pool.put_nowait(_task("n1"))
    manager.fast_pool.put_nowait(_task("f1"))

    assert _sample(metrics, "translator_queue_depth", {"pool": "normal"}) == 1
    assert _sample(metrics, "translator_queue_depth", {"pool": "fast"}) == 1
    assert _sample(metrics, "translator_queue_depth", {"pool": "any"}) == 0

    manager.normal_pool.get_nowait()
    assert _sample(metrics, "translator_queue_depth", {"pool": "normal"}) == 0


def test_get_metrics_serves_the_new_series_without_any_text(ordinary_regime):
    metrics = _metrics()
    cache = _cache(metrics)
    _manager(metrics)
    asyncio.run(cache.get_translation(SENTINEL, "en", "fr"))
    app = FastAPI()
    app.include_router(metrics_router(metrics.registry))

    body = TestClient(app).get("/metrics").text

    assert 'translation_cache_requests_total{result="miss"} 1.0' in body
    assert 'translator_queue_depth{pool="normal"} 0.0' in body
    assert "translator_pool_rejections_total" in body
    assert SENTINEL not in body


def test_the_process_metrics_live_in_the_registry_get_metrics_serves():
    assert PROCESS_TRANSLATOR_METRICS.registry is PROCESS_AUDIO_PIPELINE_METRICS.registry


CAPTION_ID = "call-caption:65f0c0ffee0000000000abcd:12000"
CAPTION_TASK_ID = "caption-task-16933"
CAPTION_LANGUAGE = "zul"
OVERFLOW = "translator_caption_fast_lane_overflow_total"


def _caption():
    from services.zmq_models import TranslationTask

    return TranslationTask(
        task_id=CAPTION_TASK_ID,
        message_id=CAPTION_ID,
        text=f"{SENTINEL} caption",
        source_language=CAPTION_LANGUAGE,
        target_languages=[CAPTION_LANGUAGE],
        conversation_id="c1",
    )


def _overflow_lines(body: str) -> list:
    return [line for line in body.splitlines() if line.startswith("translator_caption_fast_lane_overflow")]


def _serve(metrics) -> str:
    app = FastAPI()
    app.include_router(metrics_router(metrics.registry))
    return TestClient(app).get("/metrics").text


def test_the_caption_overflow_series_exists_at_zero_on_a_fresh_registry():
    metrics = _metrics()

    assert metrics.registry.get_sample_value(OVERFLOW, {}) == 0.0
    assert f"{OVERFLOW} 0.0" in _serve(metrics).splitlines()


def test_a_caption_entering_the_fast_lane_does_not_count_as_overflow():
    metrics = _metrics()
    manager = _manager(metrics)

    assert asyncio.run(manager.enqueue_task(_caption())) is True

    assert manager.fast_pool.qsize() == 1
    assert metrics.registry.get_sample_value(OVERFLOW, {}) == 0.0


def test_a_caption_overflowing_a_full_fast_lane_is_counted_once():
    metrics = _metrics()
    manager = _manager(metrics)
    manager.fast_pool.put_nowait(_task("f1"))

    assert asyncio.run(manager.enqueue_task(_caption())) is True

    assert manager.normal_pool.get_nowait().task_id == CAPTION_TASK_ID
    assert metrics.registry.get_sample_value(OVERFLOW, {}) == 1.0
    assert manager.stats["caption_fast_lane_overflow"] == 1


def test_a_caption_refused_everywhere_counts_as_overflow_and_as_a_rejection():
    metrics = _metrics()
    manager = _manager(metrics)
    manager.fast_pool.put_nowait(_task("f1"))
    manager.normal_pool.put_nowait(_task("n1"))

    assert asyncio.run(manager.enqueue_task(_caption())) is False

    assert metrics.registry.get_sample_value(OVERFLOW, {}) == 1.0
    assert _sample(metrics, "translator_pool_rejections_total", {"pool": "normal"}) == 1


def test_the_caption_overflow_series_carries_no_label_and_no_task_data():
    metrics = _metrics()
    manager = _manager(metrics)
    manager.fast_pool.put_nowait(_task("f1"))
    asyncio.run(manager.enqueue_task(_caption()))

    family = next(f for f in metrics.registry.collect() if f.name == "translator_caption_fast_lane_overflow")
    assert [s.labels for s in family.samples if s.name == OVERFLOW] == [{}]
    body = _serve(metrics)
    assert f"{OVERFLOW} 1.0" in body.splitlines()
    assert all("{" not in line for line in _overflow_lines(body) if not line.startswith("#"))
    assert SENTINEL not in body
    assert CAPTION_TASK_ID not in body
    assert CAPTION_ID not in body
    assert CAPTION_LANGUAGE not in body


class _BrokenLane(asyncio.Queue):
    async def put(self, item):
        raise RuntimeError("regular lane down")


def test_a_caption_overflowing_onto_a_failing_regular_lane_is_counted_like_the_stats():
    metrics = _metrics()
    manager = _manager(metrics)
    manager.fast_pool.put_nowait(_task("f1"))
    manager.normal_pool = _BrokenLane(maxsize=1)

    assert asyncio.run(manager.enqueue_task(_caption())) is False

    assert manager.get_stats()["caption_fast_lane_overflow"] == 1
    assert metrics.registry.get_sample_value(OVERFLOW, {}) == 1.0
