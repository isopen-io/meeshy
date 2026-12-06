"""
Publication atomique d'un fichier servi (#22128).

Un fichier de `OUTPUT_DIR/translated` peut être lu par `GET /v1/audio/{filename}`
au moment même où on le régénère ; la réponse a déjà annoncé sa longueur
(décision 2026-12-05, #21677). Un producteur ne l'écrit donc jamais en place : il
travaille sur un jumeau PRIVÉ, dans le même dossier (donc le même système de
fichiers), dont le nom commence par `.` et que la garde du fichier servi refuse
(`utils/audio_file_guard.py`), puis le publie par un seul `os.replace`. Un
descripteur déjà admis garde l'ancien inode, entier, jusqu'à sa fermeture.
"""

import os
import uuid


def private_twin(served_path: str, extension: str) -> str:
    directory, name = os.path.split(served_path)
    stem = name.rsplit(".", 1)[0]
    return os.path.join(directory, f".{stem}.{uuid.uuid4().hex}.{extension}")


def publish(work_path: str, served_path: str) -> str:
    os.replace(work_path, served_path)
    return served_path


def discard(*paths: str) -> None:
    for path in paths:
        try:
            os.unlink(path)
        except OSError:
            pass
