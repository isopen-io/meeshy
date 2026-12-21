## Un rouge local qui tombe AILLEURS n'est pas une confirmation (2026-12-05, cycle 237)

La CI rend un rouge sur un gate que mon diff ne peut pas avoir cassé. Je rejoue
le gate localement. **Il rougit.** J'ai ma confirmation — et elle est fausse.

Mesuré, sur `check-calls-effects.mjs` :

| | ce qui tombe |
|---|---|
| en CI | `page.click` sur `[data-carousel-item="volcano"]` — **« element is not stable »** |
| en local, 1er essai | `waiting for locator('[data-row] a')` — **sur une douzaine d'invariants** |

Deux rouges, deux CAUSES, un même gate. Le local ne reproduisait rien : ce gate
sert `apps/web/dist/` (`startDistServer`), un bundle CONSTRUIT, et le mien
précédait de plusieurs heures l'arbre que je mesurais. Après `bun run build`, le
gate est **VERT**.

### Pourquoi cette erreur est facile, et ce qui l'attrape

Trois raisons de croire convergeaient, et aucune n'était une mesure :

1. une **hypothèse mécaniste plausible** — deux lots de mouvement venaient de
   remplacer `transition-transform active:scale-95` par une transition de
   `scale` sur ce composant, et « element is not stable » est exactement ce
   qu'une échelle qui ne se pose pas produit ;
2. **aucun propriétaire** — nulle branche vivante sur ces fichiers, donc
   personne pour contredire ;
3. un **rouge local au bon endroit** — le même gate, le même écran.

Ce qui tranche n'est aucune des trois : c'est de **lire le message d'échec et de
le comparer à celui de la CI**. Deux textes différents ⇒ deux causes ⇒ pas de
reproduction. La question n'est pas « est-ce rouge ici aussi ? » mais
**« est-ce le MÊME rouge ? »**.

### La règle, et sa précondition

Le `CLAUDE.md` racine enseigne « un artefact périmé rend un rouge qui ressemble à
un défaut du dépôt », et il insiste : les trois commandes de préparation sont
**les préconditions d'une mesure**, à rejouer avant de citer un chiffre. Ce cas
en ajoute un quatrième artefact à la liste des trois (`shared/dist`, client
Prisma, binaires média) : **`apps/web/dist`**, qu'aucun gate ne construit
lui-même et dont 80+ gardes de navigateur dépendent.

Et il en ajoute un MODE : la règle était écrite pour le cas où l'artefact périmé
rend un rouge *qu'on attribue au dépôt*. Ici il rend un rouge *qu'on attribue au
bon coupable, pour la mauvaise raison* — donc une conclusion juste-par-accident,
qui aurait produit une issue affirmant une cause jamais mesurée.

> **Avant de traiter un rouge local comme la reproduction d'un rouge CI, mettre
> les deux messages côte à côte.** Un gate qui échoue pour une raison
> environnementale échoue *tôt*, souvent en masse, et sur un sélecteur d'amorce
> — pas sur l'assertion précise que la CI nomme. Le symptôme du faux positif est
> là : **trop d'invariants tombent, et pas celui qu'on cherchait.**
