"""Témoins de l'analyseur des recettes iPhone (#21767), sur des journaux fictifs.

    python3 -m unittest discover -s apps/ios/scripts/recette-iphone -p 'test_*.py'
"""
import contextlib
import importlib.util
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent


def charger():
    spec = importlib.util.spec_from_file_location("analyse", HERE / "analyse.py")
    module = importlib.util.module_from_spec(spec)
    # Les dataclasses relisent leur module dans sys.modules pendant l'exécution.
    sys.modules["analyse"] = module
    spec.loader.exec_module(module)
    return module


A = charger()


def ligne(direction, total, commit, queue=0, frame=4, settle=1, main=12):
    return (f"Dec  5 10:12:01 iPhone Meeshy(Meeshy)[812] <Notice>: camera switch to {direction}: {total} ms "
            f"(queue {queue} · frame {frame} · commit {commit} · settle {settle} · main {main})")


def journal_bascules(totaux_arriere):
    lignes = ["Dec  5 10:12:00 iPhone Meeshy(Meeshy)[812] <Notice>: autre chose"]
    for t in totaux_arriere:
        lignes.append(ligne("front", 300, 280))
        lignes.append(ligne("back", t, t - 20))
    return "\n".join(lignes)


class BasculeTests(unittest.TestCase):

    def test_lit_la_ligne_ecrite_par_l_app(self):
        # La forme est celle de `ComposerCameraSwitchTiming.report`, gardée par ComposerCameraSwitchCoverTests.
        b = A.bascules("camera switch to back: 299 ms (queue 0 · frame 3 · commit 280 · settle 0 · main 16)")
        self.assertEqual(len(b), 1)
        self.assertEqual(b[0].direction, "back")
        self.assertEqual(b[0].total, 299)
        self.assertEqual(b[0].phases, {"queue": 0, "frame": 3, "commit": 280, "settle": 0, "main": 16})

    def test_tolere_le_point_median_echappe_par_idevicesyslog(self):
        texte = r"camera switch to back: 310 ms (queue 1 \M-B\M-7 frame 7 \M-B\M-7 commit 290 \M-B\M-7 settle 2 \M-B\M-7 main 10)"
        b = A.bascules(texte)
        self.assertEqual(len(b), 1)
        self.assertEqual(b[0].phases["frame"], 7)
        self.assertEqual(b[0].phases["main"], 10)

    def test_centile_au_rang_le_plus_proche(self):
        valeurs = list(range(1, 21))
        self.assertEqual(A.centile(valeurs, 95), 19)
        self.assertEqual(A.centile(valeurs, 50), 10)
        self.assertEqual(A.centile([7], 95), 7)
        self.assertIsNone(A.centile([], 95))

    def test_vingt_bascules_sous_le_seuil_passent(self):
        resume = A.resume_bascule(A.bascules(journal_bascules([300 + i for i in range(20)])))
        self.assertEqual(resume.verdict, "passe")
        self.assertEqual(resume.total.n, 20)
        self.assertEqual(resume.total.p95, 318)
        self.assertEqual(resume.autres, 20, "les bascules vers l'avant sont écartées du verdict")

    def test_un_p95_au_dessus_du_seuil_echoue_et_nomme_la_phase(self):
        totaux = [300] * 18 + [450, 470]
        resume = A.resume_bascule(A.bascules(journal_bascules(totaux)))
        self.assertEqual(resume.verdict, "échoue")
        self.assertEqual(resume.total.p95, 450)
        self.assertEqual(resume.phase_dominante, "commit")

    def test_un_toucher_perdu_rend_incomplet_jamais_passe(self):
        resume = A.resume_bascule(A.bascules(journal_bascules([300] * 19)))
        self.assertEqual(resume.verdict, "incomplet")

    def test_un_echec_reste_un_echec_meme_incomplet(self):
        resume = A.resume_bascule(A.bascules(journal_bascules([500] * 5)))
        self.assertEqual(resume.verdict, "échoue")

    def test_aucun_journal_aucune_mesure(self):
        self.assertEqual(A.resume_bascule([]).verdict, "aucune mesure")

    def test_le_journal_fictif_rejoue_la_chaine(self):
        resume = A.resume_bascule(A.bascules(A.exemple_bascule(20)))
        self.assertEqual(resume.total.n, 20)
        self.assertEqual(resume.verdict, "passe")

    def test_rendu_porte_le_tableau_des_phases(self):
        liste = A.bascules(journal_bascules([300 + i for i in range(20)]))
        texte = A.rendu_bascule(A.resume_bascule(liste), liste)
        self.assertIn("**Verdict : passe**", texte)
        for phase in A.PHASES:
            self.assertIn(f"| {phase} |", texte)
        self.assertIn("| **total** | 309 | 318 | 319 |", texte)


