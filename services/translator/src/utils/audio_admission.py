"""
L'admission des requêtes `audio_process` (#11268) : le vocal d'un MESSAGE passe
avant le média d'un POST.

Chaque requête `audio_process` lançait jusqu'ici sa tâche sans attendre : dix
médias de post arrivés d'un coup partageaient le processeur avec le vocal qu'un
lecteur attend dans une conversation. Les requêtes entrent désormais par une
admission à concurrence BORNÉE (`AUDIO_PROCESS_CONCURRENCY`, 2 par défaut) ;
quand une place se libère, la plus haute priorité part d'abord, puis l'ordre
d'arrivée départage. Une tâche qui échoue rend sa place.

Il y a DEUX places, de même borne (#26330) : la transcription, puis la traduction et
la synthèse. La synthèse dure bien plus longtemps : en gardant une place unique du
début à la fin, deux vocaux en synthèse retenaient la transcription de tous les
suivants. `transcription_published()` fait passer la tâche de l'une à l'autre.

La synthèse d'un post a ses places à elle : il demande sa voix dans toutes les
langues, près d'une heure, et deux posts fermaient la synthèse aux messages.

Le gateway marque un média de post par `postId` / `postMediaId`
(`AudioProcessRequest`, `services/gateway/src/services/zmq-translation/types.ts`).
"""

from __future__ import annotations

import asyncio
import heapq
import itertools
from contextvars import ContextVar
from typing import Awaitable, Callable, Mapping, TypeVar

MESSAGE_VOICE = 0
POST_MEDIA = 1

DEFAULT_CONCURRENCY = 2

T = TypeVar("T")


def audio_request_priority(request: Mapping[str, object]) -> int:
    return POST_MEDIA if request.get("postId") or request.get("postMediaId") else MESSAGE_VOICE


def audio_process_concurrency(env: Mapping[str, str]) -> int:
    raw = env.get("AUDIO_PROCESS_CONCURRENCY", "")
    return int(raw) if raw.isdigit() and int(raw) > 0 else DEFAULT_CONCURRENCY


class _Gate:
    def __init__(self, concurrency: int) -> None:
        self._free = max(1, concurrency)
        self._waiting: list[tuple[int, int, asyncio.Future[None]]] = []
        self._arrival = itertools.count()

    async def acquire(self, priority: int) -> None:
        if self._free > 0 and not self._waiting:
            self._free -= 1
            return
        turn: asyncio.Future[None] = asyncio.get_running_loop().create_future()
        heapq.heappush(self._waiting, (priority, next(self._arrival), turn))
        try:
            await turn
        except asyncio.CancelledError:
            if turn.done() and not turn.cancelled():
                self.release()
            raise

    def release(self) -> None:
        while self._waiting:
            _, _, turn = heapq.heappop(self._waiting)
            if not turn.done():
                turn.set_result(None)
                return
        self._free += 1


class _Place:
    """La place que tient UNE tâche : la transcription d'abord, la synthèse ensuite."""

    def __init__(self, priority: int, synthesis: _Gate) -> None:
        self.priority = priority
        self._synthesis = synthesis
        self._held: _Gate | None = None

    async def enter(self, gate: _Gate) -> None:
        self.leave()
        await gate.acquire(self.priority)
        self._held = gate

    async def move_to_synthesis(self) -> None:
        if self._held is not self._synthesis:
            await self.enter(self._synthesis)

    def leave(self) -> None:
        if self._held is not None:
            held, self._held = self._held, None
            held.release()


_current_place: ContextVar[_Place | None] = ContextVar("audio_admission_place", default=None)


def current_audio_priority() -> int:
    """La priorité de la tâche en cours ; hors de toute admission, quelqu'un attend en face."""
    place = _current_place.get()
    return MESSAGE_VOICE if place is None else place.priority


async def transcription_published() -> None:
    """La tâche en cours a publié sa transcription : elle cède sa place et attend celle de la synthèse."""
    place = _current_place.get()
    if place is not None:
        await place.move_to_synthesis()


class AudioAdmission:
    def __init__(self, concurrency: int = DEFAULT_CONCURRENCY) -> None:
        self._transcription = _Gate(concurrency)
        self._message_synthesis = _Gate(concurrency)
        self._post_synthesis = _Gate(concurrency)

    async def run(self, priority: int, start: Callable[[], Awaitable[T]]) -> T:
        place = _Place(priority, self._post_synthesis if priority == POST_MEDIA else self._message_synthesis)
        await place.enter(self._transcription)
        token = _current_place.set(place)
        try:
            return await start()
        finally:
            _current_place.reset(token)
            place.leave()
