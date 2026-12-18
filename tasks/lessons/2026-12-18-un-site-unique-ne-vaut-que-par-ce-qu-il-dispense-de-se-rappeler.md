## Un site unique ne vaut que par ce qu'il DISPENSE de se rappeler (2026-12-18, #24563)

**Le fait.** Trois choses décident si une cible de 44 px est bien jugée par un
gate de peau :

1. **attendre le repos** — une cible qui ENTRE rend sa boîte transformée
   (`--layer-scale: 0.85` ⇒ 37 pour une cible de 44) : #18362, élargi par #24558 ;
2. **mesurer la bonne boîte** — la loi porte sur ce que le DOIGT atteint, donc sur
   la boîte RENDUE ; `offsetHeight` est aveugle à une transformation permanente
   (44 déclaré, 35 touché) : #24563 ;
3. **absorber le bruit sous-pixel** — `min-h-11` rend `44.000030517578125` en
   clair et `43.999969482421875` en sombre, sur le MÊME arbre : #18607.

Le dépôt les a apprises **séparément, à trois dates, dans trois fichiers**. Aucun
site ne les tenait ensemble. Un gate qui n'en connaît que deux est vert à tort ou
rouge à tort — et on ne sait pas lequel sans relire les trois issues.

**Ce que ça a coûté.** #24558 : quatre invariants rompus sur `dev` par la règle 1.
Et #18607 : une tranche rouge une passe sur deux par la règle 3, « corrigée » par un
`TAP_FLOOR - 0.5` recopié dans deux fichiers. Et `TAP_FLOOR = 44` est redéclaré
dans **19 fichiers**, sous un vingtième nom (`CIBLE_MIN`) dans un de plus —
`lib/check-media-transport.mjs:140` le dit lui-même : *« la règle n'a pas voyagé
avec le nom »*.

**La règle.**

> **Un nombre partagé n'est pas un site unique.** Ce qui doit voyager, c'est la
> DÉCISION — l'attente, la mesure, la tolérance — pas la constante. Dix-neuf
> copies de `44` ne fabriquent aucune cohérence : elles donnent à dix-neuf gates
> le droit de poser la question différemment, et c'est celui qu'on ne relit pas
> qui la pose mal.

Corollaire opératoire, et c'est celui qui attrape le défaut avant la CI :

> **Devant une constante recopiée, ne pas demander « a-t-elle la même valeur
> partout ? » mais « les sites qui la portent savent-ils tous CE QU'IL FAUT
> SAVOIR pour s'en servir ? »** La valeur est triviale à vérifier et ne dit rien ;
> ce sont les trois règles attachées qui divergent, parce qu'elles ne sont écrites
> dans aucun des sites qui les ignorent.

**Le signe qui l'annonce.**

Une tolérance, une attente ou un contournement **recopié dans un second fichier
avec son commentaire d'explication**. `check-calls-effects.mjs:732` et
`lib/check-media-transport.mjs:128` portent tous deux la même explication de
`TAP_FLOOR - 0.5`, à dix lignes près. Un commentaire qu'on recopie est un site
unique qui manque : la deuxième copie est la preuve que la première n'était pas
atteignable.

**Ce qu'on fait à la place.**

Exporter la COMPOSITION, pas la constante — `ciblesAuRepos(page, selecteur)` rend
un verdict, pas une hauteur —, garder le verdict PUR pour qu'il ait des témoins
sans navigateur, et **mettre la composition elle-même sous témoin** : rien
n'empêchait l'attente de disparaître de `ciblesAuRepos` en silence, exactement
comme `EN_MOUVEMENT` et les composants animés avaient divergé sans témoin (#24558).

Voir : `tasks/realtime-sync-audit-2026-12-18-cycle307-24563.md`,
`apps/web/scripts/lib/reach-at-rest.mjs`.
