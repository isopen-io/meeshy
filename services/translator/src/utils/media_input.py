"""
Ce que ffmpeg a le droit d'ouvrir quand le traducteur lit un son reçu (#26415).

Même règle que la passerelle (`services/gateway/src/services/attachments/media-input.ts`) :
le disque seul, et les conteneurs que Meeshy reçoit. Les bibliothèques du traducteur
(faster-whisper, librosa, pydub) ouvrent un fichier sans prendre d'options : le contenu
se vérifie donc une fois, au moment où le son est écrit.
"""

import logging
import subprocess
from pathlib import Path
from typing import List, Tuple, Union

logger = logging.getLogger(__name__)

READABLE_CONTAINERS: Tuple[str, ...] = (
    "mov", "mp4", "m4a", "3gp", "3g2", "mj2",
    "matroska", "webm", "ogg",
    "mp3", "aac", "wav", "aiff", "caf", "flac", "amr",
    "avi", "flv", "asf", "mpeg", "mpegts",
)

MEDIA_INPUT_OPTIONS: Tuple[str, ...] = (
    "-protocol_whitelist", "file",
    "-format_whitelist", ",".join(READABLE_CONTAINERS),
)

PROBE_TIMEOUT_SECONDS = 15


class UnreadableRecording(ValueError):
    """Son refusé. `reason` est un libellé fixe, sans donnée de requête."""

    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(f"Unreadable recording: {reason}")


def media_input(path: Union[str, Path]) -> List[str]:
    """Les arguments d'entrée d'une commande ffmpeg ou ffprobe."""
    return [*MEDIA_INPUT_OPTIONS, "-i", str(path)]


def admit_recording(path: Union[str, Path]) -> str:
    """Rend le chemin d'un son dont le conteneur est connu, sinon lève."""
    command = ["ffprobe", "-v", "error", "-show_entries", "format=format_name", *media_input(path)]
    try:
        probed = subprocess.run(command, capture_output=True, timeout=PROBE_TIMEOUT_SECONDS)
    except subprocess.TimeoutExpired:
        raise UnreadableRecording("probe_timeout") from None
    except OSError as error:
        logger.error("[TRANSLATOR] ffprobe ne se lance pas : %s", type(error).__name__)
        raise UnreadableRecording("probe_unavailable") from None
    if probed.returncode != 0:
        raise UnreadableRecording("unknown_container")
    return str(path)


def write_recording(path: Union[str, Path], content: bytes) -> str:
    """Écrit un son reçu et rend son chemin ; un son refusé ne reste pas sur le disque."""
    target = Path(path)
    target.write_bytes(content)
    try:
        return admit_recording(target)
    except UnreadableRecording:
        target.unlink(missing_ok=True)
        raise
