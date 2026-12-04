"""
#21461 — GET /v1/audio/{filename} ne sert qu'un fichier ordinaire de forme admise,
enfant direct de `OUTPUT_DIR/translated` ou de `OUTPUT_DIR`. Tout le reste rend le
même 404 qu'un fichier absent.
"""

import os
import sys

import pytest
from fastapi import FastAPI

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from service_token import service_client  # noqa: E402

NOT_FOUND = {"detail": "Audio file not found"}


def _client(tmp_path, monkeypatch):
    output_dir = tmp_path / "outputs"
    (output_dir / "translated").mkdir(parents=True)
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path / "uploads"))
    monkeypatch.setenv("OUTPUT_DIR", str(output_dir))
    from api.audio_api import create_audio_router

    app = FastAPI()
    app.include_router(create_audio_router())
    return service_client(app), output_dir


def _assert_not_found(response):
    assert response.status_code == 404
    assert response.json() == NOT_FOUND


class TestLegitimateNamesAreServed:
    @pytest.mark.parametrize(
        "name",
        [
            "65a1f0c2e4b0a1b2c3d4e5f6_fr.mp3",
            "0b9f7a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b_zh-CN.wav",
            "65a1f0c2e4b0a1b2c3d4e5f6_65a1f0c2e4b0a1b2c3d4e5f7_en_multi.mp3",
        ],
    )
    def test_a_produced_name_in_translated_is_served_as_before(self, name, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        (output_dir / "translated" / name).write_bytes(b"ID3-translated")
        response = client.get(f"/v1/audio/{name}")
        assert response.status_code == 200
        assert response.content == b"ID3-translated"
        assert response.headers["content-type"] == "audio/mpeg"
        assert f'filename="{name}"' in response.headers["content-disposition"]

    def test_translated_wins_over_the_root(self, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        (output_dir / "translated" / "m_fr.mp3").write_bytes(b"translated")
        (output_dir / "m_fr.mp3").write_bytes(b"root")
        assert client.get("/v1/audio/m_fr.mp3").content == b"translated"

    def test_the_root_is_the_fallback(self, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        (output_dir / "m_fr.mp3").write_bytes(b"root")
        response = client.get("/v1/audio/m_fr.mp3")
        assert response.status_code == 200
        assert response.content == b"root"


class TestEverythingElseIsTheSame404:
    def test_a_missing_file(self, tmp_path, monkeypatch):
        client, _ = _client(tmp_path, monkeypatch)
        _assert_not_found(client.get("/v1/audio/missing.mp3"))

    @pytest.mark.parametrize(
        "encoded",
        ["%2E%2E", "%2E", "..%5Csecret.mp3", "a%5Cb.mp3", "a%00.mp3", "a%01b.mp3", "a%0Ab.mp3", "%20a.mp3", ".hidden.mp3"],
        ids=["dotdot", "dot", "backslash-traversal", "backslash", "nul", "control", "newline", "leading-space", "dotfile"],
    )
    def test_a_name_out_of_form(self, encoded, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        (output_dir / "translated" / ".hidden.mp3").write_bytes(b"x")
        _assert_not_found(client.get(f"/v1/audio/{encoded}"))

    def test_the_translated_directory_itself(self, tmp_path, monkeypatch):
        client, _ = _client(tmp_path, monkeypatch)
        _assert_not_found(client.get("/v1/audio/translated"))

    def test_a_directory_in_translated(self, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        (output_dir / "translated" / "sub_dir").mkdir()
        _assert_not_found(client.get("/v1/audio/sub_dir"))

    def test_a_symlink_pointing_outside_the_roots(self, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        secret = tmp_path / "secret.mp3"
        secret.write_bytes(b"secret")
        (output_dir / "translated" / "leak_fr.mp3").symlink_to(secret)
        (output_dir / "leak_en.mp3").symlink_to(secret)
        _assert_not_found(client.get("/v1/audio/leak_fr.mp3"))
        _assert_not_found(client.get("/v1/audio/leak_en.mp3"))

    def test_a_name_too_long(self, tmp_path, monkeypatch):
        client, _ = _client(tmp_path, monkeypatch)
        _assert_not_found(client.get("/v1/audio/" + "a" * 256))


class TestTheFormIsWhatRefuses:
    def test_the_longest_admitted_name_is_served(self, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        name = "a" * 251 + ".mp3"
        (output_dir / "translated" / name).write_bytes(b"longest")
        response = client.get(f"/v1/audio/{name}")
        assert response.status_code == 200
        assert response.content == b"longest"

    @pytest.mark.parametrize(
        ("on_disk", "encoded"),
        [
            ("a b.mp3", "a%20b.mp3"),
            ("a\\b.mp3", "a%5Cb.mp3"),
            ("a\x01b.mp3", "a%01b.mp3"),
            ("a\nb.mp3", "a%0Ab.mp3"),
            ("a~b.mp3", "a~b.mp3"),
            ("-a.mp3", "-a.mp3"),
            ("_a.mp3", "_a.mp3"),
            ("été.mp3", "%C3%A9t%C3%A9.mp3"),
            ("a.mp3 ", "a.mp3%20"),
        ],
        ids=["inner-space", "backslash", "control", "newline", "tilde", "leading-dash", "leading-underscore", "non-ascii", "trailing-space"],
    )
    def test_an_existing_file_whose_name_is_out_of_form(self, on_disk, encoded, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        (output_dir / "translated" / on_disk).write_bytes(b"x")
        (output_dir / on_disk).write_bytes(b"x")
        _assert_not_found(client.get(f"/v1/audio/{encoded}"))


class TestOnlyADirectChildIsServed:
    def test_a_symlink_to_a_file_nested_under_its_root(self, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        nested = output_dir / "translated" / "sub_dir" / "nested.mp3"
        nested.parent.mkdir()
        nested.write_bytes(b"nested")
        (output_dir / "translated" / "nest_fr.mp3").symlink_to(nested)
        (output_dir / "nest_en.mp3").symlink_to(nested)
        _assert_not_found(client.get("/v1/audio/nest_fr.mp3"))
        _assert_not_found(client.get("/v1/audio/nest_en.mp3"))

    def test_a_symlink_to_a_sibling_directory_sharing_the_root_prefix(self, tmp_path, monkeypatch):
        client, output_dir = _client(tmp_path, monkeypatch)
        sibling = tmp_path / (output_dir.name + "-private")
        sibling.mkdir()
        (sibling / "secret.mp3").write_bytes(b"secret")
        (output_dir / "prefix_en.mp3").symlink_to(sibling / "secret.mp3")
        translated_sibling = output_dir / "translated-private"
        translated_sibling.mkdir()
        (translated_sibling / "secret.mp3").write_bytes(b"secret")
        (output_dir / "translated" / "prefix_fr.mp3").symlink_to(translated_sibling / "secret.mp3")
        _assert_not_found(client.get("/v1/audio/prefix_en.mp3"))
        _assert_not_found(client.get("/v1/audio/prefix_fr.mp3"))


class TestTheGuardRefusesANonTextName:
    @pytest.mark.parametrize("raw", [None, b"m_fr.mp3", 42, ["m_fr.mp3"]], ids=["none", "bytes", "int", "list"])
    def test_a_non_text_name_finds_nothing(self, raw, tmp_path):
        from utils.audio_file_guard import find_served_audio_file

        (tmp_path / "m_fr.mp3").write_bytes(b"x")
        assert find_served_audio_file(tmp_path, (), raw) is None


class TestASubdirIsASingleComponentOfTheBase:
    @pytest.mark.parametrize("subdir", ["../outside", "..", ".", "a/b", ""], ids=["parent-path", "parent", "self", "nested", "empty"])
    def test_a_subdir_that_is_not_a_single_name_is_skipped(self, subdir, tmp_path):
        from utils.audio_file_guard import find_served_audio_file

        base = tmp_path / "base"
        (base / "a" / "b").mkdir(parents=True)
        (tmp_path / "outside").mkdir()
        (tmp_path / "outside" / "m_fr.mp3").write_bytes(b"secret")
        (tmp_path / "m_fr.mp3").write_bytes(b"secret")
        (base / "a" / "b" / "m_fr.mp3").write_bytes(b"secret")
        assert find_served_audio_file(base, (subdir,), "m_fr.mp3") is None
