"""
Confinement d'un chemin construit depuis une donnée de requête (#18695, #21461).

Un nom admis par une forme stricte peut encore sortir de sa racine par un lien
symbolique. Le chemin rendu n'est accepté que si, liens résolus, son parent est
exactement la racine résolue. Une résolution impossible (boucle de liens) refuse.
"""

from pathlib import Path


def resolves_as_direct_child(root: Path, candidate: Path) -> bool:
    try:
        return Path(candidate).resolve().parent == Path(root).resolve()
    except (OSError, RuntimeError):
        return False
