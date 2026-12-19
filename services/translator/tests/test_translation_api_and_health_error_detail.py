"""
#24668 (sites HTTP) — les routes REST de traduction et de santé du traducteur
ne servent jamais le texte d'une exception interne.

Le message d'une exception porte des chemins disque, des messages de
bibliothèques, parfois un fragment de contenu. Il ne part ni dans le `detail`
d'une 500 de `/translate`, ni dans le champ `error` d'un élément de
`/translate/batch`, ni dans le champ `error` d'un composant de `/health`, ni
dans le `detail` d'une 503 de `/ready`. Le journal ne garde que le NOM du type,
sans traceback. La forme ne bouge pas : mêmes statuts, mêmes clés, seul le
texte devient un libellé fixe.
"""

import logging
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException

import api.health as health_module
import api.translation_api as translation_api_module
from service_token import service_client

SENTINEL = "SENTINELLE-24668-HTTP /secret/path"


class SecretLeakingError(RuntimeError):
    pass


def _assert_type_only_in_logs(caplog, capsys) -> None:
    assert "SENTINELLE-24668-HTTP" not in caplog.text
    assert "/secret/path" not in caplog.text
    assert "SecretLeakingError" in caplog.text
    assert all(record.exc_info is None for record in caplog.records)
    captured = capsys.readouterr()
    assert "SENTINELLE-24668-HTTP" not in captured.out
    assert "SENTINELLE-24668-HTTP" not in captured.err


def _translation_client(translation_service):
    with patch("api.translation_api.set_services"), \
            patch("api.translation_api.AUDIO_API_AVAILABLE", False):
        api = translation_api_module.TranslationAPI(translation_service=translation_service)
    return service_client(api.app, raise_server_exceptions=False)


def _failing_translation_service():
    service = MagicMock()
    service.translate_with_structure = AsyncMock(side_effect=SecretLeakingError(SENTINEL))
    return service


@pytest.fixture(autouse=True)
def _reset_health_services():
    saved = (health_module.translation_service, health_module.database_service, health_module.zmq_server)
    yield
    (health_module.translation_service, health_module.database_service, health_module.zmq_server) = saved


def test_translate_failure_serves_a_fixed_detail_and_logs_the_type_only(caplog, capsys):
    client = _translation_client(_failing_translation_service())

    with caplog.at_level(logging.DEBUG):
        response = client.post("/translate", json={
            "text": "Hello", "source_language": "en", "target_language": "fr",
        })

    assert response.status_code == 500
    detail = response.json()["detail"]
    assert "SENTINELLE-24668-HTTP" not in detail
    assert detail == translation_api_module.TRANSLATION_FAILED_DETAIL
    _assert_type_only_in_logs(caplog, capsys)


def test_translate_batch_failure_serves_a_fixed_error():
    client = _translation_client(_failing_translation_service())

    response = client.post("/translate/batch", json=[
        {"text": "Hello", "source_language": "en", "target_language": "fr"},
    ])

    assert response.status_code == 200
    item = response.json()["results"][0]
    assert item["original_text"] == "Hello"
    assert "SENTINELLE-24668-HTTP" not in item["error"]
    assert item["error"] == translation_api_module.TRANSLATION_FAILED_DETAIL


async def test_database_health_failure_serves_a_fixed_error_and_logs_the_type_only(caplog, capsys):
    db = MagicMock()
    db.health_check = AsyncMock(side_effect=SecretLeakingError(SENTINEL))
    health_module.set_services(db_service=db)

    with caplog.at_level(logging.DEBUG):
        result = await health_module.check_database_health()

    assert result["connected"] is False
    assert result["status"] == "error"
    assert result["error"] == health_module.DATABASE_HEALTH_CHECK_FAILED
    _assert_type_only_in_logs(caplog, capsys)