class AttributeGraphTests(unittest.TestCase):

    def test_le_cycle_est_trouve_avec_son_contexte(self):
        texte = "a\nb\n=== AttributeGraph: cycle detected through attribute 1234 ===\nc\nd\ne"
        trouvees = A.signatures(texte, "console.log")
        self.assertEqual(trouvees[0].signature, "cycle")
        self.assertEqual(trouvees[0].extrait, ["a", "b", "=== AttributeGraph: cycle detected through attribute 1234 ===", "c", "d"])

    def test_un_arret_par_signal_compte(self):
        passe = A.Passe("passe-1", {"console.log": "Launched\nApp terminated due to signal 6.\n"})
        verdict, trouvees = A.verdict_passe(passe)
        self.assertEqual(verdict, "reproduit")
        self.assertEqual(trouvees[0].signature, "sigabrt")

    def test_un_rapport_de_plantage_neuf_suffit(self):
        passe = A.Passe("passe-1", {"console.log": "rien\n"}, plantages=["Meeshy-2026-12-05-101500.ips"])
        self.assertEqual(A.verdict_passe(passe)[0], "reproduit")

    def test_un_journal_propre_ne_reproduit_pas(self):
        passe = A.Passe("passe-1", {"console.log": "Launched\ncamera shutter: 80 ms after the touch\n"})
        self.assertEqual(A.verdict_passe(passe)[0], "non reproduit")

    def test_un_journal_vide_invalide_la_passe(self):
        self.assertEqual(A.verdict_passe(A.Passe("passe-1", {"console.log": ""}))[0], "invalide (journal vide)")

    def test_deux_passes_propres_ferment_comme_non_reproduit(self):
        propre = {"console.log": "ok\n"}
        texte = A.rendu_attributegraph([A.Passe("passe-1", propre), A.Passe("passe-2", propre)])
        self.assertIn("**Verdict : non reproduit (2 passes)**", texte)

    def test_une_passe_qui_reproduit_l_emporte(self):
        texte = A.rendu_attributegraph([A.Passe("passe-1", {"c.log": "ok\n"}),
                                        A.Passe("passe-2", {"c.log": "cycle detected through attribute 9\n"})])
        self.assertIn("**Verdict : reproduit**", texte)
        self.assertIn("cycle detected through attribute 9", texte)

    def test_lit_un_dossier_de_passe(self):
        with tempfile.TemporaryDirectory() as d:
            dossier = Path(d) / "passe-1"
            (dossier / "plantages").mkdir(parents=True)
            (dossier / "console.log").write_text("ok\n")
            (dossier / "plantages" / "Meeshy.ips").write_text("x")
            (dossier / "etapes.tsv").write_text("second toucher\toui\n")
            passe = A.lire_passe(dossier)
        self.assertEqual(passe.plantages, ["Meeshy.ips"])
        self.assertEqual(passe.etapes, [("second toucher", "oui")])


