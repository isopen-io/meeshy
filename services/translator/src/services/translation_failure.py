"""Ce que le translator dit à la passerelle quand une langue ne part pas (#26284).

Codes partagés avec `services/gateway/src/services/zmq-translation/types.ts`.
Chacun est NÉGOCIÉ : il ne part que vers une passerelle qui l'a annoncé
(`acceptsErrorCodes`). Une plus ancienne solderait la tâche entière et
compterait l'échec à son disjoncteur ; elle garde le silence d'avant.
"""

from typing import Any

# Refus TERMINAL : la sortie du modèle est inutilisable pour ce texte et cette
# langue, la relancer rendrait la même. Le lecteur garde l'original.
TRANSLATION_REJECTED = 'TRANSLATION_REJECTED'

# Échec PASSAGER (délai d'inférence, modèle indisponible) : à redemander.
TRANSLATION_FAILED = 'TRANSLATION_FAILED'

# Réponse à un renvoi : la tâche est toujours en file ou en cours.
TRANSLATION_IN_PROGRESS = 'TRANSLATION_IN_PROGRESS'

_WIRE_LABELS = {
    TRANSLATION_REJECTED: 'translation rejected',
    TRANSLATION_FAILED: 'translation failed',
    TRANSLATION_IN_PROGRESS: 'translation in progress',
}


def with_reply_context(task: Any, result: dict) -> dict:
    """Ce dont la publication a besoin pour DIRE un échec, et que seul la tâche sait."""
    return {
        **result,
        'conversationId': getattr(task, 'conversation_id', None),
        'acceptedErrorCodes': tuple(getattr(task, 'accepted_error_codes', ())),
    }


def failure_message(code: str, task_id: str, message_id: Any, conversation_id: Any, target_language: str = None) -> dict:
    """La trame d'un échec : un libellé FIXE, jamais le texte ni l'exception."""
    return {
        'type': 'translation_error',
        'taskId': task_id,
        'messageId': message_id,
        'error': _WIRE_LABELS[code],
        'errorCode': code,
        'conversationId': conversation_id,
        **({'targetLanguage': target_language} if target_language else {}),
    }
