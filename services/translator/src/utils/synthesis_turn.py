"""Le tour de parole d'un modèle qui ne sait dire qu'une voix à la fois (#26330).

Une voix demandée pour le vocal d'un MESSAGE parle avant celles d'un POST, puis
l'ordre d'arrivée départage : un post parlé demande sa voix dans toutes les
langues, près d'une heure de synthèse que personne n'attend en face.

Attendre n'occupe aucun fil. La garde est un `threading.Lock`, tenu le temps
d'un changement de file : le modèle peut être servi depuis plusieurs boucles.
"""

import asyncio
import heapq
import itertools
import threading
from concurrent.futures import Future

from utils.audio_admission import current_audio_priority


class SynthesisTurn:
    def __init__(self) -> None:
        self._guard = threading.Lock()
        self._taken = False
        self._waiting: "list[tuple[int, int, Future[None]]]" = []
        self._arrival = itertools.count()

    async def __aenter__(self) -> "SynthesisTurn":
        with self._guard:
            if not self._taken:
                self._taken = True
                return self
            turn: "Future[None]" = Future()
            heapq.heappush(self._waiting, (current_audio_priority(), next(self._arrival), turn))
        try:
            await asyncio.wrap_future(turn)
        except asyncio.CancelledError:
            if not turn.cancel():
                self._pass_on()
            raise
        return self

    async def __aexit__(self, *_: object) -> None:
        self._pass_on()

    def _pass_on(self) -> None:
        with self._guard:
            while self._waiting:
                _, _, turn = heapq.heappop(self._waiting)
                if turn.set_running_or_notify_cancel():
                    break
            else:
                self._taken = False
                return
        turn.set_result(None)
