"""
Confinement d'un chemin construit depuis une donnée de requête (#18695, #21469).

Un nom admis par une forme stricte peut encore sortir de sa racine par un lien
symbolique. Le chemin rendu n'est accepté que si, liens résolus, son parent est
exactement la racine résolue.

La résolution est STRICTE : `Path.resolve()` non strict levait sur une boucle de
liens jusqu'à Python 3.12 et ne lève plus depuis 3.13, si bien que le verdict
dépendait de l'interpréteur. Un candidat qui existe (lien pendant compris) doit
se résoudre entièrement ; un candidat qui n'existe pas encore, dossier que
l'appelant va créer, se juge sur son parent résolu strictement. Boucle de liens,
lien pendant, racine introuvable, octet nul dans le nom : toute résolution
qui n'aboutit pas refuse.
"""

import os
from pathlib import Path


def resolves_as_direct_child(root: Path, candidate: Path) -> bool:
    candidate = Path(candidate)
    try:
        resolved_root = Path(root).resolve(strict=True)
        try:
            os.lstat(candidate)
        except FileNotFoundError:
            return candidate.parent.resolve(strict=True) == resolved_root
        return candidate.resolve(strict=True).parent == resolved_root
    except (OSError, RuntimeError, ValueError):
        return False
