"""
Garde du fichier servi par GET /v1/audio/{filename} (#21461, #21468).

Les noms que le traducteur produit sont `{messageId|uuid4}_{langue}.{ext}`
(`services/tts/synthesizer.py`) et `{messageId}_{attachmentId}_{langue}_multi.mp3`
(`services/audio_pipeline/multi_speaker_processor.py`). La forme admise,
`[A-Za-z0-9][A-Za-z0-9._-]{0,254}`, les couvre et exclut par construction `.`,
`..`, les fichiers cachés, `/`, `\\`, l'octet nul, les caractères de contrôle,
les espaces et tout caractère hors ASCII.

La base (`OUTPUT_DIR`) est ouverte par chemin, une seule fois. Chaque sous-dossier
(`translated`) est ouvert RELATIVEMENT à ce descripteur sans suivre de lien
(`O_DIRECTORY|O_NOFOLLOW`, #21534) : un sous-dossier absent ou remplacé par un lien
symbolique est sauté. Les sous-dossiers sont essayés dans l'ordre, puis la base.
Le fichier est ouvert UNE seule fois, relativement au descripteur du dossier retenu
et sans suivre de lien, puis admis sur ce descripteur : fichier ordinaire à lien
unique. C'est ce descripteur que l'appelant sert, et qu'il doit fermer ; tous les
descripteurs de dossier sont fermés avant de rendre. Une plateforme sans `O_NOFOLLOW`,
`O_DIRECTORY` ou `dir_fd` ne sert rien. Aucune raison de refus ne sort : l'appelant
rend le même 404 qu'un fichier absent.
"""

import os
import re
import stat
from dataclasses import dataclass
from pathlib import Path
from typing import Optional, Sequence

AUDIO_FILE_NAME_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,254}")


@dataclass(frozen=True)
class ServedAudioFile:
    fd: int
    size: int


def find_served_audio_file(base: Path, subdirs: Sequence[str], raw: object) -> Optional[ServedAudioFile]:
    if not isinstance(raw, str) or AUDIO_FILE_NAME_PATTERN.fullmatch(raw) is None:
        return None
    flags = _no_follow_open_flags()
    if flags is None:
        return None
    base_fd = _open_base(base)
    if base_fd is None:
        return None
    try:
        in_subdirs = (_open_in_subdir(base_fd, subdir, raw, flags) for subdir in subdirs)
        served = next((candidate for candidate in in_subdirs if candidate is not None), None)
        return served if served is not None else _open_in_dir(base_fd, raw, flags)
    finally:
        os.close(base_fd)


def _no_follow_open_flags() -> Optional[int]:
    no_follow = getattr(os, "O_NOFOLLOW", None)
    directory = getattr(os, "O_DIRECTORY", None)
    if no_follow is None or directory is None or os.open not in os.supports_dir_fd:
        return None
    return os.O_RDONLY | no_follow | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_CLOEXEC", 0)


def _open_base(base: Path) -> Optional[int]:
    try:
        return os.open(base, os.O_RDONLY | os.O_DIRECTORY | getattr(os, "O_CLOEXEC", 0))
    except OSError:
        return None


def _open_in_subdir(base_fd: int, subdir: str, name: str, flags: int) -> Optional[ServedAudioFile]:
    if AUDIO_FILE_NAME_PATTERN.fullmatch(subdir) is None:
        return None
    try:
        subdir_fd = os.open(
            subdir,
            os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0),
            dir_fd=base_fd,
        )
    except OSError:
        return None
    try:
        return _open_in_dir(subdir_fd, name, flags)
    finally:
        os.close(subdir_fd)


def _open_in_dir(dir_fd: int, name: str, flags: int) -> Optional[ServedAudioFile]:
    try:
        fd = os.open(name, flags, dir_fd=dir_fd)
    except OSError:
        return None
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
