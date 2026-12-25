"""Un vrai son d'un dixième de seconde : ce que les portes du traducteur admettent (#26415)."""

import io
import wave


def _silent_wav(seconds: float = 0.1, rate: int = 8000) -> bytes:
    held = io.BytesIO()
    with wave.open(held, "wb") as recording:
        recording.setnchannels(1)
        recording.setsampwidth(2)
        recording.setframerate(rate)
        recording.writeframes(bytes(2 * int(seconds * rate)))
    return held.getvalue()


REAL_RECORDING = _silent_wav()