async def test_zmq_health_failure_serves_a_fixed_error_and_logs_the_type_only(caplog, capsys):
    class Zmq:
        @property
        def is_running(self):
            raise SecretLeakingError(SENTINEL)

    health_module.set_services(zmq_srv=Zmq())

    with caplog.at_level(logging.DEBUG):
        result = await health_module.check_zmq_health()

    assert result["running"] is False
    assert result["status"] == "error"
    assert result["error"] == health_module.ZMQ_HEALTH_CHECK_FAILED
    _assert_type_only_in_logs(caplog, capsys)


async def test_models_health_failure_serves_a_fixed_error_without_traceback(caplog, capsys):
    health_module.set_services(trans_service=MagicMock(models={}, pipelines={}))

    with caplog.at_level(logging.DEBUG), \
            patch("builtins.max", side_effect=SecretLeakingError(SENTINEL)):
        result = await health_module.check_models_health()

    assert result["loaded"] is False
    assert result["status"] == "error"
    assert result["error"] == health_module.MODELS_HEALTH_CHECK_FAILED
    _assert_type_only_in_logs(caplog, capsys)


async def test_models_inner_probe_failure_logs_the_type_only(caplog, capsys):
    class Service:
        pipelines = {}
        degraded_mode = False

        @property
        def models(self):
            raise SecretLeakingError(SENTINEL)

    health_module.set_services(trans_service=Service())

    with caplog.at_level(logging.DEBUG):
        await health_module.check_models_health()

    _assert_type_only_in_logs(caplog, capsys)


async def test_health_component_raising_serves_a_fixed_error():
    with patch("api.health.check_database_health", side_effect=SecretLeakingError(SENTINEL)), \
            patch("api.health.check_zmq_health", side_effect=SecretLeakingError(SENTINEL)), \
            patch("api.health.check_models_health", side_effect=SecretLeakingError(SENTINEL)):
        result = await health_module.comprehensive_health_check()

    assert "SENTINELLE-24668-HTTP" not in repr(result)
    components = result["components"]
    assert components["database"]["error"] == health_module.DATABASE_HEALTH_CHECK_FAILED
    assert components["zmq_server"]["error"] == health_module.ZMQ_HEALTH_CHECK_FAILED
    assert components["translation_models"]["error"] == health_module.MODELS_HEALTH_CHECK_FAILED


async def test_health_failure_serves_a_fixed_error_and_logs_the_type_only(caplog, capsys):
    with caplog.at_level(logging.DEBUG), \
            patch("asyncio.gather", side_effect=SecretLeakingError(SENTINEL)):
        result = await health_module.comprehensive_health_check()

    assert result["status"] == "error"
    assert result["error"] == health_module.HEALTH_CHECK_FAILED
    _assert_type_only_in_logs(caplog, capsys)


async def test_readiness_failure_serves_a_fixed_detail_and_logs_the_type_only(caplog, capsys):
    with caplog.at_level(logging.DEBUG), \
            patch("api.health.check_database_health", side_effect=SecretLeakingError(SENTINEL)):
        with pytest.raises(HTTPException) as exc_info:
            await health_module.readiness_check()

    assert exc_info.value.status_code == 503
    assert exc_info.value.detail == health_module.READINESS_CHECK_FAILED_DETAIL
    _assert_type_only_in_logs(caplog, capsys)


async def test_models_pipelines_probe_failure_logs_the_type_only(caplog, capsys):
    class Service:
        models = {}
        degraded_mode = False

        @property
        def pipelines(self):
            raise SecretLeakingError(SENTINEL)

    health_module.set_services(trans_service=Service())

    with caplog.at_level(logging.DEBUG):
        await health_module.check_models_health()

    _assert_type_only_in_logs(caplog, capsys)


async def test_models_degraded_mode_probe_failure_logs_the_type_only(caplog, capsys):
    class Service:
        models = {}
        pipelines = {}

        @property
        def degraded_mode(self):
            raise SecretLeakingError(SENTINEL)

    health_module.set_services(trans_service=Service())

    with caplog.at_level(logging.DEBUG):
        await health_module.check_models_health()

    _assert_type_only_in_logs(caplog, capsys)
