"""Analyse des recettes caméra et appel sur iPhone réel (#21767).

Python pur, sans dépendance : il lit des journaux et des exports déjà écrits
par `recette.sh`, calcule et rend un rapport Markdown prêt à coller en
commentaire d'issue. Il ne parle jamais à l'iPhone, ce qui le rend testable
sur des extraits fictifs (`test_analyse.py`).

    python3 analyse.py bascule JOURNAL [--attendu 20] [--seuil 400] [--fiche JSON] [--commit SHA]
    python3 analyse.py attributegraph DOSSIER_PASSE... [--fiche JSON] [--commit SHA]
    python3 analyse.py liste REPONSES.tsv --titre T --issue N [--journal J] [--fiche JSON] [--commit SHA]
    python3 analyse.py energie TOC.xml [TABLE.xml...] [--gabarit G] [--scenario TSV] [--fiche JSON] [--commit SHA]
    python3 analyse.py appareils DEVICECTL.json      une ligne « udid<TAB>nom<TAB>transport<TAB>tunnel » par iPhone
    python3 analyse.py fiche DEVICECTL_DETAILS.json  « modèle · iOS » de l'appareil
    python3 analyse.py gabarit LISTE_TEMPLATES.txt   le gabarit d'énergie à enregistrer
    python3 analyse.py tables TOC.xml                les tables d'énergie à exporter d'une trace
    python3 analyse.py etapes LISTE.md               « section<TAB>étape » par étape d'une liste
    python3 analyse.py exemple-bascule [--attendu 20] journal fictif, pour `--simuler`
    python3 analyse.py exemple-energie DOSSIER       toc.xml et table fictifs, pour `--simuler`
"""
from __future__ import annotations

import argparse
import datetime as _dt
import json
import math
import re
import sys
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

PHASES = ("queue", "frame", "commit", "settle", "main")

# Tolérant au séparateur : idevicesyslog échappe « · » en « \M-B\M-7 ».
_BASCULE = re.compile(
    r"camera switch to (?P<direction>back|front): (?P<total>\d+) ms \(queue (?P<queue>\d+).*?"
    r"frame (?P<frame>\d+).*?commit (?P<commit>\d+).*?settle (?P<settle>\d+).*?main (?P<main>\d+)\)"
)
_OBTURATEUR = re.compile(r"camera shutter: (?P<ms>\d+) ms after the touch")
_HDR = re.compile(r"HDR photo painted in (?P<ms>\d+) ms")

# Ce que #9174 cherche : le cycle d'AttributeGraph annoncé avant l'arrêt, et l'arrêt lui-même.
SIGNATURES_ATTRIBUTEGRAPH = (
    ("cycle", re.compile(r"cycle detected", re.IGNORECASE)),
    ("attributegraph", re.compile(r"AttributeGraph")),
    ("sigabrt", re.compile(r"SIGABRT|signal 6\b|Abort trap|EXC_CRASH")),
    ("arret", re.compile(r"terminated due to signal|exited with status|Process .*Meeshy.* crashed", re.IGNORECASE)),
)

# Ordre de préférence : Power Profiler (Xcode récents), puis Energy Log (anciens), puis Activity Monitor.
GABARITS_ENERGIE = ("Power Profiler", "Energy Log", "Activity Monitor")


# ─── Bascule d'objectif (#9778) ───────────────────────────────────────────────

@dataclass(frozen=True)
class Bascule:
    direction: str
    total: int
    phases: Dict[str, int]


def bascules(texte: str) -> List[Bascule]:
    """Les bascules relevées dans un journal, dans l'ordre."""
    trouvees = []
    for m in _BASCULE.finditer(texte):
        trouvees.append(Bascule(m["direction"], int(m["total"]), {p: int(m[p]) for p in PHASES}))
    return trouvees


def centile(valeurs: Sequence[float], p: float) -> Optional[float]:
    """Centile au rang le plus proche : le p95 de 20 mesures est la 19e plus petite."""
    if not valeurs:
        return None
    rangees = sorted(valeurs)
    rang = max(1, math.ceil(p / 100 * len(rangees)))
    return rangees[rang - 1]


