"""
#21468 — GET /v1/audio/{filename} sert le fichier qu'elle a vérifié, ouvert une
seule fois sans suivre de lien, et jamais un lien posé entre-temps. Un lien
symbolique, un lien dur, un fichier spécial ou une plateforme sans `O_NOFOLLOW`
rendent le même 404 qu'un fichier absent, et aucun descripteur ne fuit.
"""

import os
import sys

import pytest
from fastapi import FastAPI

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from fifo_bound import FIFO_TIMEOUT, call_bounded_by_fifo  # noqa: E402
from service_token import SERVICE_TOKEN, service_client  # noqa: E402

NOT_FOUND = {"detail": "Audio file not found"}
SECRET = b"SECRET-OUTSIDE-ROOT"
LEGIT = b"ID3-verified"

pytestmark = pytest.mark.skipif(not os.path.isdir("/proc/self/fd"), reason="compte des descripteurs par /proc")


def _app(tmp_path, monkeypatch):
    output_dir = tmp_path / "outputs"
    (output_dir / "translated").mkdir(parents=True)
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path / "uploads"))
    monkeypatch.setenv("OUTPUT_DIR", str(output_dir))
    from api.audio_api import create_audio_router

    app = FastAPI()
    app.include_router(create_audio_router())
    return app, output_dir


def _client(tmp_path, monkeypatch):
    app, output_dir = _app(tmp_path, monkeypatch)
    return service_client(app), output_dir


def _secret_outside(tmp_path):
    secret = tmp_path / "secret.mp3"
    secret.write_bytes(SECRET)
    return secret


def _open_fds_under(root):
    base = os.path.realpath(root)
    return sorted(
        target
        for target in (_fd_target(entry) for entry in os.listdir("/proc/self/fd"))
        if target is not None and (target == base or target.startswith(base + os.sep))
    )


def _fd_target(entry):
    try:
        return os.readlink(f"/proc/self/fd/{entry}")
    except OSError:
        return None


def _assert_not_found(response):
    assert response.status_code == 404
    assert response.json() == NOT_FOUND


def _swap_for_a_link_once_verified(monkeypatch, target, secret):
    import api.audio_api as audio_api

    verify = audio_api.find_served_audio_file

    def verify_then_swap(base, subdirs, raw):
        verified = verify(base, subdirs, raw)
        target.unlink()
        target.symlink_to(secret)
        return verified

    monkeypatch.setattr(audio_api, "find_served_audio_file", verify_then_swap)


