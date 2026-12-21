"""
#25046 — le téléchargement d'un modèle TTS en arrière-plan garde une référence à sa tâche.

`asyncio.create_task(background_download())` ne gardait aucune référence : la
boucle n'en tient qu'une faible, et une tâche non référencée peut être ramassée
en plein téléchargement. La tâche vit dans un ensemble du module tant qu'elle
court, et en sort quand elle se termine.
"""

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import httpx
from fastapi import FastAPI

import api.tts_models_api as tts_models_api
from service_token import SERVICE_TOKEN_HEADERS


def _service(download_model):
    backend = MagicMock(download_model=download_model)
    status = SimpleNamespace(is_available=True, is_downloaded=False, is_downloading=False, download_progress=0.0)
    return MagicMock(
        backends={},
        get_model_status=AsyncMock(return_value=status),
        _can_download_model=MagicMock(return_value=True),
        _create_backend=MagicMock(return_value=backend),
    )


def _pending_downloads():
    return {task for task in tts_models_api.BACKGROUND_DOWNLOAD_TASKS if not task.done()}


async def _start_background_download(service):
    app = FastAPI()
    app.include_router(tts_models_api.create_tts_models_router(unified_tts_service=service))
    async with httpx.AsyncClient(app=app, base_url="http://test", headers=SERVICE_TOKEN_HEADERS) as client:
        return await client.post("/v1/tts/models/chatterbox/download", json={"background": True})


async def test_background_download_task_is_held_while_running_and_released_when_done():
    release = asyncio.Event()
    started = asyncio.Event()

    async def download_model():
        started.set()
        await release.wait()
        return True

    before = set(tts_models_api.BACKGROUND_DOWNLOAD_TASKS)
    response = await _start_background_download(_service(AsyncMock(side_effect=download_model)))

    assert response.status_code == 200
    assert response.json()["status"] == "started"
    await asyncio.wait_for(started.wait(), timeout=2)
    [task] = _pending_downloads() - before
    assert task in tts_models_api.BACKGROUND_DOWNLOAD_TASKS

    release.set()
    await asyncio.wait_for(task, timeout=2)
    await asyncio.sleep(0)

    assert task not in tts_models_api.BACKGROUND_DOWNLOAD_TASKS


async def test_failed_background_download_is_released_too():
    started = asyncio.Event()

    async def download_model():
        started.set()
        raise RuntimeError("download down")

    before = set(tts_models_api.BACKGROUND_DOWNLOAD_TASKS)
    response = await _start_background_download(_service(AsyncMock(side_effect=download_model)))

    assert response.status_code == 200
    await asyncio.wait_for(started.wait(), timeout=2)
    for _ in range(5):
        await asyncio.sleep(0)

    assert set(tts_models_api.BACKGROUND_DOWNLOAD_TASKS) - before == set()