@dataclass
class Stat:
    n: int
    p50: Optional[float]
    p95: Optional[float]
    maximum: Optional[float]


def stat(valeurs: Sequence[float]) -> Stat:
    return Stat(len(valeurs), centile(valeurs, 50), centile(valeurs, 95), max(valeurs) if valeurs else None)


@dataclass
class ResumeBascule:
    direction: str
    attendu: int
    seuil: int
    total: Stat
    phases: Dict[str, Stat]
    autres: int
    verdict: str
    phase_dominante: Optional[str]


def resume_bascule(liste: Sequence[Bascule], direction: str = "back", attendu: int = 20,
                   seuil: int = 400) -> ResumeBascule:
    """Verdict de #9778 : `attendu` bascules vers `direction`, p95 du total ≤ `seuil`.

    Moins de mesures qu'attendu rend « incomplet », jamais « passe » : un
    toucher perdu ne doit pas améliorer le chiffre.
    """
    visees = [b for b in liste if b.direction == direction]
    totaux = stat([b.total for b in visees])
    phases = {p: stat([b.phases[p] for b in visees]) for p in PHASES}
    if not visees:
        verdict = "aucune mesure"
    elif totaux.p95 is not None and totaux.p95 > seuil:
        verdict = "échoue"
    elif len(visees) < attendu:
        verdict = "incomplet"
    else:
        verdict = "passe"
    dominante = None
    if visees:
        dominante = max(PHASES, key=lambda p: (phases[p].p95 or 0, phases[p].maximum or 0))
    return ResumeBascule(direction, attendu, seuil, totaux, phases, len(liste) - len(visees), verdict, dominante)


def _ms(v: Optional[float]) -> str:
    return "—" if v is None else f"{int(v)}"


def rendu_bascule(resume: ResumeBascule, liste: Sequence[Bascule]) -> str:
    lignes = [
        f"**Verdict : {resume.verdict}** — {resume.total.n} bascules vers l'{'arrière' if resume.direction == 'back' else 'avant'}"
        f" sur {resume.attendu} attendues, p95 {_ms(resume.total.p95)} ms (seuil {resume.seuil} ms).",
        "",
        "| phase | p50 (ms) | p95 (ms) | max (ms) |",
        "|---|---:|---:|---:|",
    ]
    for p in PHASES:
        s = resume.phases[p]
        lignes.append(f"| {p} | {_ms(s.p50)} | {_ms(s.p95)} | {_ms(s.maximum)} |")
    lignes.append(f"| **total** | {_ms(resume.total.p50)} | {_ms(resume.total.p95)} | {_ms(resume.total.maximum)} |")
    lignes.append("")
    if resume.phase_dominante:
        lignes.append(f"Phase au p95 le plus haut : `{resume.phase_dominante}`.")
    if resume.autres:
        lignes.append(f"{resume.autres} bascules dans l'autre sens relevées et écartées du verdict.")
    visees = [b for b in liste if b.direction == resume.direction]
    if visees:
        lignes += ["", "<details><summary>Mesures brutes</summary>", "", "```"]
        lignes += [f"{i + 1:>2}. {b.total} ms (" + " · ".join(f"{p} {b.phases[p]}" for p in PHASES) + ")"
                   for i, b in enumerate(visees)]
        lignes += ["```", "", "</details>"]
    return "\n".join(lignes)


def exemple_bascule(attendu: int = 20) -> str:
    """Un journal fictif mais plausible, pour rejouer la chaîne sans iPhone."""
    lignes = []
    for i in range(attendu):
        commit = 240 + (i * 37) % 100
        avant = (f"Meeshy(Meeshy)[812] <Notice>: camera switch to front: {commit + 30} ms "
                 f"(queue 0 · frame 4 · commit {commit} · settle 1 · main 12)")
        arriere = (f"Meeshy(Meeshy)[812] <Notice>: camera switch to back: {commit + 40} ms "
                   f"(queue 1 · frame 5 · commit {commit + 20} · settle 2 · main 12)")
        lignes += [avant, arriere]
    return "\n".join(lignes) + "\n"


