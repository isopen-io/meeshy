"""#26342 — faster-whisper décode en LISANT ses segments : cette lecture ne se fait jamais sur la boucle principale."""
import threading
from types import SimpleNamespace

import pytest

from services.transcription_service import TranscriptionService


@pytest.mark.asyncio
async def test_the_segments_are_decoded_outside_the_event_loop_thread():
    decoded_on = []

    def segments():
        decoded_on.append(threading.get_ident())
        yield "bonjour"

    model = SimpleNamespace(transcribe=lambda *args, **kwargs: (segments(), "info"))
    service = TranscriptionService.__new__(TranscriptionService)

    result = await service._run_whisper("vocal.m4a", model, True)

    assert result == (["bonjour"], "info")
    assert decoded_on and threading.get_ident() not in decoded_on
