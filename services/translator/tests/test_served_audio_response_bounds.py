"""
#21535 — GET /v1/audio/{filename} envoie exactement les octets qu'elle annonce.

Le corps est borné au `st_size` de l'admission : un fichier qui grandit ensuite
n'envoie que ses `size` premiers octets, un fichier qui rétrécit s'arrête à sa fin.
Une réponse construite mais jamais appelée ferme son descripteur quand elle est
ramassée, et une réponse déjà terminée ne ferme jamais un descripteur que le
processus a réattribué entre-temps.
"""

import errno
import gc
import os
import sys

import pytest
from starlette.requests import ClientDisconnect

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from test_audio_file_served_descriptor import _client  # noqa: E402
from utils.audio_file_guard import ServedAudioFile  # noqa: E402
from utils.served_audio_response import CHUNK_SIZE, ServedAudioResponse  # noqa: E402

pytestmark = pytest.mark.skipif(not os.path.isdir("/proc/self/fd"), reason="descripteurs observés par /proc")

GROWTH = b"APPENDED-AFTER-ADMISSION" * 4096


def _admit_then(monkeypatch, change):
    import api.audio_api as audio_api

    admit = audio_api.find_served_audio_file

    def admit_then_change(base, subdirs, raw):
        served = admit(base, subdirs, raw)
        change()
        return served

    monkeypatch.setattr(audio_api, "find_served_audio_file", admit_then_change)


def _append(path, extra):
    def append():
        with open(path, "ab") as stream:
            stream.write(extra)

    return append


def _served(path):
    fd = os.open(path, os.O_RDONLY)
    return ServedAudioFile(fd=fd, size=os.fstat(fd).st_size)


def _response(served):
    return ServedAudioResponse(served, filename="m_fr.mp3", media_type="audio/mpeg")


def _scope():
    return {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.4"},
        "http_version": "1.1",
        "method": "GET",
        "path": "/",
        "headers": [],
    }


async def _drain(response):
    messages = []

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        messages.append(message)

    await response(_scope(), receive, send)
    return b"".join(message.get("body", b"") for message in messages if message["type"] == "http.response.body")


def _is_closed(fd):
    try:
        os.fstat(fd)
    except OSError as error:
        return error.errno == errno.EBADF
    return False


class TestTheBodyIsBoundedByTheAnnouncedLength:
    def test_a_file_that_grows_after_admission_sends_only_its_admitted_bytes(self, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        body = os.urandom(3 * CHUNK_SIZE + 17)
        target = output_dir / "translated" / "grow_fr.mp3"
        target.write_bytes(body)
        _admit_then(monkeypatch, _append(target, GROWTH))
        response = client.get("/v1/audio/grow_fr.mp3")
        assert response.status_code == 200
        assert response.headers["content-length"] == str(len(body))
        assert response.content == body

    async def test_the_bound_holds_on_the_response_itself(self, tmp_path):
        body = os.urandom(2 * CHUNK_SIZE + 5)
        target = tmp_path / "grow_fr.mp3"
        target.write_bytes(body)
        served = _served(target)
        _append(target, GROWTH)()
        assert await _drain(_response(served)) == body

    async def test_a_file_that_shrinks_after_admission_stops_at_its_end(self, tmp_path):
        body = os.urandom(3 * CHUNK_SIZE)
        target = tmp_path / "shrink_fr.mp3"
        target.write_bytes(body)
        served = _served(target)
        os.truncate(target, CHUNK_SIZE + 3)
        assert await _drain(_response(served)) == body[: CHUNK_SIZE + 3]
        assert _is_closed(served.fd)

    async def test_an_empty_admitted_file_sends_an_empty_body(self, tmp_path):
        target = tmp_path / "empty_fr.mp3"
        target.write_bytes(b"")
        served = _served(target)
        _append(target, GROWTH)()
        assert await _drain(_response(served)) == b""
        assert _is_closed(served.fd)


class TestTheDescriptorIsClosedExactlyOnce:
    def test_a_response_never_called_closes_its_descriptor_once_collected(self, tmp_path):
        target = tmp_path / "never_fr.mp3"
        target.write_bytes(b"ID3-never-served")
        served = _served(target)
        response = _response(served)
        del response
        gc.collect()
        assert _is_closed(served.fd)

    async def test_a_finished_response_never_closes_a_descriptor_reused_since(self, tmp_path, monkeypatch):
        unraisable = []
        monkeypatch.setattr(sys, "unraisablehook", unraisable.append)
        target = tmp_path / "done_fr.mp3"
        target.write_bytes(b"ID3-served")
        other = tmp_path / "other.bin"
        other.write_bytes(b"someone else")
        served = _served(target)
        response = _response(served)
        await _drain(response)
        reused = os.open(other, os.O_RDONLY)
        try:
            assert reused == served.fd
            del response
            gc.collect()
            assert not _is_closed(reused)
            assert os.pread(reused, 64, 0) == b"someone else"
        finally:
            os.close(reused)
        assert unraisable == []

    async def test_a_client_cut_closes_once_and_spares_a_reused_descriptor(self, tmp_path, monkeypatch):
        unraisable = []
        monkeypatch.setattr(sys, "unraisablehook", unraisable.append)
        target = tmp_path / "cut_fr.mp3"
        target.write_bytes(os.urandom(4 * CHUNK_SIZE))
        other = tmp_path / "other.bin"
        other.write_bytes(b"someone else")
        served = _served(target)
        response = _response(served)

        async def receive():
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(message):
            if message["type"] == "http.response.body":
                raise OSError("client gone")

        with pytest.raises((OSError, ClientDisconnect)):
            await response(_scope(), receive, send)
        reused = os.open(other, os.O_RDONLY)
        try:
            assert reused == served.fd
            del response
            gc.collect()
            assert not _is_closed(reused)
        finally:
            os.close(reused)
        assert unraisable == []
