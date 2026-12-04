"""
Garde du fichier servi par GET /v1/audio/{filename} (#21461, #21468).

Les noms que le traducteur produit sont `{messageId|uuid4}_{langue}.{ext}`
(`services/tts/synthesizer.py`) et `{messageId}_{attachmentId}_{langue}_multi.mp3`
(`services/audio_pipeline/multi_speaker_processor.py`). La forme admise,
`[A-Za-z0-9][A-Za-z0-9._-]{0,254}`, les couvre et exclut par construction `.`,
`..`, les fichiers cachés, `/`, `\\`, l'octet nul, les caractères de contrôle,
les espaces et tout caractère hors ASCII.

Le fichier est ouvert UNE seule fois, relativement à un descripteur de sa racine
et sans suivre de lien (`O_NOFOLLOW`), puis admis sur ce descripteur : fichier
ordinaire à lien unique. C'est ce descripteur que l'appelant sert, et qu'il doit
fermer. Les racines sont essayées dans l'ordre. Une plateforme sans `O_NOFOLLOW`,
`O_DIRECTORY` ou `dir_fd` ne sert rien. Aucune raison de refus ne sort : l'appelant
rend le même 404 qu'un fichier absent.
"""

import os
import re
import stat
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Optional

AUDIO_FILE_NAME_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,254}")


@dataclass(frozen=True)
class ServedAudioFile:
    fd: int
    size: int


def find_served_audio_file(roots: Iterable[Path], raw: object) -> Optional[ServedAudioFile]:
    if not isinstance(raw, str) or AUDIO_FILE_NAME_PATTERN.fullmatch(raw) is None:
        return None
    flags = _no_follow_open_flags()
    if flags is None:
        return None
    return next(
        (served for served in (_open_in_root(Path(root), raw, flags) for root in roots) if served is not None),
        None,
    )


def _no_follow_open_flags() -> Optional[int]:
    no_follow = getattr(os, "O_NOFOLLOW", None)
    directory = getattr(os, "O_DIRECTORY", None)
    if no_follow is None or directory is None or os.open not in os.supports_dir_fd:
        return None
    return os.O_RDONLY | no_follow | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_CLOEXEC", 0)


def _open_in_root(root: Path, name: str, flags: int) -> Optional[ServedAudioFile]:
    try:
        root_fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | getattr(os, "O_CLOEXEC", 0))
    except OSError:
        return None
    try:
        fd = os.open(name, flags, dir_fd=root_fd)
    except OSError:
        return None
    finally:
        os.close(root_fd)
    return _admitted(fd)


def _admitted(fd: int) -> Optional[ServedAudioFile]:
    try:
        status = os.fstat(fd)
    except OSError:
        os.close(fd)
        return None
    if stat.S_ISREG(status.st_mode) and status.st_nlink == 1:
        return ServedAudioFile(fd=fd, size=status.st_size)
    os.close(fd)
    return None
