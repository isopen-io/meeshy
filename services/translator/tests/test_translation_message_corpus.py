"""Le jeu d'essai de la traduction des messages (#26319)."""

import json

import pytest

from src.benchmark.__main__ import SHIPPED_CORPUS, main
from src.benchmark.corpus import (
    Phrase,
    Produced,
    Reading,
    directions_of,
    faults_of,
    load_corpus,
    measure,
    produce,
)
from src.benchmark.engines import MeeshyTranslator
from src.benchmark.golden import GoldenSetError


PHRASE = Phrase(
    "numbers-99",
    "numbers",
    {
        "fr": "Rendez-vous à 18 h 30 avec Karim.",
        "en": "Meet at 18:30 with Karim.",
        "es": "Cita a las 18:30 con Karim.",
    },
    (("18 h 30", "18:30"), ("Karim",)),
)


def test_le_jeu_livre_couvre_les_contenus_demandes_dans_les_sept_langues():
    phrases = load_corpus(SHIPPED_CORPUS)
    kinds = {phrase.kind for phrase in phrases}
    assert kinds == {
        "short",
        "familiar",
        "names",
        "numbers",
        "mentions",
        "links",
        "emoji",
        "long",
        "transcript",
    }
    assert len(phrases) >= 72
    assert set(phrases[0].text) == {"fr", "en", "es", "pt", "de", "it", "ar"}


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Meet at 18:30 with Karim.", ()),
        ("Let's meet at 18:30, Karim will be there.", ()),
        ("Meet at 18:00 with Karim.", ("lost",)),
        ("Rendez-vous à 18 h 30 avec Karim.", ("wrong_language",)),
        ("", ("failed",)),
        (None, ("failed",)),
    ],
)
def test_ce_qui_manque_a_une_traduction_se_dit(text, expected):
    assert faults_of(PHRASE, "en", text) == expected


def test_un_nombre_ne_se_retrouve_pas_dans_un_autre():
    phrase = Phrase("n", "numbers", {"fr": "Porte 4", "en": "Gate 4"}, (("4",),))
    assert faults_of(phrase, "en", "Gate 47") == ("lost",)


def test_un_texte_long_ampute_ou_allonge_se_voit():
    long = "The doctor said it was not serious. She needs to rest and drink plenty of water."
    phrase = Phrase("l", "long", {"fr": "x" * 80, "en": long}, ())
    assert "cut" in faults_of(phrase, "en", "The doctor said it was not serious.")
    assert "padded" in faults_of(phrase, "en", long + " " + long)


def test_un_jeu_dont_une_version_perd_ce_qu_elle_doit_garder_est_refuse(tmp_path):
    path = tmp_path / "corpus.json"
    row = {
        "id": "a",
        "kind": "names",
        "text": {"fr": "Karim vient", "en": "He is coming"},
        "keep": [["Karim"]],
    }
    path.write_text(json.dumps({"languages": ["fr", "en"], "items": [row]}))
    with pytest.raises(GoldenSetError, match="version en"):
        load_corpus(path)


class Echo:
    name = "echo"

    def translate(self, text, source_lang, target_lang):
        if source_lang == "es":
            raise RuntimeError("refus")
        return PHRASE.text[target_lang]


def test_une_reprise_ne_refait_que_ce_qui_manque_et_un_refus_se_compte():
    done = frozenset({("fr", "en", PHRASE.id)})
    rows = list(
        produce(Echo(), [PHRASE], directions_of(("fr", "en", "es")), done=done, clock=lambda: 0.0)
    )
    assert ("fr", "en") not in {(row.source, row.target) for row in rows}
    assert [row.text for row in rows if row.source == "es"] == [None, None]


def test_le_sens_ne_se_juge_que_la_ou_quelqu_un_a_lu():
    rows = [
        Produced("m", "fr", target, PHRASE.id, PHRASE.text[target], 12) for target in ("en", "es")
    ]
    english, spanish = measure(
        rows, [PHRASE], [Reading("m", "fr", "en", PHRASE.id, "wrong_sense")]
    )["m"]
    assert (english.wrong_sense, english.awkward) == (1, 0)
    assert spanish.wrong_sense is None


def test_le_moteur_de_meeshy_prend_le_grand_modele_des_80_caracteres_et_un_refus_n_est_pas_une_traduction():
    models = []

    def service(text, source, target, model):
        models.append(model)
        return {
            "translated_text": "ok",
            "model_used": "medium_fallback" if text == "refus" else f"{model}_ml_structured",
        }

    translator = MeeshyTranslator(load=lambda: service)
    translator.translate("a" * 79, "fr", "en")
    translator.translate("a" * 80, "fr", "en")
    assert models == ["medium", "premium"]
    with pytest.raises(RuntimeError):
        translator.translate("refus", "fr", "en")


def test_la_ligne_de_commande_ecrit_ce_que_rend_le_moteur_puis_le_rapport(tmp_path, capsys):
    phrases = {phrase.text["fr"]: phrase for phrase in load_corpus(SHIPPED_CORPUS)}

    class Perfect:
        name = "parfait"

        def translate(self, text, source_lang, target_lang):
            return phrases[text].text[target_lang]

    out = tmp_path / "out.jsonl"
    assert (
        main(
            ["corpus", "--engine", "meeshy", "--directions", "fr-en", "--out", str(out)],
            {"meeshy": lambda _: Perfect()},
        )
        == 0
    )
    assert main(["quality", "--outputs", str(out)]) == 0
    assert "| fr→en | 72 | 100.0 | — | — | 0 | 0 | 0 | 0 | 0 |" in capsys.readouterr().out
