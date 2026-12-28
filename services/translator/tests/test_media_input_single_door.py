"""
Une seule porte écrit et ouvre un son reçu : `utils/media_input.py` (#26415).

Un nouveau site qui écrit des octets ou lance ffmpeg fait rougir ce témoin : il passe par
la porte, ou il dit ici pourquoi ses octets ne viennent pas d'une requête.
"""

import re
from pathlib import Path

SOURCES = Path(__file__).parent.parent / "src"
DOOR = "utils/media_input.py"

BINARY_WRITE = re.compile(r"""open\([^)\n]*['"]wb['"]|\.write_bytes\(""")
TOOL = re.compile(r"""['"]ff(?:mpeg|probe)['"]""")

WRITES_ITS_OWN_BYTES = {
    "services/audio_fetcher.py": "le téléchargement écrit par morceaux, puis admet le fichier entier",
    "services/voice_clone/voice_clone_init.py": "les modèles OpenVoice, extraits de leur archive",
    "services/voice_clone_service.py": "les modèles OpenVoice, extraits de leur archive",
}

OPENS_ITS_OWN_FILES = {
    ("services/audio_pipeline/multi_speaker_processor.py", "'-f', 'concat'"):
        "la liste nomme des segments que le service vient de synthétiser",
}


def _sources():
    held = {
        str(path.relative_to(SOURCES)): path.read_text(encoding="utf-8")
        for path in SOURCES.rglob("*.py")
        if "tests" not in path.relative_to(SOURCES).parts
    }
    assert len(held) > 100, "le balayage voit bien les sources du traducteur"
    return held


def test_no_other_module_writes_received_bytes():
    writers = {name for name, text in _sources().items() if BINARY_WRITE.search(text)}
    assert writers == {DOOR, *WRITES_ITS_OWN_BYTES}


def test_the_download_is_admitted_before_it_is_served():
    assert "admit_recording, output_path" in _sources()["services/audio_fetcher.py"]


def test_every_command_reads_through_the_door():
    unguarded = []
    for name, text in _sources().items():
        if name == DOOR:
            continue
        for found in TOOL.finditer(text):
            command = re.sub(r"\s+", " ", text[found.end():found.end() + 160])
            if command.startswith(", *media_input("):
                continue
            if any(name == owner and shape in command for owner, shape in OPENS_ITS_OWN_FILES):
                continue
            unguarded.append((name, command[:60]))
    assert unguarded == []


def test_the_containers_are_those_of_the_gateway():
    """Deux langages, une règle : la liste de la passerelle et celle-ci sont la même."""
    from utils.media_input import READABLE_CONTAINERS

    gateway = SOURCES.parents[1] / "gateway/src/services/attachments/media-input.ts"
    declared = gateway.read_text(encoding="utf-8").split("READABLE_CONTAINERS", 1)[1].split("];", 1)[0]
    assert re.findall(r"'([a-z0-9]+)'", declared) == list(READABLE_CONTAINERS)
