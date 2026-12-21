"""
#21676 — QA adversariale : la fermeture du descripteur servi face aux fenêtres
que les témoins de `test_served_audio_response_cancel_qa.py` ne visitent pas.

1. Une lecture DISPATCHÉE mais pas encore commencée : le fil a reçu sa tâche et
   n'a pas encore pris le verrou du descripteur quand la requête est annulée.
   L'attente voit « aucune lecture en vol » et ferme ; le processus réattribue le
   numéro ; le fil reprend ensuite. Il ne doit jamais lire ce numéro réattribué.
2. Une annulation native suivie d'une annulation de portée anyio (niveau) pendant
   l'attente : la réponse ne rend la main qu'une fois la lecture en vol terminée
   et le descripteur fermé.
3. Deux `Task.cancel()` natifs (#21714) : le second traverse l'attente abritée par
   anyio, et la réponse rend la main pendant que la lecture tourne encore. C'est le
   protocole `_Descriptor` qui garde le numéro : jamais fermé sous la lecture,
   fermé une fois quand elle rend, aucune lecture après.
"""

import asyncio
import errno
import os
import sys
import threading
import types

import anyio
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

import utils.served_audio_response as served_audio_response  # noqa: E402
from utils.audio_file_guard import ServedAudioFile  # noqa: E402
from utils.served_audio_response import CHUNK_SIZE, ServedAudioResponse  # noqa: E402

pytestmark = pytest.mark.skipif(not os.path.isdir("/proc/self/fd"), reason="descripteurs observés par /proc")


def _is_closed(fd):
    try:
        os.fstat(fd)
    except OSError as error:
        return error.errno == errno.EBADF
    return False


def _served(path):
    fd = os.open(path, os.O_RDONLY)
    return ServedAudioFile(fd=fd, size=os.fstat(fd).st_size)


def _scope():
    return {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.4"},
        "http_version": "1.1",
        "method": "GET",
        "path": "/",
        "headers": [],
    }


async def _receive():
    await asyncio.sleep(3600)


async def _send(message):
    return None


async def _until(predicate):
    for _ in range(500):
        if predicate():
            return
        await asyncio.sleep(0.01)
    raise AssertionError("condition never reached")


def _parking_lock_module(parked, release, resumed):
    main = threading.main_thread()

    class ParkingLock:
        def __init__(self):
            self._lock = threading.Lock()

        def __enter__(self):
            if threading.current_thread() is not main and not parked.is_set():
                parked.set()
                release.wait(5)
                self._lock.acquire()
                resumed.set()
                return self
            self._lock.acquire()
            return self

        def __exit__(self, *exc):
            self._lock.release()
            return False

    return types.SimpleNamespace(Lock=ParkingLock)


class TestAReadDispatchedBeforeTheCloseNeverTouchesAReusedNumber:
    async def test_a_thread_resuming_after_the_close_does_not_read_the_reused_number(self, tmp_path, monkeypatch):
        parked, release, resumed = threading.Event(), threading.Event(), threading.Event()
        monkeypatch.setattr(served_audio_response, "threading", _parking_lock_module(parked, release, resumed))
        target = tmp_path / "dispatched_fr.mp3"
        target.write_bytes(os.urandom(4 * CHUNK_SIZE))
        other = tmp_path / "other.bin"
        other.write_bytes(b"someone else")
        served = _served(target)
        response = ServedAudioResponse(served, filename="dispatched_fr.mp3", media_type="audio/mpeg")
        real_pread = os.pread
        read_targets = []

        def pread(fd, length, offset):
            read_targets.append(fd)
            return real_pread(fd, length, offset)

        monkeypatch.setattr(os, "pread", pread)
        task = asyncio.create_task(response(_scope(), _receive, _send))
        try:
            await _until(parked.is_set)
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
            assert _is_closed(served.fd)
            reused = os.open(other, os.O_RDONLY)
        finally:
            release.set()
        try:
            assert reused == served.fd
            await _until(resumed.is_set)
            await asyncio.sleep(0.05)
            assert served.fd not in read_targets
            assert not _is_closed(reused)
            assert os.pread(reused, 64, 0) == b"someone else"
        finally:
            os.close(reused)


class TestAnEnclosingCancelDuringTheDrainStillWaitsForTheRead:
    async def test_a_level_cancel_arriving_during_the_drain_returns_only_once_closed(self, tmp_path, monkeypatch):
        target = tmp_path / "enclosing_fr.mp3"
        target.write_bytes(os.urandom(4 * CHUNK_SIZE))
        served = _served(target)
        real_pread = os.pread
        entered, release, seen_open = threading.Event(), threading.Event(), []

        def pread(fd, length, offset):
            if fd == served.fd and not entered.is_set():
                entered.set()
                release.wait(5)
                seen_open.append(not _is_closed(fd))
            return real_pread(fd, length, offset)

        monkeypatch.setattr(os, "pread", pread)
        response = ServedAudioResponse(served, filename="enclosing_fr.mp3", media_type="audio/mpeg")
        holder = {}

        async def run():
            holder["task"] = asyncio.current_task()
            await response(_scope(), _receive, _send)

        timer = threading.Timer(0.3, release.set)
        try:
            async with anyio.create_task_group() as group:
                group.start_soon(run)
                await _until(entered.is_set)
                holder["task"].cancel()
                await asyncio.sleep(0.05)
                group.cancel_scope.cancel()
                timer.start()
            assert seen_open == [True]
            assert _is_closed(served.fd)
        finally:
            release.set()
            timer.cancel()


class TestATwiceCancelledRequestIsSafeByTheDescriptorProtocol:
    async def test_a_second_native_cancel_during_the_drain_never_closes_under_the_read(self, tmp_path, monkeypatch):
        target = tmp_path / "twice_fr.mp3"
        target.write_bytes(os.urandom(4 * CHUNK_SIZE))
        served = _served(target)
        real_pread, real_close = os.pread, os.close
        entered, release, seen_open, reads, closes = threading.Event(), threading.Event(), [], [], []

        def pread(fd, length, offset):
            if fd == served.fd:
                reads.append(offset)
                if not entered.is_set():
                    entered.set()
                    release.wait(5)
                    seen_open.append(not _is_closed(fd))
            return real_pread(fd, length, offset)

        def close(fd):
            if fd == served.fd:
                closes.append(fd)
            return real_close(fd)

        monkeypatch.setattr(os, "pread", pread)
        monkeypatch.setattr(os, "close", close)
        response = ServedAudioResponse(served, filename="twice_fr.mp3", media_type="audio/mpeg")
        task = asyncio.create_task(response(_scope(), _receive, _send))
        try:
            await _until(entered.is_set)
            task.cancel()
            await asyncio.sleep(0.05)
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await asyncio.wait_for(asyncio.shield(task), 1)
            assert not _is_closed(served.fd)
            assert closes == []
        finally:
            release.set()
        await _until(lambda: _is_closed(served.fd))
        await asyncio.sleep(0.05)
        assert seen_open == [True]
        assert closes == [served.fd]
        assert reads == [0]


class TestTheModuleNamesWhatMakesItSafe:
    def test_the_docstring_credits_the_descriptor_protocol_not_the_shielded_wait(self):
        doc = served_audio_response.__doc__
        assert "`_Descriptor`" in doc
        assert "à l'abri de l'annulation" not in doc