class ListeTests(unittest.TestCase):

    def test_les_listes_du_depot_se_lisent(self):
        for nom in ("16505.md", "9777.md"):
            etapes = A.lire_liste((HERE / "listes" / nom).read_text())
            self.assertGreater(len(etapes), 3, nom)
            self.assertTrue(all(e.section for e in etapes), f"{nom} : chaque étape a sa section")

    def test_lire_liste_range_sous_la_section(self):
        etapes = A.lire_liste("# T\n## Ouverture\n- [ ] avant\n- [ ] arrière\n## Flash\n- [ ] visible\n")
        self.assertEqual([(e.section, e.texte) for e in etapes],
                         [("Ouverture", "avant"), ("Ouverture", "arrière"), ("Flash", "visible")])

    def test_rendu_compte_et_liste_les_echecs(self):
        texte = A.rendu_liste([["Ouverture", "avant", "o", "", "etape-01.png"],
                               ["Ouverture", "arrière", "n", "exception au lancement", "etape-02.png"],
                               ["Flash", "visible", "s", ""]])
        self.assertIn("**Verdict : 1 étape(s) en échec** — 1 oui, 1 non, 1 sautées sur 3.", texte)
        self.assertIn("- arrière — exception au lancement", texte)
        self.assertIn("`etape-02.png`", texte)

    def test_mesures_de_l_obturateur(self):
        journal = "\n".join(f"camera shutter: {ms} ms after the touch" for ms in (60, 70, 80, 90))
        self.assertEqual(A.obturateurs(journal), [60, 70, 80, 90])
        self.assertIn("4 mesures, p50 70 ms, p95 90 ms, max 90 ms", A.rendu_mesures_journal(journal))


TOC = """<?xml version="1.0"?>
<trace-toc><run number="1"><info>
<target><device platform="iOS" model="iPhone 16 Pro Max" name="iPhone" os-version="26.1 (23B85)"/></target>
<summary><start-date>2026-12-05T10:00:00Z</start-date><duration>600.2</duration></summary></info>
<data><table schema="power-profiler-cpu"/><table schema="power-profiler-gpu"/><table schema="power-profiler-cpu"/></data>
</run></trace-toc>"""

TABLE = """<?xml version="1.0"?>
<trace-query-result><node xpath="//trace-toc[1]/run[1]/data[1]/table[1]">
<schema name="power-profiler-cpu"><col><mnemonic>start</mnemonic></col><col><mnemonic>impact</mnemonic></col><col><mnemonic>process</mnemonic></col></schema>
<row><start-time id="1" fmt="00:00.000">0</start-time><fixed-decimal id="2" fmt="3.0">3.0</fixed-decimal><process id="3" fmt="Meeshy">Meeshy</process></row>
<row><start-time id="4" fmt="00:01.000">1000000000</start-time><fixed-decimal ref="2"/><process ref="3"/></row>
<row><start-time id="5" fmt="00:02.000">2000000000</start-time><fixed-decimal id="6" fmt="9.0">9.0</fixed-decimal><process ref="3"/></row>
</node></trace-query-result>"""


class EnergieTests(unittest.TestCase):

    def test_le_gabarit_prefere_power_profiler(self):
        liste = "== Standard Templates ==\nActivity Monitor\nEnergy Log\nPower Profiler\nTime Profiler\n"
        self.assertEqual(A.choisir_gabarit(liste), "Power Profiler")
        self.assertEqual(A.choisir_gabarit("Activity Monitor\nEnergy Log\n"), "Energy Log")
        self.assertIsNone(A.choisir_gabarit("Time Profiler\nLeaks\n"))

    def test_resume_toc(self):
        toc = A.resume_toc(TOC)
        self.assertAlmostEqual(toc["duree"], 600.2)
        self.assertEqual(toc["appareil"], "iPhone 16 Pro Max")
        self.assertEqual(toc["tables"], ["power-profiler-cpu", "power-profiler-gpu"])

    def test_resume_table_resout_les_references(self):
        nom, stats = A.resume_table(TABLE)
        self.assertEqual(nom, "power-profiler-cpu")
        self.assertEqual(stats["impact"].n, 3, "la valeur citée par ref compte")
        self.assertEqual(stats["impact"].maximum, 9.0)
        self.assertNotIn("process", stats, "une colonne de texte ne se chiffre pas")

    def test_seules_les_tables_d_energie_s_exportent(self):
        toc = {"tables": ["power-profiler-cpu", "time-sample", "gpu-intervals", "os-signpost"]}
        self.assertEqual(A.tables_energie(toc), ["power-profiler-cpu", "gpu-intervals"])

    def test_l_exemple_d_energie_se_lit(self):
        self.assertEqual(A.tables_energie(A.resume_toc(A.EXEMPLE_TOC)), ["power-profiler-cpu"])
        nom, stats = A.resume_table(A.EXEMPLE_TABLE)
        self.assertEqual((nom, stats["impact"].n, stats["impact"].maximum), ("power-profiler-cpu", 3, 7.25))

    def test_rendu_signale_une_trace_trop_courte(self):
        texte = A.rendu_energie({"duree": 120.0, "tables": []}, [], "Power Profiler", [], "x.trace")
        self.assertIn("durée enregistrée 120 s (10 min attendues).", texte)


