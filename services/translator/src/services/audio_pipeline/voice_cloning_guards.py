"""Gardes du clonage vocal dans le pipeline audio (#17309).

La passerelle décide si une voix peut être clonée (consentement ET 18 ans révolus)
et le dit par `generate_voice_clone`. Le chemin multi-locuteur crée un modèle de
voix pour CHAQUE locuteur : il n'est donc emprunté que si le clonage est autorisé.
Sinon, l'audio prend la chaîne mono-locuteur, en voix générique.
"""

from typing import Any, Optional, Sequence


def takes_multi_speaker_path(
    speaker_count: Optional[int],
    segments: Optional[Sequence[Any]],
    generate_voice_clone: bool,
) -> bool:
    """True si l'audio part dans le chemin multi-locuteur (un modèle de voix par locuteur)."""
    return bool(generate_voice_clone and speaker_count is not None and speaker_count > 1 and segments)


def voice_owner_is_the_only_or_main_speaker(
    speaker_count: Optional[int],
    sender_speaker_id: Optional[str],
    primary_speaker_id: Optional[str],
) -> bool:
    """True si la voix apprise dans l'audio est bien celle de son auteur (#26323).

    Le modèle s'apprend sur le locuteur PRINCIPAL. À plusieurs voix, ce n'est l'auteur que s'il a
    été reconnu et s'il est ce locuteur : sinon la voix d'une autre personne deviendrait la sienne.
    """
    if speaker_count is None or speaker_count <= 1:
        return True
    return sender_speaker_id is not None and sender_speaker_id == primary_speaker_id
