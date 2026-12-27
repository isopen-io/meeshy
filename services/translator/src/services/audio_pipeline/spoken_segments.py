"""
Calage d'un son traduit, déduit du texte que la synthèse vient de prononcer.

Le texte est connu et la durée mesurée : chaque passage reçoit une part de la
durée selon sa longueur, et une pause en plus après une ponctuation. Écouter le
son de nouveau avec Whisper donnait un calage plus fin, mais occupait la machine
plus longtemps que la synthèse elle-même, et rendait parfois d'autres mots que
ceux de la traduction (#26330).
"""

import re
from itertools import accumulate
from typing import Any, Dict, List, Optional

MAX_WORDS = 5
LONGEST_WORD = 30
UNSPACED_PASSAGE = 12
SENTENCE_END = ".!?…。！？؟।"
PAUSE_WEIGHT = {**dict.fromkeys(SENTENCE_END, 6), **dict.fromkeys(",;:，、；：،", 3)}

_SENTENCE = re.compile(rf"[^{SENTENCE_END}]*[{SENTENCE_END}]+(?=\s|$|[^\x00-\u024f])|.+?$", re.S)


def _pieces(word: str) -> List[str]:
    """Une écriture sans espaces n'a qu'un « mot » par phrase : il se coupe à la longueur."""
    if len(word) <= LONGEST_WORD:
        return [word]
    return [word[i:i + UNSPACED_PASSAGE] for i in range(0, len(word), UNSPACED_PASSAGE)]


def _passages(text: str) -> List[str]:
    passages = []
    for sentence in _SENTENCE.findall(text.strip()):
        words = sentence.split()
        if any(len(word) > LONGEST_WORD for word in words):
            passages.extend(piece for word in words for piece in _pieces(word))
        else:
            passages.extend(" ".join(words[i:i + MAX_WORDS]) for i in range(0, len(words), MAX_WORDS))
    return passages


def _weight(passage: str) -> int:
    return len(passage) + sum(PAUSE_WEIGHT.get(character, 0) for character in passage)


def spoken_segments(
    text: str,
    duration_ms: int,
    speaker_id: str,
    language: str,
    start_ms: int = 0,
    voice_similarity: Optional[float] = None,
) -> List[Dict[str, Any]]:
    passages = _passages(text)
    if not passages or duration_ms <= 0:
        return []

    reached = list(accumulate(_weight(passage) for passage in passages))
    bounds = [start_ms] + [start_ms + round(duration_ms * weight / reached[-1]) for weight in reached]
    return [
        {
            "text": passage,
            "startMs": begins,
            "endMs": ends,
            "speakerId": speaker_id,
            "voiceSimilarityScore": voice_similarity,
            "confidence": 0.9,
            "language": language,
        }
        for passage, begins, ends in zip(passages, bounds, bounds[1:])
    ]
