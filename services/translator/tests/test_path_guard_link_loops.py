"""
#21469 — la garde de chemin refuse une boucle de liens quelle que soit la version de Python.

`Path.resolve()` non strict LEVAIT sur une boucle sous 3.10–3.12 et ne lève plus
sous 3.13 : le lien en boucle y était ACCEPTÉ comme enfant direct de la racine.
Ces témoins ne dépendent que de la bibliothèque standard et doivent rendre le
même verdict sous 3.11 (CI, image) et sous 3.13.
"""

import os
import sys
from pathlib import Path

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from utils.path_guard import resolves_as_direct_child  # noqa: E402
from utils.voice_cache_guard import VoiceCacheIdRejected, voice_cache_user_dir  # noqa: E402


@pytest.fixture
def root(tmp_path):
    cache = tmp_path / "cache"
    cache.mkdir()
    return cache


def test_a_link_pointing_at_itself_is_refused(root):
    loop = root / "user_loop"
    loop.symlink_to(loop)

    assert resolves_as_direct_child(root, loop) is False


def test_two_links_pointing_at_each_other_are_refused(root):
    first = root / "user_a"
    second = root / "user_b"
    first.symlink_to(second)
    second.symlink_to(first)

    assert resolves_as_direct_child(root, first) is False
    assert resolves_as_direct_child(root, second) is False


def test_a_dangling_link_to_the_outside_is_refused(root, tmp_path):
    link = root / "user_dangling"
    link.symlink_to(tmp_path / "outside" / "never_created")

    assert resolves_as_direct_child(root, link) is False


def test_a_link_escaping_to_an_existing_directory_is_refused(root, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    link = root / "user_escape"
    link.symlink_to(outside, target_is_directory=True)

    assert resolves_as_direct_child(root, link) is False


def test_a_candidate_that_does_not_exist_yet_is_accepted(root):
    assert resolves_as_direct_child(root, root / "user_new") is True


def test_an_ordinary_direct_child_is_accepted(root):
    child = root / "user_existing"
    child.mkdir()

    assert resolves_as_direct_child(root, child) is True


def test_a_grandchild_is_refused(root):
    nested = root / "user_x"
    nested.mkdir()

    assert resolves_as_direct_child(root, nested / "deeper") is False


def test_the_voice_cache_refuses_a_looping_user_dir(root):
    loop = root / "user_loop"
    loop.symlink_to(loop)

    with pytest.raises(VoiceCacheIdRejected) as rejected:
        voice_cache_user_dir(root, "user_loop")

    assert rejected.value.reason == "outside_cache"


def test_the_voice_cache_still_names_a_dir_it_is_about_to_create(root):
    assert voice_cache_user_dir(root, "user_new") == root / "user_new"


def test_a_dangling_link_to_a_sibling_not_yet_created_is_refused(root):
    link = root / "user_dangling_inside"
    link.symlink_to(root / "user_not_yet_created")

    assert resolves_as_direct_child(root, link) is False


def test_the_voice_cache_refuses_a_dangling_user_dir(root):
    (root / "user_dangling_inside").symlink_to(root / "user_not_yet_created")

    with pytest.raises(VoiceCacheIdRejected) as rejected:
        voice_cache_user_dir(root, "user_dangling_inside")

    assert rejected.value.reason == "outside_cache"


def test_a_root_that_does_not_exist_is_refused(tmp_path):
    missing = tmp_path / "missing_cache"

    assert resolves_as_direct_child(missing, missing / "user_new") is False


def test_a_root_that_is_a_link_still_accepts_its_children(root, tmp_path):
    linked_root = tmp_path / "linked_cache"
    linked_root.symlink_to(root, target_is_directory=True)
    (root / "user_existing").mkdir()

    assert resolves_as_direct_child(linked_root, linked_root / "user_new") is True
    assert resolves_as_direct_child(linked_root, linked_root / "user_existing") is True


def test_a_parent_that_only_resolves_lexically_is_refused(root):
    candidate = root / "user_ghost" / ".." / "user_new"

    assert resolves_as_direct_child(root, candidate) is False


def test_a_root_that_only_resolves_lexically_is_refused(root):
    lexical_root = root / "ghost" / ".."

    assert resolves_as_direct_child(lexical_root, root / "user_new") is False


def test_a_candidate_carrying_a_null_byte_is_refused(root):
    assert resolves_as_direct_child(root, root / "a\0b") is False