# ─── Obturateur (#16505) ──────────────────────────────────────────────────────

def obturateurs(texte: str) -> List[int]:
    return [int(m["ms"]) for m in _OBTURATEUR.finditer(texte)]


def rendu_mesures_journal(texte: str) -> str:
    """Les mesures que l'app écrit d'elle-même pendant une recette guidée."""
    lignes = []
    for nom, valeurs in (("Toucher → obturateur (`camera shutter`)", obturateurs(texte)),
                         ("Photo HDR peinte (`HDR photo painted`)", [int(m["ms"]) for m in _HDR.finditer(texte)])):
        if valeurs:
            s = stat(valeurs)
            lignes.append(f"- {nom} : {s.n} mesures, p50 {_ms(s.p50)} ms, p95 {_ms(s.p95)} ms, max {_ms(s.maximum)} ms.")
    liste = bascules(texte)
    if liste:
        s = stat([b.total for b in liste])
        lignes.append(f"- Bascules d'objectif : {s.n}, p50 {_ms(s.p50)} ms, p95 {_ms(s.p95)} ms, max {_ms(s.maximum)} ms.")
    return "\n".join(lignes) if lignes else "- Aucune mesure de l'app relevée dans le journal."


# ─── Cycle AttributeGraph (#9174) ─────────────────────────────────────────────

@dataclass
class Trouvaille:
    signature: str
    source: str
    extrait: List[str]


def signatures(texte: str, source: str, contexte: int = 2) -> List[Trouvaille]:
    """Chaque ligne qui porte une signature de #9174, avec `contexte` lignes autour."""
    lignes = texte.splitlines()
    trouvees = []
    for i, ligne in enumerate(lignes):
        for nom, motif in SIGNATURES_ATTRIBUTEGRAPH:
            if motif.search(ligne):
                debut, fin = max(0, i - contexte), min(len(lignes), i + contexte + 1)
                trouvees.append(Trouvaille(nom, source, lignes[debut:fin]))
                break
    return trouvees


@dataclass
class Passe:
    nom: str
    journaux: Dict[str, str]
    plantages: List[str] = field(default_factory=list)
    etapes: List[Tuple[str, str]] = field(default_factory=list)


def verdict_passe(passe: Passe) -> Tuple[str, List[Trouvaille]]:
    """« reproduit » au premier signe, « invalide » si aucun journal n'a rien capté."""
    trouvees: List[Trouvaille] = []
    for source, texte in passe.journaux.items():
        trouvees += signatures(texte, source)
    for nom in passe.plantages:
        trouvees.append(Trouvaille("rapport de plantage", nom, [nom]))
    if trouvees:
        return "reproduit", trouvees
    if not any(t.strip() for t in passe.journaux.values()):
        return "invalide (journal vide)", []
    return "non reproduit", []


def rendu_attributegraph(passes: Sequence[Passe]) -> str:
    verdicts = [(p, *verdict_passe(p)) for p in passes]
    if any(v == "reproduit" for _, v, _ in verdicts):
        general = "reproduit"
    elif verdicts and all(v == "non reproduit" for _, v, _ in verdicts):
        general = f"non reproduit ({len(verdicts)} passes)"
    else:
        general = "incomplet"
    lignes = [f"**Verdict : {general}**", ""]
    for passe, verdict, trouvees in verdicts:
        tailles = ", ".join(f"{src} {len(t.splitlines())} lignes" for src, t in passe.journaux.items())
        lignes.append(f"### {passe.nom} — {verdict}")
        lignes.append(f"Journaux : {tailles or 'aucun'}.")
        for etape, reponse in passe.etapes:
            lignes.append(f"- {etape} : {reponse}")
        for t in trouvees[:6]:
            lignes += ["", f"`{t.signature}` dans `{t.source}` :", "```", *t.extrait, "```"]
        if len(trouvees) > 6:
            lignes.append(f"… et {len(trouvees) - 6} autres lignes.")
        lignes.append("")
    return "\n".join(lignes)


