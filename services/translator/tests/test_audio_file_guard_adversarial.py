"""
Témoins de l'audit adversarial de #21534 : mutants survivants de la garde.

Un sous-dossier `translated` remplacé par un tube nommé ne bloque pas la requête
(O_DIRECTORY), un `fstat` qui échoue ne laisse aucun descripteur ouvert, et une
plateforme dont `os.open` ne prend pas `dir_fd` ne sert rien.
"""

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from fifo_bound import call_bounded_by_fifo  # noqa: E402
from test_audio_file_served_descriptor import _open_fds_under  # noqa: E402
from utils.audio_file_guard import find_served_audio_file  # noqa: E402

LEGIT = b"legit-audio"


def test_a_translated_subdir_swapped_for_a_fifo_never_blocks_the_request(tmp_path):
    os.mkfifo(tmp_path / "translated")
    (tmp_path / "root_fr.mp3").write_bytes(LEGIT)
    bounded = call_bounded_by_fifo(
        tmp_path / "translated",
        lambda: find_served_audio_file(tmp_path, ("translated",), "root_fr.mp3"),
    )
    served = bounded.result()
    if served is not None:
        os.close(served.fd)
    assert not bounded.blocked
    assert served is not None and served.size == len(LEGIT)


def test_no_descriptor_leaks_when_fstat_fails(tmp_path, monkeypatch):
    (tmp_path / "translated").mkdir()
    (tmp_path / "translated" / "m_fr.mp3").write_bytes(LEGIT)
    before = _open_fds_under(tmp_path)

    def failing_fstat(fd):
        raise OSError("fstat refused")

    monkeypatch.setattr(os, "fstat", failing_fstat)
    served = find_served_audio_file(tmp_path, ("translated",), "m_fr.mp3")
    monkeypatch.undo()
    assert served is None
    assert _open_fds_under(tmp_path) == before


def test_a_platform_whose_open_takes_no_dir_fd_serves_nothing(tmp_path, monkeypatch):
    (tmp_path / "translated").mkdir()
    (tmp_path / "translated" / "m_fr.mp3").write_bytes(LEGIT)
    monkeypatch.setattr(os, "supports_dir_fd", set())
    assert find_served_audio_file(tmp_path, ("translated",), "m_fr.mp3") is None
