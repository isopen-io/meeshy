"""Le jeu d'essai de la traduction des messages (#26319) : les mêmes phrases dans les sept langues.

Il répond à une question que chrF et COMET laissent ouverte : *que manque-t-il ?* Chaque phrase dit ce qui doit survivre
(noms, chiffres, mentions, liens, emojis), et sa version dans les autres langues dit si le moteur a répondu dans la bonne.
Un moteur se mesure ici ou sur un téléphone : les deux écrivent les mêmes lignes (`Produced`), et `render_quality` les
compare. Ces phrases ont été écrites pour l'essai ; aucun message d'utilisateur n'y entre.
"""

import json
import re
import time
from collections.abc import Callable, Iterable, Iterator, Sequence
from dataclasses import asdict, dataclass
from pathlib import Path

from .engines import Translator
from .golden import GoldenSetError
from .latency import summarize_latencies
from .scoring import chrf


FAULTS = ("failed", "lost", "wrong_language", "cut", "padded")
VERDICTS = ("wrong_sense", "awkward")

# En dessous, une phrase courte se dit légitimement en deux fois moins de signes d'une langue à l'autre.
LENGTH_MIN_CHARS = 60
CUT_RATIO = 0.5
PADDED_RATIO = 1.8
# L'écart de chrF au-delà duquel la sortie est plus proche d'une AUTRE langue que de la sienne.
OTHER_LANGUAGE_MARGIN = 15.0


@dataclass(frozen=True)
class Phrase:
    id: str
    kind: str
    text: dict[str, str]
    keep: tuple[tuple[str, ...], ...]


@dataclass(frozen=True)
class Produced:
    """Ce qu'un moteur a rendu pour une phrase ; `text` à `None` : il n'a rien rendu."""

    engine: str
    source: str
    target: str
    id: str
    text: str | None
    ms: int


@dataclass(frozen=True)
class Reading:
    """L'avis d'une personne qui a lu la sortie. Une direction lue sans avis sur une phrase la tient pour juste."""

    engine: str
    source: str
    target: str
    id: str
    verdict: str


@dataclass(frozen=True)
class DirectionQuality:
    source: str
    target: str
    phrases: int
    chrf: float
    faults: dict[str, int]
    p50_ms: float | None
    p95_ms: float | None
    wrong_sense: int | None
    awkward: int | None


def load_corpus(path: Path) -> tuple[Phrase, ...]:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    languages = set(data["languages"])
    phrases = tuple(
        Phrase(row["id"], row["kind"], row["text"], tuple(tuple(group) for group in row["keep"]))
        for row in data["items"]
    )
    ids = [phrase.id for phrase in phrases]
    if len(set(ids)) != len(ids):
        raise GoldenSetError("identifiants en double")
    for phrase in phrases:
        if set(phrase.text) != languages:
            raise GoldenSetError(f"{phrase.id} : une langue manque")
        for language, text in phrase.text.items():
            if _lost(phrase, text):
                raise GoldenSetError(
                    f"{phrase.id} : la version {language} perd ce qu'elle doit garder"
                )
    return phrases


def directions_of(languages: Sequence[str]) -> tuple[tuple[str, str], ...]:
    return tuple(
        (source, target) for source in languages for target in languages if source != target
    )


def _keeps(text: str, form: str) -> bool:
    if form.isdigit():
        return re.search(rf"(?<!\d){form}(?!\d)", text) is not None
    return form.casefold() in text.casefold()


def _lost(phrase: Phrase, text: str) -> bool:
    return any(not any(_keeps(text, form) for form in group) for group in phrase.keep)


def _in_another_language(phrase: Phrase, target: str, text: str) -> bool:
    own = chrf([text], [phrase.text[target]])
    others = max(
        chrf([text], [other]) for language, other in phrase.text.items() if language != target
    )
    return others - own > OTHER_LANGUAGE_MARGIN


