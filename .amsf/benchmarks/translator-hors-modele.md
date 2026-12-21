# Traducteur : coût du chemin Python hors modèle (#25362, #25363, 2026-12-21)

**Question :** le temps de traduction d'un message passe-t-il ailleurs que dans l'inférence NLLB ?

## Ce qui est mesuré

Pour chaque message, le chemin de `TranslatorEngine.translate_text` **sans le modèle** : `protect_entities` → `plan_sentences` (découpe en phrases, interjections du lexique, `smart_split_text` à 200 caractères) → `assess_translation` par phrase → `assemble` → `placeholders_kept` → `restore_entities`. Le modèle est remplacé par un faux qui renvoie son entrée.

- **Charge** : les 22 messages de `services/translator/src/benchmark/golden/meeshy-chat.jsonl`, plus 2 messages (l'un avec mention, URL, émojis et hashtag, l'autre long de 24 phrases), 200 passes, soit 4 800 mesures après échauffement.
- **Matériel** : conteneur de session cloud, 4 vCPU, Python 3.11.18, sans torch.
- **Commande** (depuis `services/translator/src`, dans un venv Python 3.11) :

```bash
python ../../../.amsf/benchmarks/translator-hors-modele/prepost.py 200            # latences
python ../../../.amsf/benchmarks/translator-hors-modele/prepost.py 200 --profile  # + profil cProfile
```

## Chiffres (trois passes)

| passe | p50 | p95 | p99 | max |
|---|---|---|---|---|
| 1 | 0,207 ms | 0,493 ms | 4,725 ms | 9,224 ms |
| 2 | 0,205 ms | 0,467 ms | 4,718 ms | 8,759 ms |
| 3 | 0,211 ms | 0,498 ms | 4,921 ms | 7,290 ms |

Le p99 correspond au message long de 24 phrases.

**Profil :** 84 % du temps est dans `assess_translation`, et l'essentiel de cette part dans `_weighted_length` (`utils/translation_quality.py:102`). Cette fonction appelle `unicodedata.name` sur chaque caractère, et la longueur pondérée est recalculée 4 fois par phrase (seuils dur et souple, pour la source et pour la sortie).

## Conclusion : pas de lot ici

À comparer avec l'inférence de la référence commitée (`benchmark/baselines/nllb-200-distilled-600M.json`, runner GitHub en CPU), où une phrase courte fr→en prend 1 632 ms au p50. Le chemin hors modèle en représente **moins de 0,04 %** au p95. Mettre en cache le poids de chaque caractère diviserait ce coût, mais l'utilisateur ne le percevrait pas.

**Le goulot est l'inférence.** Il se mesure par le banc de traduction, une fois qu'il passe par le chemin de production (#25362), contre une cible que doit fixer le porteur (#25363).

**Aucun seuil de régression** n'est posé sur ce banc : à cette échelle, un seuil ne protégerait rien que l'utilisateur voie.