def lire_passe(dossier: Path) -> Passe:
    journaux = {f.name: f.read_text(errors="replace") for f in sorted(dossier.glob("*.log"))}
    plantages = [f.name for f in sorted((dossier / "plantages").glob("*"))] if (dossier / "plantages").is_dir() else []
    etapes = lire_tsv(dossier / "etapes.tsv")
    return Passe(dossier.name, journaux, plantages, [(e[0], e[1]) for e in etapes if len(e) >= 2])


# ─── Listes pas à pas (#16505, #9777) ─────────────────────────────────────────

@dataclass(frozen=True)
class Etape:
    section: str
    texte: str


def lire_liste(texte: str) -> List[Etape]:
    """Une étape par ligne « - [ ] … », rangée sous le dernier titre « ## … »."""
    section, etapes = "", []
    for ligne in texte.splitlines():
        if ligne.startswith("## "):
            section = ligne[3:].strip()
        elif ligne.lstrip().startswith("- [ ] "):
            etapes.append(Etape(section, ligne.lstrip()[6:].strip()))
    return etapes


RESULTATS = {"o": "oui", "n": "NON", "s": "sauté"}


def lire_tsv(chemin: Path) -> List[List[str]]:
    if not chemin.is_file():
        return []
    return [ligne.split("\t") for ligne in chemin.read_text().splitlines() if ligne.strip()]


def rendu_liste(reponses: Sequence[Sequence[str]]) -> str:
    """Réponses « section, étape, o|n|s, commentaire, capture » rendues en tableau."""
    comptes = {"o": 0, "n": 0, "s": 0}
    lignes = ["| # | étape | résultat | commentaire | capture |", "|---:|---|---|---|---|"]
    section = None
    for i, r in enumerate(reponses, 1):
        sec, etape, res = r[0], r[1], (r[2] if len(r) > 2 else "s")
        commentaire = r[3] if len(r) > 3 else ""
        capture = f"`{r[4]}`" if len(r) > 4 and r[4] else ""
        comptes[res if res in comptes else "s"] += 1
        if sec != section:
            lignes.append(f"| | **{sec or 'Recette'}** | | | |")
            section = sec
        lignes.append(f"| {i} | {etape.replace('|', '/')} | {RESULTATS.get(res, 'sauté')} | {commentaire.replace('|', '/')} | {capture} |")
    total = sum(comptes.values())
    if comptes["n"]:
        verdict = f"{comptes['n']} étape(s) en échec"
    elif comptes["s"]:
        verdict = f"{comptes['s']} étape(s) non jouée(s)"
    else:
        verdict = "toutes les étapes passent"
    tete = [f"**Verdict : {verdict}** — {comptes['o']} oui, {comptes['n']} non, {comptes['s']} sautées sur {total}.", ""]
    echecs = [r for r in reponses if len(r) > 2 and r[2] == "n"]
    if echecs:
        tete += ["Échecs :"] + [f"- {r[1]}" + (f" — {r[3]}" if len(r) > 3 and r[3] else "") for r in echecs] + [""]
    return "\n".join(tete + lignes)


# ─── Énergie (#11305) ─────────────────────────────────────────────────────────

def choisir_gabarit(liste: str) -> Optional[str]:
    """Le gabarit d'énergie que cette version d'Xcode propose, par ordre de préférence."""
    noms = {ligne.strip() for ligne in liste.splitlines()}
    for voulu in GABARITS_ENERGIE:
        for nom in noms:
            if nom == voulu or nom.startswith(voulu + " "):
                return voulu
    return None


def resume_toc(xml: str) -> Dict[str, object]:
    """Durée, appareil et tables d'une trace (`xctrace export --toc`)."""
    racine = ET.fromstring(xml)
    run = racine.find("run")
    if run is None:
        return {"duree": None, "appareil": None, "tables": []}
    duree = run.findtext("info/summary/duration")
    appareil = run.find("info/target/device")
    tables = sorted({t.get("schema", "") for t in run.iter("table") if t.get("schema")})
    return {
        "duree": float(duree) if duree else None,
        "appareil": (appareil.get("model") or appareil.get("name")) if appareil is not None else None,
        "os": appareil.get("os-version") if appareil is not None else None,
        "tables": tables,
    }


