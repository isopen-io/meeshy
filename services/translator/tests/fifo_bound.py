"""
#21536 — un témoin qui ouvre un tube nommé ne peut pas bloquer la suite.

Sans `O_NONBLOCK`, `open(2)` en lecture sur un FIFO attend un écrivain, sans
borne. L'appel tourne donc dans un fil daemon attendu `FIFO_TIMEOUT` secondes :
s'il vit encore, un écrivain non bloquant est ouvert puis refermé sur le tube
pour le libérer, et le témoin reçoit `blocked=True`, qu'il change en ÉCHEC.
Aucune dépendance (pas de `pytest-timeout`), aucun signal : la borne vaut sous
tous les fils, y compris celui de l'application d'un `TestClient`.
"""

import os
import threading
import time
from dataclasses import dataclass
from typing import Any, Callable, Optional

FIFO_TIMEOUT = 2.0
RELEASE_POLL = 0.01


@dataclass(frozen=True)
class Bounded:
    blocked: bool
    value: Any = None
    error: Optional[BaseException] = None

    def result(self) -> Any:
        if self.error is not None:
            raise self.error
        return self.value


def call_bounded_by_fifo(fifo, call: Callable[[], Any], timeout: float = FIFO_TIMEOUT) -> Bounded:
    outcome = {}

    def run():
        try:
            outcome["value"] = call()
        except BaseException as error:
            outcome["error"] = error

    worker = threading.Thread(target=run, daemon=True)
    worker.start()
    worker.join(timeout)
    blocked = worker.is_alive()
    if blocked:
        _release(fifo, worker, timeout)
    return Bounded(blocked=blocked, value=outcome.get("value"), error=outcome.get("error"))


def _release(fifo, worker: threading.Thread, timeout: float) -> None:
    deadline = time.monotonic() + timeout
    while worker.is_alive() and time.monotonic() < deadline:
        try:
            os.close(os.open(fifo, os.O_WRONLY | os.O_NONBLOCK))
        except OSError:
            pass
        worker.join(RELEASE_POLL)
