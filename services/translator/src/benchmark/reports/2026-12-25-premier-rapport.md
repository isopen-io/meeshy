# Qualité des traductions : premier rapport, 25 décembre 2026 (#26319)

**Aucune paire de langues n'est prête pour la traduction automatique par défaut.** Dans les six directions lues, le moteur de Meeshy donne un sens faux dans 9 à 20 phrases sur 72, soit 12 à 28 %. Le seuil proposé (#26321) est de 2 %.

## Ce qui a été mesuré
- 72 phrases écrites pour l'essai, chacune dans les sept langues. Aucun message d'utilisateur.
- **Meeshy** : le service entier, avec ses modèles de production (NLLB 600M, puis 1.3B à partir de 80 caractères), dans 22 directions.
- **Appareil, sur le web** : Opus-MT q8, le moteur que l'app web installe, dans 8 directions.
- Le sens a été lu phrase par phrase dans six directions pour Meeshy et deux pour le web. Un « — » veut dire « pas lu », jamais « sans faute ».

## Ce qu'on en retient
- **Français et anglais** : les deux moteurs se valent (9 et 9 sens faux pour Meeshy, 11 et 9 pour l'appareil). Les fautes ne sont pas les mêmes.
- **Arabe vers français** : la direction la plus faible, avec 20 sens faux.
- Les fautes viennent surtout des **expressions familières** (« poser un lapin », « c'est mort »), des **vocaux transcrits**, sans ponctuation, et des recettes ou consignes longues.
- Les liens, mentions, emojis et montants tiennent presque toujours depuis #26407.

## Avant et après #26407, français vers anglais
| | avant | après |
|---|---|---|
| ressemblance avec la traduction attendue (chrF) | 53,9 | 70,4 |
| sorties à moitié non traduites | 12 sur 72 | 0 |

## Limites
- 72 phrases ne suffisent pas pour ouvrir une paire : le seuil proposé en demande 200.
- **Les délais ne valent pas ceux du serveur** : machine de test sans carte graphique, partagée avec d'autres travaux.
- La lecture a été faite par Claude. Des personnes dont c'est la langue doivent la confirmer, l'arabe en premier.
- Les moteurs d'Apple et de Google ne se mesurent que sur un téléphone : **à vérifier**, avec le même format de lignes (`../README.md`).
- « Sans réponse » : deux fois, le modèle a changé des kilomètres en miles ; le service a préféré ne rien rendre.
- « Mauvaise langue » se lit par un détecteur automatique, qui se trompe parfois sur une phrase de deux mots.

## Les nombres

### `meeshy`

| direction | phrases | chrF | sens faux (lu) | maladroit (lu) | élément perdu | mauvaise langue | coupé | allongé | sans réponse | p50 (ms) | p95 (ms) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| fr→en | 72 | 70.4 | 9 | 11 | 1 | 0 | 0 | 0 | 0 | 849 | 12997 |
| en→fr | 72 | 68.1 | 9 | 4 | 0 | 0 | 1 | 0 | 0 | 668 | 5974 |
| fr→es | 72 | 71.9 | 10 | 10 | 2 | 1 | 0 | 0 | 0 | 742 | 2771 |
| es→fr | 72 | 67.9 | 14 | 9 | 0 | 1 | 1 | 0 | 0 | 789 | 9143 |
| fr→ar | 72 | 53.8 | 12 | 8 | 5 | 0 | 0 | 0 | 0 | 953 | 22502 |
| ar→fr | 72 | 58.9 | 20 | 16 | 3 | 0 | 2 | 0 | 0 | 5772 | 16340 |
| fr→pt | 72 | 62.1 | — | — | 2 | 2 | 0 | 0 | 0 | 896 | 5048 |
| pt→fr | 72 | 67.5 | — | — | 0 | 1 | 0 | 0 | 0 | 834 | 6911 |
| fr→de | 72 | 63.2 | — | — | 0 | 0 | 0 | 0 | 0 | 788 | 3724 |
| de→fr | 72 | 63.3 | — | — | 0 | 1 | 1 | 0 | 0 | 676 | 3922 |
| fr→it | 72 | 73.5 | — | — | 1 | 0 | 0 | 0 | 0 | 651 | 2528 |
| it→fr | 72 | 69.6 | — | — | 0 | 0 | 1 | 0 | 0 | 662 | 2061 |
| en→es | 72 | 69.5 | — | — | 0 | 3 | 0 | 0 | 0 | 691 | 1870 |
| es→en | 72 | 70.7 | — | — | 0 | 1 | 0 | 0 | 0 | 764 | 1877 |
| en→ar | 72 | 58.8 | — | — | 3 | 0 | 0 | 0 | 0 | 849 | 17193 |
| ar→en | 72 | 65.2 | — | — | 5 | 0 | 0 | 0 | 0 | 811 | 1952 |
| en→pt | 72 | 62.2 | — | — | 1 | 3 | 0 | 0 | 0 | 1535 | 15615 |
| pt→en | 72 | 67.2 | — | — | 1 | 0 | 0 | 0 | 1 | 1303 | 4804 |
| en→de | 72 | 63.7 | — | — | 1 | 0 | 0 | 0 | 0 | 958 | 5416 |
| de→en | 72 | 63.9 | — | — | 1 | 0 | 0 | 0 | 0 | 1463 | 6035 |
| en→it | 72 | 72.0 | — | — | 0 | 1 | 0 | 0 | 0 | 1182 | 9104 |
| it→en | 72 | 69.2 | — | — | 0 | 1 | 0 | 0 | 1 | 831 | 2304 |

### `device:opus-mt-q8`

| direction | phrases | chrF | sens faux (lu) | maladroit (lu) | élément perdu | mauvaise langue | coupé | allongé | sans réponse | p50 (ms) | p95 (ms) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| fr→en | 72 | 71.3 | 11 | 5 | 1 | 0 | 0 | 0 | 0 | 369 | 1435 |
| en→fr | 72 | 70.1 | 9 | 5 | 1 | 0 | 1 | 0 | 0 | 374 | 1642 |
| fr→es | 72 | 70.8 | — | — | 2 | 0 | 0 | 0 | 0 | 521 | 2059 |
| es→fr | 72 | 69.5 | — | — | 6 | 0 | 0 | 0 | 0 | 540 | 2115 |
| fr→ar | 72 | 46.1 | — | — | 3 | 0 | 0 | 0 | 0 | 955 | 3692 |
| ar→fr | 72 | 59.0 | — | — | 8 | 0 | 0 | 0 | 0 | 848 | 3361 |
| en→es | 72 | 73.0 | — | — | 0 | 0 | 0 | 0 | 0 | 426 | 1600 |
| es→en | 72 | 71.9 | — | — | 2 | 1 | 0 | 0 | 0 | 442 | 1932 |