_TABLES_ENERGIE = re.compile(r"power|energy|cpu|gpu|display|network|thermal|battery", re.IGNORECASE)


def tables_energie(toc: Dict[str, object], limite: int = 8) -> List[str]:
    """Les tables d'une trace qui disent ce que l'appel coûte ; les autres restent dans le .trace."""
    return [t for t in toc.get("tables", []) if _TABLES_ENERGIE.search(t)][:limite]


EXEMPLE_TOC = """<?xml version="1.0"?>
<trace-toc><run number="1"><info>
<target><device platform="iOS" model="iPhone simulé" name="iPhone" os-version="26.1"/></target>
<summary><duration>600.0</duration></summary></info>
<data><table schema="power-profiler-cpu"/><table schema="time-sample"/></data></run></trace-toc>
"""

EXEMPLE_TABLE = """<?xml version="1.0"?>
<trace-query-result><node><schema name="power-profiler-cpu"><col><mnemonic>impact</mnemonic></col></schema>
<row><fixed-decimal id="1">3.5</fixed-decimal></row><row><fixed-decimal ref="1"/></row>
<row><fixed-decimal id="2">7.25</fixed-decimal></row></node></trace-query-result>
"""


def _nombre(texte: Optional[str]) -> Optional[float]:
    if texte is None:
        return None
    try:
        return float(texte)
    except ValueError:
        return None


def resume_table(xml: str) -> Tuple[str, Dict[str, Stat]]:
    """Moyenne et maximum de chaque colonne numérique d'une table exportée (`--xpath …table[@schema=…]`).

    `xctrace` n'écrit une valeur qu'une fois (`id`) et la cite ensuite (`ref`) :
    on résout les citations avant de compter.
    """
    racine = ET.fromstring(xml)
    schema = racine.find(".//schema")
    nom = schema.get("name", "?") if schema is not None else "?"
    colonnes = [c.findtext("mnemonic") or c.findtext("name") or "?" for c in schema.findall("col")] if schema is not None else []
    connus: Dict[str, Optional[str]] = {}
    for el in racine.iter():
        if el.get("id") is not None:
            connus[el.get("id")] = el.text
    valeurs: Dict[str, List[float]] = {c: [] for c in colonnes}
    for row in racine.iter("row"):
        for col, cell in zip(colonnes, list(row)):
            texte = connus.get(cell.get("ref")) if cell.get("ref") is not None else cell.text
            n = _nombre(texte)
            if n is not None:
                valeurs[col].append(n)
    return nom, {c: stat(v) for c, v in valeurs.items() if v}


def rendu_energie(toc: Dict[str, object], tables: Sequence[Tuple[str, Dict[str, Stat]]], gabarit: str,
                  scenario: Sequence[Sequence[str]], trace: str) -> str:
    duree = toc.get("duree")
    lignes = [
        f"Gabarit `{gabarit}`, durée enregistrée {int(duree) if duree else '—'} s"
        + (" (10 min attendues)." if not duree or duree < 590 else "."),
        "",
    ]
    if scenario:
        lignes.append("Scénario confirmé par la personne :")
        lignes += [f"- {r[1]} : {RESULTATS.get(r[2] if len(r) > 2 else 's', 'sauté')}"
                   + (f" — {r[3]}" if len(r) > 3 and r[3] else "") for r in scenario]
        lignes.append("")
    lignes.append("Tables de la trace : " + (", ".join(f"`{t}`" for t in toc.get("tables", [])) or "aucune") + ".")
    for nom, stats in tables:
        if not stats:
            continue
        lignes += ["", f"**{nom}**", "", "| colonne | n | p50 | p95 | max |", "|---|---:|---:|---:|---:|"]
        for col, s in stats.items():
            lignes.append(f"| {col} | {s.n} | {s.p50:g} | {s.p95:g} | {s.maximum:g} |")
    lignes += ["", f"La trace complète s'ouvre dans Instruments : `{trace}`. Le jugement (ce qui coûte : "
               "segmentation, LUT, visage, encodeur) se lit sur ses pistes, ce résumé ne fait que le chiffrer."]
    return "\n".join(lignes)