class TestTheVerifiedFileIsTheServedFile:
    def test_a_link_swapped_in_after_the_verification_is_never_served(self, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        target = output_dir / "translated" / "race_fr.mp3"
        target.write_bytes(LEGIT)
        _swap_for_a_link_once_verified(monkeypatch, target, _secret_outside(tmp_path))
        response = client.get("/v1/audio/race_fr.mp3")
        assert SECRET not in response.content
        assert response.status_code == 200
        assert response.content == LEGIT

    def test_a_hard_link_to_a_file_outside_the_root(self, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        secret = _secret_outside(tmp_path)
        os.link(secret, output_dir / "translated" / "hard_fr.mp3")
        os.link(secret, output_dir / "hard_en.mp3")
        _assert_not_found(client.get("/v1/audio/hard_fr.mp3"))
        _assert_not_found(client.get("/v1/audio/hard_en.mp3"))

    def test_a_symlink_to_a_sibling_file_of_its_own_root(self, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        (output_dir / "translated" / "real_fr.mp3").write_bytes(LEGIT)
        (output_dir / "translated" / "alias_fr.mp3").symlink_to(output_dir / "translated" / "real_fr.mp3")
        _assert_not_found(client.get("/v1/audio/alias_fr.mp3"))

    def test_a_fifo_is_refused_without_blocking(self, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        fifo = output_dir / "translated" / "pipe_fr.mp3"
        os.mkfifo(fifo)
        bounded = call_bounded_by_fifo(fifo, lambda: client.get("/v1/audio/pipe_fr.mp3"))
        assert not bounded.blocked, f"l'ouverture du FIFO a bloqué plus de {FIFO_TIMEOUT} s"
        _assert_not_found(bounded.result())

    def test_a_refused_entry_in_translated_falls_back_to_the_root(self, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        (output_dir / "translated" / "m_fr.mp3").symlink_to(_secret_outside(tmp_path))
        (output_dir / "m_fr.mp3").write_bytes(LEGIT)
        response = client.get("/v1/audio/m_fr.mp3")
        assert response.status_code == 200
        assert response.content == LEGIT


class TestTheResponseHeaders:
    def test_length_type_and_disposition_come_from_the_opened_file(self, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        body = os.urandom(300_000)
        (output_dir / "translated" / "big_fr.mp3").write_bytes(body)
        response = client.get("/v1/audio/big_fr.mp3")
        assert response.status_code == 200
        assert response.content == body
        assert response.headers["content-length"] == str(len(body))
        assert response.headers["content-type"] == "audio/mpeg"
        assert response.headers["content-disposition"] == 'attachment; filename="big_fr.mp3"'


class TestWithoutNoFollowNothingIsServed:
    def test_a_platform_without_o_nofollow_fails_closed(self, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        (output_dir / "translated" / "m_fr.mp3").write_bytes(LEGIT)
        monkeypatch.delattr(os, "O_NOFOLLOW")
        _assert_not_found(client.get("/v1/audio/m_fr.mp3"))


class TestTheLeakCountWatchesOnlyTheTestRoot:
    def test_a_descriptor_opened_and_closed_elsewhere_does_not_move_it(self, tmp_path, tmp_path_factory):
        (tmp_path / "kept.mp3").write_bytes(LEGIT)
        elsewhere = tmp_path_factory.mktemp("elsewhere") / "noise"
        elsewhere.write_bytes(LEGIT)
        noise = os.open(elsewhere, os.O_RDONLY)
        before = _open_fds_under(tmp_path)
        os.close(noise)
        assert _open_fds_under(tmp_path) == before

    def test_a_descriptor_left_open_under_the_root_moves_it(self, tmp_path):
        leaked_file = tmp_path / "leaked.mp3"
        leaked_file.write_bytes(LEGIT)
        before = _open_fds_under(tmp_path)
        leaked = os.open(leaked_file, os.O_RDONLY)
        try:
            assert _open_fds_under(tmp_path) == before + [os.path.realpath(leaked_file)]
        finally:
            os.close(leaked)


class TestNoDescriptorLeaks:
    def test_after_serving_and_after_every_refusal(self, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        (output_dir / "translated" / "ok_fr.mp3").write_bytes(LEGIT)
        (output_dir / "translated" / "sym_fr.mp3").symlink_to(_secret_outside(tmp_path))
        os.link(tmp_path / "secret.mp3", output_dir / "translated" / "hard_fr.mp3")
        (output_dir / "translated" / "dir_fr").mkdir()
        client.get("/v1/audio/ok_fr.mp3")
        before = _open_fds_under(tmp_path)
        for name in ("ok_fr.mp3", "sym_fr.mp3", "hard_fr.mp3", "dir_fr", "missing.mp3") * 5:
            client.get(f"/v1/audio/{name}")
        assert _open_fds_under(tmp_path) == before

    async def test_when_the_client_disconnects_mid_body(self, tmp_path, monkeypatch):
        app, output_dir = _app(tmp_path, monkeypatch)
        (output_dir / "translated" / "cut_fr.mp3").write_bytes(os.urandom(1_000_000))
        before = _open_fds_under(tmp_path)
        for _ in range(5):
            await _get_and_disconnect(app, "/v1/audio/cut_fr.mp3")
        assert _open_fds_under(tmp_path) == before


async def _get_and_disconnect(app, path):
    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.4"},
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
    sent = []

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        sent.append(message["type"])
        if message["type"] == "http.response.body":
            raise OSError("client gone")

    try:
        await app(scope, receive, send)
    except Exception:
        pass
    assert sent[0] == "http.response.start"
