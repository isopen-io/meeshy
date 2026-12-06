"""
#21536 — la borne des témoins FIFO tient d'elle-même.

Sans ce fichier, `fifo_bound` n'est prouvée qu'en retirant `O_NONBLOCK` du code
de production à la main. Ici, l'appel qui bloque est un vrai `open(2)` en
lecture sur un tube nommé, sans `O_NONBLOCK` : la borne doit le signaler, puis
le libérer pour qu'aucun fil ne survive au témoin. Ce cas tourne dans un
sous-processus borné, pour qu'une borne cassée (un `join` sans délai) rende un
échec au lieu de figer la suite.
"""

import os
import subprocess
import sys

import pytest


TESTS_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, TESTS_DIR)

from fifo_bound import call_bounded_by_fifo  # noqa: E402


pytestmark = pytest.mark.skipif(not hasattr(os, "mkfifo"), reason="tubes nommés POSIX")

SHORT = 0.2
CHILD_BUDGET = 30

BLOCKING_CHILD = """
import os, sys, threading
sys.path.insert(0, sys.argv[1])
from fifo_bound import call_bounded_by_fifo
fifo = sys.argv[2]
bounded = call_bounded_by_fifo(fifo, lambda: os.open(fifo, os.O_RDONLY), timeout=float(sys.argv[3]))
if bounded.value is not None:
    os.close(bounded.value)
alive = [thread for thread in threading.enumerate() if thread is not threading.main_thread()]
print(f"blocked={bounded.blocked} released={bounded.value is not None} alive={len(alive)}")
"""


def _fifo(tmp_path):
    fifo = tmp_path / "pipe"
    os.mkfifo(fifo)
    return fifo


def test_a_call_that_returns_is_not_blocked_and_gives_its_value(tmp_path):
    bounded = call_bounded_by_fifo(_fifo(tmp_path), lambda: 42, timeout=SHORT)
    assert not bounded.blocked
    assert bounded.result() == 42


def test_the_error_raised_by_the_call_is_raised_again_by_result(tmp_path):
    error = ValueError("lecture refusée")

    def refuse():
        raise error

    bounded = call_bounded_by_fifo(_fifo(tmp_path), refuse, timeout=SHORT)
    assert not bounded.blocked
    with pytest.raises(ValueError) as caught:
        bounded.result()
    assert caught.value is error


def test_a_call_blocked_on_the_fifo_is_reported_then_released_without_leaking_a_thread(tmp_path):
    fifo = _fifo(tmp_path)
    child = subprocess.run(
        [sys.executable, "-c", BLOCKING_CHILD, TESTS_DIR, str(fifo), str(SHORT)],
        capture_output=True,
        text=True,
        timeout=CHILD_BUDGET,
    )
    assert child.returncode == 0, child.stderr
    assert child.stdout.strip() == "blocked=True released=True alive=0"