# ─── Appareil ─────────────────────────────────────────────────────────────────

def appareils(json_texte: str) -> List[Dict[str, str]]:
    """Les iPhone appairés et joignables d'un `devicectl list devices --json-output`."""
    try:
        donnees = json.loads(json_texte)
    except ValueError:
        return []
    trouves = []
    for x in donnees.get("result", {}).get("devices", []):
        hw, conn = x.get("hardwareProperties", {}), x.get("connectionProperties", {})
        if hw.get("deviceType") != "iPhone" or conn.get("pairingState") != "paired":
            continue
        if conn.get("tunnelState") == "unavailable":
            continue
        trouves.append({
            "udid": hw.get("udid", ""),
            "identifiant": x.get("identifier", ""),
            "nom": x.get("deviceProperties", {}).get("name", ""),
            "transport": conn.get("transportType", ""),
            "tunnel": conn.get("tunnelIPAddress", ""),
        })
    return trouves


def fiche(json_texte: str) -> Dict[str, str]:
    """Modèle et iOS d'un `devicectl device info details --json-output`."""
    try:
        donnees = json.loads(json_texte).get("result", {})
    except (ValueError, AttributeError):
        return {}
    hw, dev = donnees.get("hardwareProperties", {}), donnees.get("deviceProperties", {})
    return {
        "modele": hw.get("marketingName") or hw.get("productType") or "",
        "type": hw.get("productType", ""),
        "ios": dev.get("osVersionNumber", ""),
        "build_ios": dev.get("osBuildUpdate", ""),
        "nom": dev.get("name", ""),
        "mode_developpeur": str(dev.get("developerModeStatus", "")),
    }


def en_tete(titre: str, issue: str, fiche_appareil: Dict[str, str], commit: str, quand: Optional[str] = None,
            note: str = "") -> str:
    quand = quand or _dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    modele = fiche_appareil.get("modele") or "appareil inconnu"
    if fiche_appareil.get("type") and fiche_appareil.get("type") != modele:
        modele += f" ({fiche_appareil['type']})"
    ios = fiche_appareil.get("ios") or "?"
    if fiche_appareil.get("build_ios"):
        ios += f" ({fiche_appareil['build_ios']})"
    return "\n".join([
        f"## Recette sur iPhone réel — {titre} ({issue})",
        "",
        f"- Appareil : {modele}, iOS {ios}",
        f"- Commit testé : `{commit or '?'}` (build Debug du dépôt)",
        f"- Passe du {quand}, par `apps/ios/scripts/recette-iphone/recette.sh`",
        *([f"- **{note}**"] if note else []),
        "",
        "",
    ])


# ─── Ligne de commande ────────────────────────────────────────────────────────

