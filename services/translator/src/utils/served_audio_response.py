"""
Réponse qui sert le descripteur admis par `audio_file_guard` (#21468).

Le corps est lu sur CE descripteur, jamais en rouvrant un chemin, et la longueur
annoncée est celle du `fstat` de l'admission : la lecture s'arrête à `size` octets
même si le fichier a grandi depuis, ou à sa fin s'il a rétréci (#21535). Le
descripteur est fermé UNE fois : quand la réponse se termine, qu'elle ait été
envoyée en entier ou que le client ait coupé, ou quand une réponse jamais appelée
est ramassée. Après la fin d'une réponse, rien ne referme ce numéro, que le
processus a pu réattribuer à un autre fichier.
Pas de support des plages (`Range`) : aucun appelant connu de GET /v1/audio/.
"""

import os
import weakref
from typing import AsyncIterator

from anyio import to_thread
from starlette.responses import StreamingResponse
from starlette.types import Receive, Scope, Send

from utils.audio_file_guard import ServedAudioFile

CHUNK_SIZE = 64 * 1024


class ServedAudioResponse(StreamingResponse):
    def __init__(self, served: ServedAudioFile, *, filename: str, media_type: str) -> None:
        super().__init__(
            _chunks(served.fd, served.size),
            media_type=media_type,
            headers={
                "content-length": str(served.size),
                "content-disposition": f'attachment; filename="{filename}"',
            },
        )
        self._close = weakref.finalize(self, os.close, served.fd)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            self._close()


async def _chunks(fd: int, size: int) -> AsyncIterator[bytes]:
    for offset in range(0, size, CHUNK_SIZE):
        wanted = min(CHUNK_SIZE, size - offset)
        chunk = await to_thread.run_sync(os.pread, fd, wanted, offset)
        if chunk:
            yield chunk
        if len(chunk) < wanted:
            return
