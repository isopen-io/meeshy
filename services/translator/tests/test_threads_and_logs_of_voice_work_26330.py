"""#26330, #26342 — plusieurs vocaux ensemble : chacun son fil, et aucun texte dit hors de `shown()`."""

import ast
import asyncio
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace

import pytest

from services.transcription_service import TranscriptionService
from utils.audio_admission import audio_process_concurrency
from utils.synthesis_turn import SynthesisTurn

SRC = Path(__file__).resolve().parent.parent / "src"


@pytest.mark.asyncio
async def test_a_voice_is_transcribed_while_the_shared_threads_are_all_busy():
    release = threading.Event()
    pool = ThreadPoolExecutor(max_workers=2)
    loop = asyncio.get_running_loop()
    loop.set_default_executor(pool)
    busy = [loop.run_in_executor(None, release.wait) for _ in range(2)]
    model = SimpleNamespace(transcribe=lambda *a, **k: (iter(["bonjour"]), "info"))
    try:
        service = TranscriptionService.__new__(TranscriptionService)
        result = await asyncio.wait_for(service._run_whisper("v.wav", model, True), timeout=2)
    finally:
        release.set()
        await asyncio.gather(*busy)

    assert result == (["bonjour"], "info")


@pytest.mark.asyncio
async def test_a_burst_never_decodes_more_voices_at_once_than_allowed():
    running, peak, guard = 0, 0, threading.Lock()

    def transcribe(*_, **__):
        nonlocal running, peak
        with guard:
            running += 1
            peak = max(peak, running)
        time.sleep(0.03)
        with guard:
            running -= 1
        return iter([]), "info"

    service = TranscriptionService.__new__(TranscriptionService)
    await asyncio.gather(*(service._run_whisper("v.wav", SimpleNamespace(transcribe=transcribe), True) for _ in range(12)))

    assert 1 <= peak <= audio_process_concurrency({})


@pytest.mark.asyncio
async def test_voices_waiting_their_turn_hold_no_shared_thread():
    pool = ThreadPoolExecutor(max_workers=2)
    loop = asyncio.get_running_loop()
    loop.set_default_executor(pool)
    turn = SynthesisTurn()
    together, peak = 0, 0

    async def speak():
        nonlocal together, peak
        async with turn:
            together += 1
            peak = max(peak, together)
            await loop.run_in_executor(None, time.sleep, 0.01)
            together -= 1

    await asyncio.wait_for(asyncio.gather(*(speak() for _ in range(8))), timeout=5)

    assert peak == 1


@pytest.mark.asyncio
async def test_a_voice_that_gives_up_waiting_never_keeps_the_turn():
    turn = SynthesisTurn()

    async def wait_then_leave():
        async with turn:
            pytest.fail("la place était tenue")

    async with turn:
        waiting = [asyncio.create_task(wait_then_leave()) for _ in range(2)]
        await asyncio.sleep(0.05)
        for task in waiting:
            task.cancel()
        assert all(isinstance(r, asyncio.CancelledError) for r in await asyncio.gather(*waiting, return_exceptions=True))

    async def next_voice():
        async with turn:
            return True

    assert await asyncio.wait_for(next_voice(), timeout=2)


def _spoken_text_outside_shown(tree):
    for call in ast.walk(tree):
        if not (isinstance(call, ast.Call) and isinstance(call.func, ast.Attribute)):
            continue
        if not (isinstance(call.func.value, ast.Name) and call.func.value.id == "logger"):
            continue
        covered = {id(inner) for guard in ast.walk(call)
                   if isinstance(guard, ast.Call) and isinstance(guard.func, ast.Name) and guard.func.id in {"shown", "len", "bool"}
                   for inner in ast.walk(guard)}
        for node in ast.walk(call):
            spoken = (isinstance(node, ast.Attribute) and node.attr in {"text", "translated_text"}) or (
                isinstance(node, ast.Name) and node.id == "hallucinations_removed")
            if spoken and id(node) not in covered:
                yield call.lineno


def test_no_log_writes_spoken_text_without_its_regime():
    found = [f"{path.relative_to(SRC).as_posix()}:{line}"
             for path in sorted(SRC.rglob("*.py"))
             for line in _spoken_text_outside_shown(ast.parse(path.read_text(encoding="utf-8")))]

    assert found == []
