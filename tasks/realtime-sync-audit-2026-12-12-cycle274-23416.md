# Cycle 274 — un témoin dont le coût est INTRINSÈQUE porte son délai (#23416)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-u5udmv` ·
**`dev` contenue** : `02593b7dd` · **Issue** : #23416 ·
**Milestone** (créé) : « dev repasse au vert : aucun témoin exhaustif ne tombe
sous la seule charge de la CI »

## Pourquoi ce lot, et pas un autre

**`dev` était ROUGE**, et le rouge n'était pas le mien : le verdict de
`02593b7dd` — la tête qui portait mon cycle 273 — a rendu `failure` sur le job
« Tests · shared », pour `TestTimeoutError` sur **un** témoin de
`sticker-ref.vectors.test.ts` (13 587 verts sur 13 588), dans un paquet que mon
lot ne touche pas.

La règle du dépôt dit quoi faire de ce constat : un rouge qui nomme un service
que le diff ne touche pas, et qui est vert sur la base, se vérifie avant d'être
imputé. Il l'était : la base `f60d9c6ab` avait rendu `success` vingt minutes
plus tôt. **Et il avait déjà son issue, ouverte et LIBRE** — #23416, qui cite le
même témoin sur un run antérieur (48856868778). Donc pas un lot neuf : un lot
qui attendait.

## La mesure, avant de choisir entre les deux formes du critère de fin

L'issue admettait deux issues : un **délai explicite** sur ce seul `it`, ou un
**parcours moins coûteux**. J'ai mesuré, sur conteneur au repos :

| forme | coût |
|---|---|
| `Array.from({length: 0x110000}).filter(…)` (l'actuelle) | **443 ms** |
| boucle sans tableau intermédiaire | **385 ms** |

**13 % d'écart.** Le coût est donc *intrinsèque* : 1 114 112 `toString(16)`
suivis d'autant d'analyses de clé, et il ne se réduit pas sans réduire la
couverture — or la couverture est ce qui fait de ce témoin une PREUVE : la
réciproque (« aucun point hors de la table ne fait une clé ») ne se démontre pas
sur des bornes.

> **Une forme « moins coûteuse » qui coûte 13 % de moins n'est pas le remède
> que le critère espérait.** La mesure a tranché entre les deux options, et sans
> elle j'aurais réécrit le parcours en croyant corriger la cause.

## Ce que le lot fait

1. **Un délai explicite de 30 s sur ce seul `it`** — 68 fois la mesure au
   repos, 6 fois le seuil que la CI a dépassé. Aucune contention plausible ne
   l'atteint ; une vraie régression du parseur (70× plus lent) le franchit
   encore. Le défaut des 13 587 autres témoins ne bouge pas.
2. **La boucle sans tableau intermédiaire**, gardée non pour ses 13 % mais pour
   ce qu'elle retire vraiment : l'allocation d'un tableau de **1,1 million**
   d'entrées, sous un job qui lance **540 workers**.
3. La mesure, les deux runs rouges et le calcul du délai sont écrits **sur le
   site** — un délai sans sa justification est le prochain délai qu'on doublera.

## Preuve

| gate | résultat |
|---|---|
| `sticker-ref.vectors.test.ts` | **452 pass** (1,34 s, contre 1,74 s avant) |
| le témoin peut encore TOMBER | prouvé : comparaison inversée ⇒ 1 rouge |
| suite `packages/shared` ENTIÈRE | **540 fichiers / 13 588 témoins verts**, 66 s, avec les mêmes 540 workers que la CI |

## Ce que ce lot ne fait pas, et pourquoi

Vitest lui-même suggère `isolate: false` (« at least ~15,68 s faster ») à chaque
exécution. **Hors périmètre, et probablement à refuser** : le dépôt tient une
famille entière de cliquets sur les fuites de singleton de module dans les
témoins (#23497 en recense 47 encore tolérées côté web). Réutiliser les workers
entre 540 fichiers échange une seconde de CI contre la propriété que ces
cliquets existent pour garder. Si quelqu'un l'ouvre, c'est avec cette mesure-là
en face.
