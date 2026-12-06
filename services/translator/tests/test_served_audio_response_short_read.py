"""
#21677 — une lecture courte termine le corps, et le corps reste un PRÉFIXE.

R3 : un fichier tronqué puis regrandi entre deux blocs ne doit envoyer ni trou ni
octet écrit après la troncature. La lecture courte est le seul signal que le
fichier a rétréci : on s'y arrête, on ne lit jamais l'offset suivant.

R2 : un fichier qui rétrécit après l'admission rend un corps plus court que le
`Content-Length` déjà annoncé. Les en-têtes sont partis, rien ne peut plus le
corriger : le corps est tronqué, la génération se termine, et rien ne bourre la
différence (décision 2026-12-05, `decisions/`).
"""

import os
import sys

import pytest
from anyio import fail_after

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from test_served_audio_response_bounds import _is_closed, _response, _scope, _served  # noqa: E402
from utils.served_audio_response import CHUNK_SIZE  # noqa: E402

pytestmark = pytest.mark.skipif(not os.path.isdir("/proc/self/fd"), reason="descripteurs observés par /proc")

KEPT = CHUNK_SIZE + 3
REGROWN = b"R"


def _bodies(messages):
    return [message["body"] for message in messages if message["type"] == "http.response.body" and message.get("body")]


def _announced_length(messages):
    start = next(message for message in messages if message["type"] == "http.response.start")
    return int(dict(start["headers"])[b"content-length"])


async def _serve(response, on_body):
    messages = []

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        messages.append(message)
        if message["type"] == "http.response.body" and message.get("body"):
            on_body(len(_bodies(messages)))

    with fail_after(5):
        await response(_scope(), receive, send)
    return messages


def _truncate_then_regrow(target, size):
    def change(sent):
        if sent == 1:
            os.truncate(target, KEPT)
        if sent == 2:
            with open(target, "ab") as stream:
                stream.write(REGROWN * (size - KEPT))

    return change


class TestAShortReadEndsTheBody:
    async def test_a_file_truncated_then_regrown_between_two_blocks_sends_a_contiguous_prefix(self, tmp_path):
        original = os.urandom(3 * CHUNK_SIZE)
        target = tmp_path / "regrow_fr.mp3"
        target.write_bytes(original)
        served = _served(target)
        messages = await _serve(_response(served), _truncate_then_regrow(target, len(original)))
        body = b"".join(_bodies(messages))
        assert os.path.getsize(target) == len(original)
        assert REGROWN * 16 not in body
        assert body == original[:KEPT]
        assert len(_bodies(messages)) == 2
        assert _is_closed(served.fd)


class TestAFileThatShrinksAfterAdmission:
    async def test_the_body_is_a_prefix_shorter_than_the_announced_length_and_nothing_pads_it(self, tmp_path):
        original = os.urandom(4 * CHUNK_SIZE + 11)
        target = tmp_path / "shrunk_fr.mp3"
        target.write_bytes(original)
        served = _served(target)
        os.truncate(target, KEPT)
        messages = await _serve(_response(served), lambda sent: None)
        body = b"".join(_bodies(messages))
        assert _announced_length(messages) == served.size == len(original)
        assert body == original[:KEPT]
        assert len(body) < served.size
        assert len(_bodies(messages)) == 2
        assert _is_closed(served.fd)

    async def test_a_file_emptied_after_admission_sends_no_byte_and_ends(self, tmp_path):
        target = tmp_path / "emptied_fr.mp3"
        target.write_bytes(os.urandom(2 * CHUNK_SIZE))
        served = _served(target)
        os.truncate(target, 0)
        messages = await _serve(_response(served), lambda sent: None)
        assert _announced_length(messages) == 2 * CHUNK_SIZE
        assert _bodies(messages) == []
        assert _is_closed(served.fd)
