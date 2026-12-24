"""Le tour de parole d'un modèle qui ne sait dire qu'une voix à la fois (#26330).

L'attente se fait dans SON fil, un seul pour toute la file : attendre dans les
fils partagés du service les remplissait, et la voix qui avait la parole n'avait
plus de fil pour parler. Le verrou reste un `threading.Lock` : le modèle peut
être servi depuis plusieurs boucles.
"""

import asyncio
import threading
from concurrent.futures import Future, ThreadPoolExecutor


class SynthesisTurn:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._queue = ThreadPoolExecutor(max_workers=1, thread_name_prefix="synthesis_turn")

    async def __aenter__(self) -> "SynthesisTurn":
        turn: "Future[bool]" = self._queue.submit(self._lock.acquire)
        try:
            await asyncio.wrap_future(turn)
        except asyncio.CancelledError:
            turn.add_done_callback(self._give_back)
            raise
        return self

    async def __aexit__(self, *_: object) -> None:
        self._lock.release()

    def _give_back(self, turn: "Future[bool]") -> None:
        if not turn.cancelled():
            self._lock.release()
