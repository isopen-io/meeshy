"""
#21468 — témoins de la QA adversariale de GET /v1/audio/{filename}.

Un lien dur UNIQUE (st_nlink == 2) est refusé comme les liens multiples ; le
descripteur se ferme aussi quand le serveur ASGI signale la coupure par
`http.disconnect` (spec < 2.4) ; et une racine `translated` remplacée par un lien
symbolique vers un dossier extérieur est le défaut résiduel consigné ci-dessous.
"""

import asyncio
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from service_token import SERVICE_TOKEN  # noqa: E402
from test_audio_file_served_descriptor import (  # noqa: E402
    NOT_FOUND,
    SECRET,
    _app,
    _client,
    _open_fds,
    _secret_outside,
)

pytestmark = pytest.mark.skipif(not os.path.isdir("/proc/self/fd"), reason="compte des descripteurs par /proc")


def test_a_single_hard_link_is_refused_like_an_absent_file(tmp_path, monkeypatch):
    client, output_dir = _client(tmp_path, monkeypatch)
    os.link(_secret_outside(tmp_path), output_dir / "translated" / "one_fr.mp3")
    response = client.get("/v1/audio/one_fr.mp3")
    assert response.status_code == 404
    assert response.json() == NOT_FOUND


@pytest.mark.xfail(
    strict=True,
    reason="défaut résiduel #21468 : la racine OUTPUT_DIR/translated est ouverte en suivant un lien symbolique",
)
def test_a_translated_root_swapped_for_a_link_to_an_outside_dir_is_never_served(tmp_path, monkeypatch):
    client, output_dir = _client(tmp_path, monkeypatch)
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "passwd").write_bytes(SECRET)
    os.rmdir(output_dir / "translated")
    (output_dir / "translated").symlink_to(outside)
    response = client.get("/v1/audio/passwd")
    assert response.status_code == 404
    assert SECRET not in response.content


async def test_the_descriptor_closes_when_the_server_reports_http_disconnect(tmp_path, monkeypatch):
    app, output_dir = _app(tmp_path, monkeypatch)
    (output_dir / "translated" / "cut_fr.mp3").write_bytes(os.urandom(5_000_000))
    before = _open_fds()
    for _ in range(5):
        await _get_then_disconnect_event(app, "/v1/audio/cut_fr.mp3")
    assert _open_fds() == before


async def _get_then_disconnect_event(app, path):
    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "root_path": "",
        "query_string": b"",
        "headers": [(b"host", b"test"), (b"x-service-token", SERVICE_TOKEN.encode())],
        "client": ("test", 1),
        "server": ("test", 80),
    }
    body_started = asyncio.Event()
    received = []
    sent = []

    async def receive():
        received.append(1)
        if len(received) == 1:
            return {"type": "http.request", "body": b"", "more_body": False}
        await body_started.wait()
        return {"type": "http.disconnect"}

    async def send(message):
        sent.append(message["type"])
        if message["type"] == "http.response.body":
            body_started.set()
            await asyncio.sleep(0)

    await app(scope, receive, send)
    assert sent[0] == "http.response.start"
    assert sent.count("http.response.body") < 5_000_000 // (64 * 1024)
