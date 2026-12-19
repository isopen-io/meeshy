"""
#21468 — témoins de la QA adversariale de GET /v1/audio/{filename}.

Un lien dur UNIQUE (st_nlink == 2) est refusé comme les liens multiples ; le
descripteur se ferme aussi quand le serveur ASGI signale la coupure par
`http.disconnect` (spec < 2.4) ; et une racine `translated` remplacée par un lien
symbolique, vers un dossier extérieur comme intérieur à OUTPUT_DIR, n'est jamais
suivie (#21534) : on sert alors depuis OUTPUT_DIR seul.
"""

import asyncio
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from service_token import SERVICE_TOKEN  # noqa: E402
from test_audio_file_served_descriptor import (  # noqa: E402
    NOT_FOUND,
    LEGIT,
    SECRET,
    _app,
    _client,
    _open_fds_under,
    _secret_outside,
)

pytestmark = pytest.mark.skipif(not os.path.isdir("/proc/self/fd"), reason="compte des descripteurs par /proc")


def test_a_single_hard_link_is_refused_like_an_absent_file(tmp_path, monkeypatch):
    client, output_dir = _client(tmp_path, monkeypatch)
    os.link(_secret_outside(tmp_path), output_dir / "translated" / "one_fr.mp3")
    response = client.get("/v1/audio/one_fr.mp3")
    assert response.status_code == 404
    assert response.json() == NOT_FOUND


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


def _translated_swapped_for_a_link_to(output_dir, target):
    target.mkdir()
    os.rmdir(output_dir / "translated")
    (output_dir / "translated").symlink_to(target)


def test_a_translated_root_swapped_for_a_link_to_an_inner_dir_is_never_followed(tmp_path, monkeypatch):
    client, output_dir = _client(tmp_path, monkeypatch)
    _translated_swapped_for_a_link_to(output_dir, output_dir / "private")
    (output_dir / "private" / "inner_fr.mp3").write_bytes(SECRET)
    response = client.get("/v1/audio/inner_fr.mp3")
    assert response.status_code == 404
    assert response.json() == NOT_FOUND


def test_a_translated_root_swapped_for_a_link_still_serves_a_file_of_the_output_dir(tmp_path, monkeypatch):
    client, output_dir = _client(tmp_path, monkeypatch)
    _translated_swapped_for_a_link_to(output_dir, output_dir / "private")
    (output_dir / "private" / "both_fr.mp3").write_bytes(SECRET)
    (output_dir / "both_fr.mp3").write_bytes(LEGIT)
    response = client.get("/v1/audio/both_fr.mp3")
    assert response.status_code == 200
    assert response.content == LEGIT


def test_an_absent_translated_root_still_serves_a_file_of_the_output_dir(tmp_path, monkeypatch):
    client, output_dir = _client(tmp_path, monkeypatch)
    os.rmdir(output_dir / "translated")
    (output_dir / "root_fr.mp3").write_bytes(LEGIT)
    response = client.get("/v1/audio/root_fr.mp3")
    assert response.status_code == 200
    assert response.content == LEGIT


def test_no_descriptor_leaks_when_translated_is_absent_or_a_link(tmp_path, monkeypatch):
    client, output_dir = _client(tmp_path, monkeypatch)
    (output_dir / "root_fr.mp3").write_bytes(LEGIT)
    client.get("/v1/audio/root_fr.mp3")
    before = _open_fds_under(tmp_path)
    for name in ("root_fr.mp3", "missing.mp3") * 5:
        client.get(f"/v1/audio/{name}")
    os.rmdir(output_dir / "translated")
    for name in ("root_fr.mp3", "missing.mp3") * 5:
        client.get(f"/v1/audio/{name}")
    (output_dir / "private").mkdir()
    (output_dir / "private" / "inner_fr.mp3").write_bytes(SECRET)
    (output_dir / "translated").symlink_to(output_dir / "private")
    for name in ("root_fr.mp3", "inner_fr.mp3", "missing.mp3") * 5:
        client.get(f"/v1/audio/{name}")
    assert _open_fds_under(tmp_path) == before


async def test_the_descriptor_closes_when_the_server_reports_http_disconnect(tmp_path, monkeypatch):
    app, output_dir = _app(tmp_path, monkeypatch)
    (output_dir / "translated" / "cut_fr.mp3").write_bytes(os.urandom(5_000_000))
    before = _open_fds_under(tmp_path)
    for _ in range(5):
        await _get_then_disconnect_event(app, "/v1/audio/cut_fr.mp3")
    assert _open_fds_under(tmp_path) == before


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
