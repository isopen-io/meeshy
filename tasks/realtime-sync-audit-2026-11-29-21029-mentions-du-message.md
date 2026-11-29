# 2026-11-29 — #21029 : la sœur de `GET /mentions/me` jugeait sur `isActive` NU

Lot livré sur `claude/exciting-planck-aot3lf`. Ferme sur
`GET /mentions/messages/:messageId` les deux gardes que #20969 a posées sur sa
voisine du même fichier.

## Ce qui était mesuré

```ts
conversation: { participants: { some: { userId, isActive: true } } }
```

`isActive` **NU** — la forme exacte que #20969 a retirée dix-huit lignes plus
bas, et que `fileReaderAdmission` nomme explicitement comme n'étant PAS la loi
d'appartenance (`PARTICIPATION_VIVANTE` = actif **ET** jamais banni, `bannedAt`
étant ABSENT du document d'un participant jamais banni — l'orthographe compte).

| garde | `GET /mentions/me` après #20969 | la sœur, avant ce lot |
|---|---|---|
| bannissement | oui | **non** |
| lien de partage mort | oui | **non** |
| plancher d'historique | oui | oui |
| masquage personnel | non (#20999) | oui, indirectement |

Ce qu'un banni-mais-actif ou un inscrit au lien ÉCHU obtenait d'ici : l'**existence**
du message, et l'**identité** — `id`, `username`, `displayName`, `avatar` — de
chaque personne qu'il nomme. Soit la liste nominative de participants d'une
conversation dont `conversation:<id>`, le REST, les trois éventails de
notification et les six émetteurs de `mention:created` (#20970) l'ont exclu.

**Ce n'est pas le texte du message**, et c'est très exactement pour cela que la
lacune a survécu : le témoin de #20969 affirme deux fois que « sa sœur du même
fichier est gardée, elle ». Elle l'était sur le PLANCHER et sur
`captureNoticeWithheldFrom`. **Une phrase vraie de ce qu'elle énumère et fausse
de ce qu'elle laisse lire** — la forme que le dépôt nomme déjà (« attention aux
commentaires qui ÉNUMÈRENT une règle au lieu de la citer »).

## Pourquoi ce lot n'a PAS la question de produit de son voisin retiré

Le même jour, un lot sur la DEMANDE DE MESSAGE EN ATTENTE a été écrit puis
retiré : `messageRequestAt` n'interdit que la SOLLICITATION, pas la lecture
(#21030, `décision-produit`). Celui-ci juge le **BANNISSEMENT** et la **MORT
D'UN LIEN**, deux interdits de LECTURE établis et appliqués partout ailleurs
dans le dépôt. Aucun arbitrage à demander.

## La réparation

Deux gardes, et **deux lectures qui ne posent pas la même question** :

1. la clause imbriquée de la lecture de message passe à `PARTICIPATION_VIVANTE` ;
2. une lecture de lecteur sous la même loi, avec la projection du plancher — qui
   porte DÉJÀ les deux colonnes du lien (`shareLinkId`,
   `anonymousSession.shareLinkId`) — puis `withoutDeadShareLinks`, la loi
   partagée, jamais une copie. C'est la LECTURE qui manquait ici, pas la
   projection.

Elle reste DISTINCTE de celle de `loadReaderHistoryFloor` juste en dessous, qui
lit sous `isActive` nu : celle-là ne juge pas l'appartenance mais le plancher
d'un lecteur **déjà admis**. Deux questions, donc deux clauses.

`userId` et non une clé de lecteur : la route 401 avant le handler quand
`authContext.userId` est absent, donc son appelant est toujours un inscrit.

## Preuve — et une honnêteté sur ce que chaque témoin tient

Les 6 témoins écrits AVANT le correctif : **3 ROUGES**, 3 verts (le nominal, le
lien vivant, et la projection — qui passait pour une raison ÉTRANGÈRE, voir
ci-dessous).

| mutation | rouges |
|---|---|
| la clause imbriquée revient à `isActive` nu | **1** — le témoin de REQUÊTE seul |
| la porte des liens retirée | **1** — « lien ÉCHU » |
| la projection du lien retirée, lecture gardée | **1** — le témoin de PROJECTION |
| **les DEUX gardes retirées** (l'arbre d'avant) | **3** |

**Le banni est écarté DEUX fois** — par la clause imbriquée et par la lecture de
lecteur, qui épelle la même loi. Donc remettre `isActive` nu dans la clause ne
fait pas tomber le témoin de valeur du banni : la seconde garde tient. C'est de
la défense en profondeur, pas un témoin inerte, mais un lecteur qui croirait ce
témoin attaché à la seule clause imbriquée se tromperait. C'est le témoin de
REQUÊTE qui garde cette clause-là, seul, et le doc-comment le dit.

**Et le témoin de projection passait avant le correctif.** Sa première version
cherchait « une lecture de lecteur dont le `select` porte `shareLinkId` » :
`loadReaderHistoryFloor` lit déjà `HISTORY_FLOOR_PARTICIPANT_SELECT`, qui les
porte. Il aurait donc certifié une garde ABSENTE en regardant la lecture du
PLANCHER. Son discriminant est désormais la **CLAUSE** (`PARTICIPATION_VIVANTE`,
que la lecture du plancher n'a pas), et l'unicité de cette lecture est assertée.

> C'est la troisième fois en deux jours qu'un témoin de ce sous-système passe
> pour une raison étrangère, et les trois fois le discriminant était trop large.
> **Un témoin qui cherche une FORME trouve la première occurrence de cette
> forme, pas celle qu'on voulait juger.**

## Dimensions

Mûres : sécurité (1), cohérence de positionnement (6) — les deux routes du
fichier jugent enfin la même appartenance.

Non mûre : complétude (13) — le **masquage personnel** reste asymétrique entre
les deux routes, dans l'autre sens cette fois (#20999, `décision-produit`), et
`GET /mentions/me` sert toujours ses lignes après un `take: 50` sans pagination
(#21031).

## Gates

`tsc --noEmit` : 0. 14 témoins sur les deux suites de la route.
