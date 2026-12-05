"""
Réponse qui sert le descripteur admis par `audio_file_guard` (#21468).

Le corps est lu sur CE descripteur, jamais en rouvrant un chemin, et la longueur
annoncée est celle du `fstat` de l'admission. Le descripteur est fermé quand la
réponse se termine, qu'elle ait été envoyée en entier ou que le client ait coupé.
Pas de support des plages (`Range`) : aucun appelant connu de GET /v1/audio/.
"""

import os
from typing import AsyncIterator

from anyio import to_thread
from starlette.responses import StreamingResponse
from starlette.types import Receive, Scope, Send

from utils.audio_file_guard import ServedAudioFile

CHUNK_SIZE = 64 * 1024


class ServedAudioResponse(StreamingResponse):
    def __init__(self, served: ServedAudioFile, *, filename: str, media_type: str) -> None:
        super().__init__(
            _chunks(served.fd),
            media_type=media_type,
            headers={
                "content-length": str(served.size),
                "content-disposition": f'attachment; filename="{filename}"',
            },
        )
        self._fd = served.fd

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            os.close(self._fd)


async def _chunks(fd: int) -> AsyncIterator[bytes]:
    while chunk := await to_thread.run_sync(os.read, fd, CHUNK_SIZE):
        yield chunk