def faults_of(phrase: Phrase, target: str, text: str | None) -> tuple[str, ...]:
    if text is None or not text.strip():
        return ("failed",)
    expected = len(phrase.text[target])
    is_long = expected >= LENGTH_MIN_CHARS
    found = {
        "lost": _lost(phrase, text),
        "wrong_language": _in_another_language(phrase, target, text),
        "cut": is_long and len(text) < CUT_RATIO * expected,
        "padded": is_long and len(text) > PADDED_RATIO * expected,
    }
    return tuple(fault for fault, present in found.items() if present)


def produce(
    translator: Translator,
    phrases: Sequence[Phrase],
    directions: Iterable[tuple[str, str]],
    *,
    done: frozenset[tuple[str, str, str]] = frozenset(),
    clock: Callable[[], float] = time.perf_counter,
) -> Iterator[Produced]:
    for source, target in directions:
        for phrase in phrases:
            if (source, target, phrase.id) in done:
                continue
            started = clock()
            try:
                text = translator.translate(phrase.text[source], source, target)
            except Exception:
                text = None
            yield Produced(
                translator.name, source, target, phrase.id, text, round((clock() - started) * 1000)
            )


def read_produced(path: Path) -> tuple[Produced, ...]:
    return tuple(Produced(**json.loads(line)) for line in _lines(path))


def read_readings(path: Path) -> tuple[Reading, ...]:
    readings = tuple(Reading(**json.loads(line)) for line in _lines(path))
    unknown = sorted({reading.verdict for reading in readings} - {*VERDICTS, "read"})
    if unknown:
        raise GoldenSetError(f"avis inconnus : {', '.join(unknown)}")
    return readings


def _lines(path: Path) -> Iterator[str]:
    return (line for line in Path(path).read_text(encoding="utf-8").splitlines() if line.strip())


def as_line(row: Produced | Reading) -> str:
    return json.dumps(asdict(row), ensure_ascii=False)


def measure(
    produced: Sequence[Produced], phrases: Sequence[Phrase], readings: Sequence[Reading] = ()
) -> dict[str, tuple[DirectionQuality, ...]]:
    by_id = {phrase.id: phrase for phrase in phrases}
    groups: dict[tuple[str, str, str], list[Produced]] = {}
    for row in produced:
        groups.setdefault((row.engine, row.source, row.target), []).append(row)
    report: dict[str, tuple[DirectionQuality, ...]] = {}
    for (engine, source, target), rows in groups.items():
        found = [fault for row in rows for fault in faults_of(by_id[row.id], target, row.text)]
        said = [r for r in readings if (r.engine, r.source, r.target) == (engine, source, target)]
        latency = summarize_latencies([row.ms for row in rows if row.text is not None])
        quality = DirectionQuality(
            source=source,
            target=target,
            phrases=len(rows),
            chrf=chrf(
                [row.text or "" for row in rows], [by_id[row.id].text[target] for row in rows]
            ),
            faults={fault: found.count(fault) for fault in FAULTS},
            p50_ms=latency.p50_ms,
            p95_ms=latency.p95_ms,
            wrong_sense=sum(r.verdict == "wrong_sense" for r in said) if said else None,
            awkward=sum(r.verdict == "awkward" for r in said) if said else None,
        )
        report[engine] = (*report.get(engine, ()), quality)
    return report


def _cell(value: float | None) -> str:
    return "—" if value is None else f"{value:.0f}"


def render_quality(report: dict[str, tuple[DirectionQuality, ...]]) -> str:
    header = (
        "| direction | phrases | chrF | sens faux (lu) | maladroit (lu) | élément perdu | mauvaise langue "
        "| coupé | allongé | sans réponse | p50 (ms) | p95 (ms) |\n|" + "---|" * 12
    )
    sections = []
    for engine, directions in report.items():
        rows = [
            f"| {d.source}→{d.target} | {d.phrases} | {d.chrf:.1f} | {_cell(d.wrong_sense)} | {_cell(d.awkward)} "
            f"| {d.faults['lost']} | {d.faults['wrong_language']} | {d.faults['cut']} | {d.faults['padded']} "
            f"| {d.faults['failed']} | {_cell(d.p50_ms)} | {_cell(d.p95_ms)} |"
            for d in directions
        ]
        sections.append(f"### `{engine}`\n\n{header}\n" + "\n".join(rows) + "\n")
    return "\n".join(sections)
