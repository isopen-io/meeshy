# Cycle 254 — mon propre lot avait cassé un cliquet d'un autre paquet (#23490)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-vlzxx9` ·
**Issues** : #23490 (livrée), #23491 (ouverte) · **Milestone** : #282 ·
**Instruit par** : cycle 249 (#23474, dont ce lot répare la régression), #21126 (le
cliquet cassé), cycle 253 (le même jour : un diagnostic faux découvert par le rouge suivant)

## Comment ce cycle a choisi son lot

`dev-verte.mjs` a rendu le verdict complet du run `5796ff46`, et il nommait **six** jobs
rouges — deux de plus que ce que j'avais relevé en lisant les tranches une par une :
`Tests · shared` et `Web · gardes navigateur · tranche 2`.

> **Mon accounting précédent — « deux rouges genuines » — était faux, et pour une raison
> de méthode : j'avais filtré les jobs qui m'intéressaient au lieu de lister ceux qui
> échouaient.** La commande juste est `select(.conclusion=="failure")`, sans filtre de
> nom. Un relevé par mot-clé rend ce qu'on savait chercher.

## Le défaut — et il est à moi

`Tests · shared` : le cliquet de #21126 cherche la ligne d'installation **par son verbe**
(`apt-get` + `install`). #23474 l'a remplacée par un appel au site unique. La propriété
était intacte — `tranche 3/3` rend 1 155 suites / 16 165 témoins en CI — et le garde
rendait `expected 0 to be greater than 0`.

Pire : **les deux cliquets se contredisaient.** Le mien interdit qu'un workflow appelle
`apt-get` en direct ; l'autre exigeait cette ligne. Chacun vert sur son critère, et
ensemble ils rendaient l'arbre impossible à satisfaire — un état qu'aucun des deux ne peut
signaler, parce qu'un cliquet ne connaît pas ses voisins.

**Et le dépôt me l'avait dit.** `services/gateway/CLAUDE.md` nomme ce cliquet mot pour
mot, deux lignes sous la liste des sept suites que j'ai citée dans l'issue de #23474.
*Lire un paragraphe pour ce qu'on y cherche n'est pas le lire.* Détail :
`tasks/lessons/2026-12-12-une-refactorisation-qui-garde-la-propriete-et-change-la-forme-casse-les-gardes-de-forme.md`.

## Le correctif

Le cliquet juge la PROPRIÉTÉ — `redis-server` figure sur la ligne qui l'installe, quel que
soit le verbe — et reconnaît les deux formes. Les deux gardes se **nomment mutuellement**
dans leur doc-comment : deux cliquets qui gouvernent la même ligne doivent se connaître,
sinon le prochain lot n'en trouvera qu'un.

## La preuve qui compte est celle du ROUGE

| mesure | résultat |
|---|---|
| le cliquet sur l'arbre courant | **5 pass, 0 fail** |
| sous la mutation qu'il nomme (`redis-server` retiré de l'appel au site unique) | **ROUGE** — `expected false to be true` |
| après restauration | 5 pass |
| mon cliquet de #23474 | **7 pass, 0 fail** |

Rendre un garde vert ne prouve rien : un garde qui ne tombe plus est une décoration.

## Le second rouge n'est pas à moi, et il a son issue

`Web · gardes navigateur · tranche 2` : `check-story-scene`, **1 échec sur 263
invariants** — « une flèche alors qu'un BOUTON a le focus doit rester un raccourci
d'écran », sur `[dark 430×932] st-amie-2`. Règle d'accessibilité clavier (dimension 5).
Aucun lot de cette nuit ne touche les stories ni la navigation clavier, **mais c'est à
vérifier, pas à supposer** — et le critère de fin de **#23491** l'exige, avec le
déterminisme et la date d'apparition, avant toute correction.

## Ce qui est mûr, ce qui reste

| dimension | état |
|---|---|
| 11 Maintenabilité | **mûre** — les deux cliquets jugent la même propriété et se citent |
| 13 Complétude | **partielle** — #23491 reste, mesurée et non instruite |
