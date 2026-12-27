## 2026-12-25 — Une direction remet sa langue source à chaque appel (#26407)

**Contexte** : chaque direction garde son `Seq2SeqTranslator` en mémoire, mais elles partagent toutes le tokenizer du thread, dont `src_lang` est un état. La direction gardée ne la remettait pas : après une traduction en→fr, un texte français partait au modèle étiqueté anglais. Mesuré sur le jeu d'essai des messages (`golden/meeshy-corpus-v1.json`), fr→en : chrF 53,9 au lieu de 69,8, et 12 phrases sur 72 à moitié non traduites. Le banc de nuit ne le voyait pas : il mesure le modèle, pas le service.

**Décision** :
- `Seq2SeqTranslator.__call__` pose `tokenizer.src_lang` avant chaque découpage en jetons, sous le verrou du modèle.
- Autour d'une adresse, d'une mention ou d'un emoji, la ponctuation qui suit reste en place au lieu d'être confiée au modèle.
- Une réplique ou un point final que la source n'a pas se retire (`tidy_translation`).
- Une monnaie ou une distance changée (« 1 250 euros » → « $1,250 ») est une traduction fausse : relancée, puis annulée (`unit_swapped`).
- Le banc gagne un moteur `meeshy`, qui passe par le service entier, et les commandes `corpus` et `quality`.

**Conséquence** : un défaut du service, et non du modèle, se voit désormais au banc. Les traductions déjà enregistrées avec l'ancien comportement restent telles quelles ; les refaire est une décision séparée.
