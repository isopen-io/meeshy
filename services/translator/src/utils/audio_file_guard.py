"""
Garde du nom de fichier servi par GET /v1/audio/{filename} (#21461).

Les noms que le traducteur produit sont `{messageId|uuid4}_{langue}.{ext}`
(`services/tts/synthesizer.py`) et `{messageId}_{attachmentId}_{langue}_multi.mp3`
(`services/audio_pipeline/multi_speaker_processor.py`). La forme admise,
`[A-Za-z0-9][A-Za-z0-9._-]{0,254}`, les couvre et exclut par construction `.`,
`..`, les fichiers cachés, `/`, `\\`, l'octet nul, les caractères de contrôle,
les espaces et tout caractère hors ASCII.

Le fichier rendu est un fichier ordinaire, enfant direct de sa racine liens
résolus, cherché dans l'ordre des racines données. Aucune raison de refus ne
sort : l'appelant rend le même 404 qu'un fichier absent.
"""

import re
from pathlib import Path
from typing import Iterable, Optional

from utils.path_guard import resolves_as_direct_child

AUDIO_FILE_NAME_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,254}")


def find_served_audio_file(roots: Iterable[Path], raw: object) -> Optional[Path]:
    if not isinstance(raw, str) or AUDIO_FILE_NAME_PATTERN.fullmatch(raw) is None:
        return None
    return next(
        (
            Path(root) / raw
            for root in roots
            if (Path(root) / raw).is_file() and resolves_as_direct_child(root, Path(root) / raw)
        ),
        None,
    )