DEVICES = {"result": {"devices": [
    {"identifier": "AAAA-1", "deviceProperties": {"name": "iPhone de test"},
     "hardwareProperties": {"deviceType": "iPhone", "udid": "00008140-000A"},
     "connectionProperties": {"pairingState": "paired", "tunnelState": "connected", "transportType": "wired"}},
    {"identifier": "BBBB-2", "deviceProperties": {"name": "Wi-Fi"},
     "hardwareProperties": {"deviceType": "iPhone", "udid": "00008140-000B"},
     "connectionProperties": {"pairingState": "paired", "tunnelState": "disconnected",
                              "transportType": "localNetwork", "tunnelIPAddress": "fd00::1"}},
    {"identifier": "CCCC-3", "deviceProperties": {"name": "Hors ligne"},
     "hardwareProperties": {"deviceType": "iPhone", "udid": "00008140-000C"},
     "connectionProperties": {"pairingState": "paired", "tunnelState": "unavailable"}},
    {"identifier": "DDDD-4", "deviceProperties": {"name": "iPad"},
     "hardwareProperties": {"deviceType": "iPad", "udid": "x"},
     "connectionProperties": {"pairingState": "paired", "tunnelState": "connected"}},
]}}

DETAILS = {"result": {
    "deviceProperties": {"name": "iPhone de test", "osVersionNumber": "26.1", "osBuildUpdate": "23B85",
                         "developerModeStatus": "enabled"},
    "hardwareProperties": {"marketingName": "iPhone 16 Pro Max", "productType": "iPhone17,2"},
}}


class AppareilTests(unittest.TestCase):

    def test_appareils_garde_les_iphone_joignables(self):
        trouves = A.appareils(json.dumps(DEVICES))
        self.assertEqual([x["udid"] for x in trouves], ["00008140-000A", "00008140-000B"])
        self.assertEqual(trouves[1]["transport"], "localNetwork")
        self.assertEqual(trouves[1]["tunnel"], "fd00::1")
        self.assertEqual(A.appareils("pas du json"), [])

    def test_fiche_et_en_tete(self):
        f = A.fiche(json.dumps(DETAILS))
        self.assertEqual(f["modele"], "iPhone 16 Pro Max")
        tete = A.en_tete("bascule", "#9778", f, "abc1234", "2026-12-05 10:00")
        self.assertIn("- Appareil : iPhone 16 Pro Max (iPhone17,2), iOS 26.1 (23B85)", tete)
        self.assertIn("- Commit testé : `abc1234`", tete)


class LigneDeCommandeTests(unittest.TestCase):

    def lancer(self, *argv):
        sortie = io.StringIO()
        with contextlib.redirect_stdout(sortie):
            code = A.main(list(argv))
        return code, sortie.getvalue()

    def test_bascule_de_bout_en_bout(self):
        with tempfile.TemporaryDirectory() as d:
            journal = Path(d) / "journal.log"
            journal.write_text(journal_bascules([300 + i for i in range(20)]))
            details = Path(d) / "details.json"
            details.write_text(json.dumps(DETAILS))
            code, texte = self.lancer("bascule", str(journal), "--fiche", str(details), "--commit", "abc1234")
        self.assertEqual(code, 0)
        self.assertIn("## Recette sur iPhone réel — bascule vers la caméra arrière (#9778)", texte)
        self.assertIn("**Verdict : passe**", texte)

    def test_bascule_rouge_rend_un_code_non_nul(self):
        with tempfile.TemporaryDirectory() as d:
            journal = Path(d) / "journal.log"
            journal.write_text(journal_bascules([500] * 20))
            code, _ = self.lancer("bascule", str(journal))
        self.assertEqual(code, 1)


if __name__ == "__main__":
    unittest.main()
