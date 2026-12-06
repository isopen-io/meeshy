"""
Racine que GET /v1/audio/{filename} sert (#21467).

La route cherche dans `served_audio_root() / "translated"` puis dans la racine ;
un producteur dont l'`audio_url` pointe vers cette route écrit sous la même
racine, jamais sous un chemin relatif au répertoire courant du processus.
"""

import os
from pathlib import Path

SERVED_AUDIO_SUBDIRS = ("translated",)

_DEFAULT_OUTPUT_DIR = Path(__file__).parent.parent.parent / "outputs" / "audio"


def served_audio_root() -> Path:
    return Path(os.getenv("OUTPUT_DIR", str(_DEFAULT_OUTPUT_DIR)))


def served_translated_audio_dir() -> Path:
    return served_audio_root() / SERVED_AUDIO_SUBDIRS[0]
