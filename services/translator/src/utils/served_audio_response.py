"""
Réponse qui sert le descripteur admis par `audio_file_guard` (#21468).

Le corps est lu sur CE descripteur, jamais en rouvrant un chemin, et la longueur
annoncée est celle du `fstat` de l'admission : la lecture s'arrête à `size` octets
même si le fichier a grandi depuis, ou à sa fin s'il a rétréci (#21535).

Un fichier qui rétrécit après l'admission rend un corps plus court que le
`Content-Length` déjà parti (le serveur HTTP doit alors couper, non mesuré) : inhérent une fois les
en-têtes envoyés, et rien ne bourre la différence (#21677). La première lecture
courte termine le corps, qui reste donc un préfixe contigu du contenu admis, même
si le fichier regrandit ensuite. Un corps complet n'est garanti que par des
producteurs qui n'écrivent jamais en place (temporaire puis `os.replace`).

Le descripteur est fermé UNE fois : quand la réponse se termine, qu'elle ait été
envoyée en entier ou que le client ait coupé, ou quand une réponse jamais appelée
est ramassée. Après la fin d'une réponse, rien ne referme ce numéro, que le
processus a pu réattribuer à un autre fichier.

La fermeture n'interrompt jamais une lecture en vol (#21676), et c'est le protocole
`_Descriptor` qui le garantit : la demande de fermeture est différée tant qu'une
lecture tourne, le dernier des deux qui relâche le verrou ferme le numéro, une fois,
et aucune lecture ne commence après la demande. Une requête annulée lève à l'`await`
sans attendre le fil de `os.pread` ; la fin de la réponse attend ensuite que cette
lecture rende, au plus `READ_DRAIN_TIMEOUT` secondes, pour fermer avant de rendre la
main. Cette attente est une commodité, pas la garantie (#21714) : le
`CancelScope(shield=True)` d'anyio n'arrête pas un second `Task.cancel()` natif, et
si l'attente est interrompue ou expire, le fil ferme le numéro dès que sa lecture
rend. L'arrêt ne bloque jamais indéfiniment.
Une erreur de lecture disque est journalisée là où elle naît, avec le nom servi et
l'errno (#21715) : sous une spec ASGI >= 2.4, Starlette change toute `OSError` de
l'envoi en `ClientDisconnect`, ce qui confondrait un EIO avec une coupure client.
Pas de support des plages (`Range`) : aucun appelant connu de GET /v1/audio/.
"""

import errno
import logging
import os
import threading
import weakref
from typing import AsyncIterator

from anyio import CancelScope, move_on_after, sleep, to_thread
from starlette.responses import StreamingResponse
from starlette.types import Receive, Scope, Send

from utils.audio_file_guard import ServedAudioFile

logger = logging.getLogger(__name__)
CHUNK_SIZE = 64 * 1024
READ_DRAIN_TIMEOUT = 5.0
READ_DRAIN_POLL = 0.001


class _Descriptor:
    def __init__(self, fd: int) -> None:
        self._fd = fd
        self._lock = threading.Lock()
        self._reading = False
        self._closing = False
        self._closed = False

    def pread(self, length: int, offset: int) -> bytes:
        with self._lock:
            if self._closing:
                return b""
            self._reading = True
        try:
            return os.pread(self._fd, length, offset)
        finally:
            with self._lock:
                self._reading = False
                self._close_if_idle()

    @property
    def reading(self) -> bool:
        with self._lock:
            return self._reading

    def close(self) -> None:
        with self._lock:
            self._closing = True
            self._close_if_idle()

    def _close_if_idle(self) -> None:
        if self._closed or self._reading or not self._closing:
            return
        self._closed = True
        os.close(self._fd)


class ServedAudioResponse(StreamingResponse):
    def __init__(self, served: ServedAudioFile, *, filename: str, media_type: str) -> None:
        descriptor = _Descriptor(served.fd)
        super().__init__(
            _chunks(descriptor, served.size, filename),
            media_type=media_type,
            headers={
                "content-length": str(served.size),
                "content-disposition": f'attachment; filename="{filename}"',
            },
        )
        self._descriptor = descriptor
        self._close = weakref.finalize(self, descriptor.close)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            try:
                with CancelScope(shield=True):
                    await _drain_read_in_flight(self._descriptor)
            finally:
                self._close()


async def _drain_read_in_flight(descriptor: _Descriptor) -> None:
    with move_on_after(READ_DRAIN_TIMEOUT):
        while descriptor.reading:
            await sleep(READ_DRAIN_POLL)


async def _chunks(descriptor: _Descriptor, size: int, filename: str) -> AsyncIterator[bytes]:
    for offset in range(0, size, CHUNK_SIZE):
        wanted = min(CHUNK_SIZE, size - offset)
        try:
            chunk = await to_thread.run_sync(descriptor.pread, wanted, offset)
        except OSError as error:
            logger.error(
                "[TRANSLATOR] Audio read failed: file=%s errno=%s offset=%d",
                filename,
                errno.errorcode.get(error.errno, error.errno),
                offset,
            )
            raise
        if chunk:
            yield chunk
        if len(chunk) < wanted:
            return
