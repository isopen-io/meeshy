# Cycle 227 — les cinq accès unitaires d'une publication (#20720)

**Date** : 2026-12-04 · **Branche** : `claude/exciting-planck-r9och7` · **Issue** : #20720

## Le défaut, et pourquoi il a survécu à deux lots

#20717 a posé la lecture du blocage dans `canUserConsumePost`, le domicile que
`viewerAudience.ts` désignait depuis #7184. Son audit adversarial a mesuré que
**cinq accès unitaires ne passent pas par cette fonction**, et que le lot les
avait comptés à tort parmi les portes qu'il fermait.

| accès | ce qu'un lecteur séparé obtenait |
|---|---|
| `GET /posts/:postId` | la publication entière — contenu, médias, réactions, mentions |
| `POST /posts/:postId/view` | la vue COMPTÉE, et son nom **dans la liste des vues de l'auteur** |
| téléchargement de média | le média |
| lot d'engagement | les compteurs |
| `deletePost` | (ne lit aucune visibilité — hors sujet, et c'est écrit) |

Le piège a une forme, et elle mérite d'être nommée parce que je l'ai subie :

> **Fermer un délégataire rend la phrase de délégation PLUS crédible au moment
> précis où elle cesse d'être vérifiable chez lui.** Avant #20717, lire
> `canUserConsumePost` suffisait à voir qu'il ne faisait rien. Après, il fait
> exactement ce que la phrase annonce — et il reste à vérifier ce que sa lecture
> ne peut plus révéler : que l'appelant l'APPELLE.

## Ce que le lot a posé

1. **`buildViewerVisibilityFilter` lit la séparation** (`blockedIdsAroundViewer`,
   sixième lecture d'un `Promise.all` qui en faisait cinq — latence inchangée) et
   la passe à `buildPostVisibilityOrFilter`. Quatre accès fermés d'un coup, et la
   clause retire en prime la COPIE d'un contenu éphémère (`snapshotAuthorId`), ce
   qu'un contrôle d'auteur écrit à la main aurait manqué.
2. **La voie de SECOURS est fermée dans le même lot.** Deux de ces accès relisent
   SANS filtre et laissent la seule référence décider ; un troisième la partage.
   Fermer le filtre seul n'aurait fermé **personne** : le lecteur séparé qui tient
   l'identifiant le tient d'une notification de référence. La règle vit dans
   `resolveReferenceAccess`, site unique du verdict, et
   `ReferenceAccessPost.authorId` devient **REQUIS** — un quatrième appelant qui
   l'oublie ne compile pas, et le compilateur a nommé les deux sites à corriger.
3. **`deletePost` reste sans règle**, par décision écrite chez lui, gelée par un
   témoin de COÛT.

Les deux raisons écrites du refus de #7184 sont renversées, dont une
factuellement : « deux lectures à chaque suppression » portait sur un appel qui
n'existe pas — `deletePost` n'a jamais traversé ce filtre.

## Preuve

- `tsc` passerelle : **0**. Cliquet de typecheck des tests : **76**, exactement le
  plafond (il était monté à 99 avant la correction des doubles).
- Trois suites neuves, 29 témoins, chacune avec son contrôle POSITIF.
- **Rouge prouvé par mutation** : la liste de séparation remise à `[]` fait tomber
  13 témoins ; la lecture de blocage retirée de la référence en fait tomber 10.

## Ce que la fusion de `dev` a révélé, et qui est la vraie leçon de ce cycle

La suite ENTIÈRE de la passerelle a rendu **19 suites rouges** sur l'arbre
fusionné : 6 de la famille HEIF/AVIF (binaires absents du conteneur, documentés)
et **13 à réparer**, dont **5 qui n'avaient rien à voir avec ce lot-ci** : ce
sont des casualties de **#20717**, apparues parce que `dev` a apporté des suites
neuves ou modifiées dont les doubles Prisma n'ont pas de délégué `user`.

Mesuré sur un worktree de `origin/dev` : ces 5 suites y sont **vertes**. Elles
rougissent sur ma branche, et chez trois d'entre elles sous une forme qui mérite
d'être écrite :

> **La fusion avait produit DEUX clés `user:` dans le même objet littéral.** La
> seconde écrase la première en silence — mon `noBlockUserDelegate()` effaçait le
> `usableAccountsFindMany()` de `dev` (#20679). `tsc` du code de production ne le
> voit pas ; `tsc -p tsconfig.test.json` le voit (TS1117), et c'est le CLIQUET de
> typecheck des tests qui a nommé les trois sites — pas une relecture.

C'est la troisième fois que ce lot mesure la même chose : **une fusion sans
conflit restant n'est pas une fusion vérifiée.** Les deux défauts du cycle 226
(un import perdu, un fichier repassé au-dessus de son cliquet de taille) et ces
trois doublons de clé ont tous été produits par la résolution de conflits, et
aucun n'était visible dans le diff du lot.

Et le volume dit l'autre chose : **13 suites à réparer pour deux gardes de six
lignes.** Chaque double Prisma écrit à la main est une copie de la forme du
schéma, et chaque garde nouvelle les périme toutes à la fois — c'est #20724, et
ce cycle en est la mesure.

## Ce qui reste ouvert

- **#20722**, **#20723**, **#20724** (les doubles Prisma à la main), **#7416**.
- Les 6 rouges HEIF/AVIF/ExifStrip : binaires `heif-convert`, `avifenc`,
  `jpegtran` absents du conteneur de session, présents en CI.
