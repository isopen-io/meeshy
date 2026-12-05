"""
#21715 — une erreur de lecture disque sur GET /v1/audio/{filename} reste une erreur d'E/S.

Sous une spec ASGI >= 2.4, `StreamingResponse.__call__` change toute `OSError`
levée pendant l'envoi en `ClientDisconnect` : celle de `send` (le client est parti)
comme celle de `os.pread` (le disque a échoué). Sans journal à la source, un EIO
se lit comme une coupure client. Le journal nomme le fichier servi et l'errno, sans
chemin absolu ; une vraie coupure client n'en écrit aucun.
"""

import asyncio
import errno
import logging
import os
import sys
import threading

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from utils.audio_file_guard import ServedAudioFile  # noqa: E402
from utils.served_audio_response import CHUNK_SIZE, ServedAudioResponse  # noqa: E402

LOGGER = "utils.served_audio_response"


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


async def _receive():
    await asyncio.sleep(3600)


def _failing_pread(monkeypatch, fd, *, after_calls):
    real_pread = os.pread
    calls = []

    def pread(target, length, offset):
        if target == fd:
            calls.append(offset)
            if len(calls) > after_calls:
                raise OSError(errno.EIO, os.strerror(errno.EIO))
        return real_pread(target, length, offset)

    monkeypatch.setattr(os, "pread", pread)


def _io_error_records(caplog):
    return [record for record in caplog.records if record.name == LOGGER and record.levelno >= logging.WARNING]


@pytest.mark.parametrize("spec_version", ["2.4", "2.0"])
async def test_a_disk_read_error_is_logged_as_an_io_error_naming_the_file_and_errno(
    tmp_path, monkeypatch, caplog, spec_version
):
    target = tmp_path / "eio_fr.mp3"
    target.write_bytes(os.urandom(3 * CHUNK_SIZE))
    served = _served(target)
    _failing_pread(monkeypatch, served.fd, after_calls=1)
    response = ServedAudioResponse(served, filename="eio_fr.mp3", media_type="audio/mpeg")
    sent = []

    async def send(message):
        sent.append(message)

    caplog.set_level(logging.DEBUG, logger=LOGGER)
    with pytest.raises(BaseException):
        await response(_scope(spec_version), _receive, send)

    records = _io_error_records(caplog)
    assert len(records) == 1
    message = records[0].getMessage()
    assert "eio_fr.mp3" in message
    assert "EIO" in message
    assert str(tmp_path) not in message
    assert sent[0]["type"] == "http.response.start"


async def test_a_client_disconnect_is_not_logged_as_an_io_error(tmp_path, caplog):
    target = tmp_path / "gone_fr.mp3"
    target.write_bytes(os.urandom(3 * CHUNK_SIZE))
    served = _served(target)
    response = ServedAudioResponse(served, filename="gone_fr.mp3", media_type="audio/mpeg")

    async def send(message):
        if message["type"] == "http.response.body":
            raise OSError(errno.EPIPE, os.strerror(errno.EPIPE))

    caplog.set_level(logging.DEBUG, logger=LOGGER)
    with pytest.raises(BaseException):
        await response(_scope("2.4"), _receive, send)

    assert _io_error_records(caplog) == []


async def test_a_healthy_read_sends_every_byte_and_logs_nothing(tmp_path, caplog):
    target = tmp_path / "ok_fr.mp3"
    body = os.urandom(2 * CHUNK_SIZE + 5)
    target.write_bytes(body)
    served = _served(target)
    response = ServedAudioResponse(served, filename="ok_fr.mp3", media_type="audio/mpeg")
    received = []

    async def send(message):
        if message["type"] == "http.response.body":
            received.append(message.get("body", b""))

    caplog.set_level(logging.DEBUG, logger=LOGGER)
    await response(_scope("2.4"), _receive, send)

    assert b"".join(received) == body
    assert _io_error_records(caplog) == []


async def test_a_disconnect_cancelling_a_read_in_flight_is_not_logged_as_an_io_error(tmp_path, monkeypatch, caplog):
    target = tmp_path / "cut_fr.mp3"
    target.write_bytes(os.urandom(3 * CHUNK_SIZE))
    served = _served(target)
    real_pread = os.pread
    entered, release = threading.Event(), threading.Event()

    def pread(fd, length, offset):
        if fd == served.fd and not entered.is_set():
            entered.set()
            release.wait(5)
        return real_pread(fd, length, offset)

    monkeypatch.setattr(os, "pread", pread)
    response = ServedAudioResponse(served, filename="cut_fr.mp3", media_type="audio/mpeg")

    async def receive():
        while not entered.is_set():
            await asyncio.sleep(0.001)
        return {"type": "http.disconnect"}

    async def send(message):
        return None

    caplog.set_level(logging.DEBUG, logger=LOGGER)
    task = asyncio.create_task(response(_scope("2.0"), receive, send))
    try:
        while not entered.is_set():
            await asyncio.sleep(0.001)
        await asyncio.sleep(0.05)
    finally:
        release.set()
    await asyncio.wait_for(task, 5)

    assert _io_error_records(caplog) == []
