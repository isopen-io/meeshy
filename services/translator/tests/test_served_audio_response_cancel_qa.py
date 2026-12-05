"""
#21535 — QA adversariale : le descripteur servi n'est jamais fermé sous une lecture en vol.

Une requête annulée (tâche annulée, ou `http.disconnect` sous une spec ASGI < 2.4,
où Starlette annule l'envoi depuis son groupe de tâches) arrive pendant que
`os.pread` tourne dans un fil. Si la fermeture n'attendait pas ce fil, le numéro
serait libéré pendant la lecture, et le processus pourrait le réattribuer à un
autre fichier avant que `pread` ne le lise. Chaque lecture reste aussi bornée à
`CHUNK_SIZE` : un fichier admis n'est jamais chargé d'un bloc en mémoire.
"""

import asyncio
import errno
import os
import sys
import threading

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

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


def _scope(spec_version):
    return {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": spec_version},
        "http_version": "1.1",
        "method": "GET",
        "path": "/",
        "headers": [],
    }


def _blocking_pread(monkeypatch, fd):
    real_pread = os.pread
    entered = threading.Event()
    release = threading.Event()
    seen_open = []

    def pread(target, length, offset):
        if target == fd and not entered.is_set():
            entered.set()
            release.wait(5)
            seen_open.append(not _is_closed(target))
        return real_pread(target, length, offset)

    monkeypatch.setattr(os, "pread", pread)
    return entered, release, seen_open


async def _until(event):
    for _ in range(500):
        if event.is_set():
            return
        await asyncio.sleep(0.01)
    raise AssertionError("pread never entered")


class TestAReadInFlightKeepsItsDescriptor:
    async def test_a_cancelled_request_closes_only_after_the_read_in_flight(self, tmp_path, monkeypatch):
        target = tmp_path / "cancel_fr.mp3"
        target.write_bytes(os.urandom(4 * CHUNK_SIZE))
        served = _served(target)
        entered, release, seen_open = _blocking_pread(monkeypatch, served.fd)
        response = ServedAudioResponse(served, filename="cancel_fr.mp3", media_type="audio/mpeg")

        async def receive():
            await asyncio.sleep(3600)

        async def send(message):
            return None

        task = asyncio.create_task(response(_scope("2.4"), receive, send))
        await _until(entered)
        task.cancel()
        await asyncio.sleep(0.1)
        try:
            assert not _is_closed(served.fd)
        finally:
            release.set()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert seen_open == [True]
        assert _is_closed(served.fd)

    async def test_a_read_outlasting_the_drain_is_closed_by_its_own_thread_and_spares_a_reused_number(
        self, tmp_path, monkeypatch
    ):
        import utils.served_audio_response as served_audio_response

        monkeypatch.setattr(served_audio_response, "READ_DRAIN_TIMEOUT", 0.05)
        unraisable = []
        monkeypatch.setattr(sys, "unraisablehook", unraisable.append)
        target = tmp_path / "cancel_reuse_fr.mp3"
        target.write_bytes(os.urandom(4 * CHUNK_SIZE))
        other = tmp_path / "other.bin"
        other.write_bytes(b"someone else")
        served = _served(target)
        entered, release, seen_open = _blocking_pread(monkeypatch, served.fd)
        response = ServedAudioResponse(served, filename="cancel_reuse_fr.mp3", media_type="audio/mpeg")

        async def receive():
            await asyncio.sleep(3600)

        async def send(message):
            return None

        task = asyncio.create_task(response(_scope("2.4"), receive, send))
        await _until(entered)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert not _is_closed(served.fd)
        release.set()
        for _ in range(500):
            if _is_closed(served.fd):
                break
            await asyncio.sleep(0.01)
        assert seen_open == [True]
        reused = os.open(other, os.O_RDONLY)
        try:
            assert reused == served.fd
            del response, task
            import gc

            gc.collect()
            assert not _is_closed(reused)
            assert os.pread(reused, 64, 0) == b"someone else"
        finally:
            os.close(reused)
        assert unraisable == []

    async def test_a_disconnect_under_an_older_asgi_spec_closes_after_the_read_and_spares_a_reused_number(
        self, tmp_path, monkeypatch
    ):
        unraisable = []
        monkeypatch.setattr(sys, "unraisablehook", unraisable.append)
        target = tmp_path / "gone_fr.mp3"
        target.write_bytes(os.urandom(4 * CHUNK_SIZE))
        other = tmp_path / "other.bin"
        other.write_bytes(b"someone else")
        served = _served(target)
        entered, release, seen_open = _blocking_pread(monkeypatch, served.fd)
        response = ServedAudioResponse(served, filename="gone_fr.mp3", media_type="audio/mpeg")
        disconnected = asyncio.Event()

        async def receive():
            await disconnected.wait()
            return {"type": "http.disconnect"}

        async def send(message):
            return None

        task = asyncio.create_task(response(_scope("2.0"), receive, send))
        await _until(entered)
        disconnected.set()
        await asyncio.sleep(0.1)
        try:
            assert not _is_closed(served.fd)
        finally:
            release.set()
        await task
        assert seen_open == [True]
        reused = os.open(other, os.O_RDONLY)
        try:
            assert reused == served.fd
            del response, task
            import gc

            gc.collect()
            assert not _is_closed(reused)
        finally:
            os.close(reused)
        assert unraisable == []


class TestEachReadIsBounded:
    async def test_no_read_asks_for_more_than_one_chunk(self, tmp_path, monkeypatch):
        target = tmp_path / "big_fr.mp3"
        body = os.urandom(5 * CHUNK_SIZE + 9)
        target.write_bytes(body)
        served = _served(target)
        real_pread = os.pread
        asked = []

        def pread(fd, length, offset):
            asked.append(length)
            return real_pread(fd, length, offset)

        monkeypatch.setattr(os, "pread", pread)
        response = ServedAudioResponse(served, filename="big_fr.mp3", media_type="audio/mpeg")
        received = []

        async def receive():
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(message):
            if message["type"] == "http.response.body":
                received.append(message.get("body", b""))

        await response(_scope("2.4"), receive, send)
        assert b"".join(received) == body
        assert asked and max(asked) <= CHUNK_SIZE