def _fiche_depuis(chemin: Optional[str]) -> Dict[str, str]:
    if not chemin:
        return {}
    p = Path(chemin)
    return fiche(p.read_text()) if p.is_file() else {}


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sous = parser.add_subparsers(dest="commande", required=True)

    def commune(p: argparse.ArgumentParser) -> None:
        p.add_argument("--fiche")
        p.add_argument("--commit", default="")
        p.add_argument("--quand")
        p.add_argument("--note", default="")

    p = sous.add_parser("bascule")
    p.add_argument("journal")
    p.add_argument("--attendu", type=int, default=20)
    p.add_argument("--seuil", type=int, default=400)
    p.add_argument("--direction", default="back", choices=("back", "front"))
    commune(p)

    p = sous.add_parser("attributegraph")
    p.add_argument("passes", nargs="+")
    commune(p)

    p = sous.add_parser("liste")
    p.add_argument("reponses")
    p.add_argument("--titre", required=True)
    p.add_argument("--issue", required=True)
    p.add_argument("--journal")
    commune(p)

    p = sous.add_parser("energie")
    p.add_argument("toc")
    p.add_argument("tables", nargs="*")
    p.add_argument("--gabarit", default="?")
    p.add_argument("--scenario")
    p.add_argument("--trace", default="")
    commune(p)

    sous.add_parser("appareils").add_argument("json")
    sous.add_parser("fiche").add_argument("json")
    sous.add_parser("gabarit").add_argument("liste")
    sous.add_parser("tables").add_argument("toc")
    sous.add_parser("etapes").add_argument("liste")
    sous.add_parser("exemple-energie").add_argument("dossier")
    p = sous.add_parser("exemple-bascule")
    p.add_argument("--attendu", type=int, default=20)

    a = parser.parse_args(argv)
    sortie = sys.stdout

    if a.commande == "bascule":
        liste = bascules(Path(a.journal).read_text(errors="replace"))
        resume = resume_bascule(liste, a.direction, a.attendu, a.seuil)
        sortie.write(en_tete("bascule vers la caméra arrière", "#9778", _fiche_depuis(a.fiche), a.commit, a.quand, a.note))
        sortie.write(rendu_bascule(resume, liste) + "\n")
        return 0 if resume.verdict == "passe" else 1
    if a.commande == "attributegraph":
        passes = [lire_passe(Path(d)) for d in a.passes]
        sortie.write(en_tete("viseur en scène, second toucher, photo et vidéo", "#9174", _fiche_depuis(a.fiche),
                             a.commit, a.quand, a.note))
        sortie.write(rendu_attributegraph(passes) + "\n")
        return 0
    if a.commande == "liste":
        reponses = lire_tsv(Path(a.reponses))
        sortie.write(en_tete(a.titre, a.issue, _fiche_depuis(a.fiche), a.commit, a.quand, a.note))
        sortie.write(rendu_liste(reponses) + "\n")
        if a.journal and Path(a.journal).is_file():
            sortie.write("\nMesures écrites par l'app pendant la recette :\n\n")
            sortie.write(rendu_mesures_journal(Path(a.journal).read_text(errors="replace")) + "\n")
        return 0
    if a.commande == "energie":
        toc = resume_toc(Path(a.toc).read_text(errors="replace"))
        tables = []
        for t in a.tables:
            try:
                tables.append(resume_table(Path(t).read_text(errors="replace")))
            except ET.ParseError:
                continue
        scenario = lire_tsv(Path(a.scenario)) if a.scenario else []
        sortie.write(en_tete("énergie d'un appel vidéo de 10 min (flou, look, effet de visage)", "#11305",
                             _fiche_depuis(a.fiche), a.commit, a.quand, a.note))
        sortie.write(rendu_energie(toc, tables, a.gabarit, scenario, a.trace) + "\n")
        return 0
    if a.commande == "appareils":
        for x in appareils(Path(a.json).read_text(errors="replace")):
            print("\t".join((x["udid"] or x["identifiant"], x["nom"], x["transport"], x["tunnel"])))
        return 0
    if a.commande == "fiche":
        f = fiche(Path(a.json).read_text(errors="replace"))
        print(f"{f.get('modele', '?')} · iOS {f.get('ios', '?')} · mode développeur {f.get('mode_developpeur', '?')}")
        return 0
    if a.commande == "gabarit":
        g = choisir_gabarit(Path(a.liste).read_text(errors="replace"))
        if not g:
            return 1
        print(g)
        return 0
    if a.commande == "tables":
        for t in tables_energie(resume_toc(Path(a.toc).read_text(errors="replace"))):
            print(t)
        return 0
    if a.commande == "etapes":
        for e in lire_liste(Path(a.liste).read_text()):
            print(f"{e.section}\t{e.texte}")
        return 0
    if a.commande == "exemple-energie":
        dossier = Path(a.dossier)
        (dossier / "toc.xml").write_text(EXEMPLE_TOC)
        (dossier / "table-power-profiler-cpu.xml").write_text(EXEMPLE_TABLE)
        return 0
    if a.commande == "exemple-bascule":
        sortie.write(exemple_bascule(a.attendu))
        return 0
    return 2


if __name__ == "__main__":
    sys.exit(main())
