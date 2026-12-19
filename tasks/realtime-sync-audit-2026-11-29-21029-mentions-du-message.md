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

## La PORTÉE, que rien ne tenait — le constat qui a fait rejouer ce lot

L'audit adversarial a retiré `conversationId: message.conversationId` du `where`
de la nouvelle porte. Résultat : **64 témoins VERTS** sur les cinq suites
`mentions-*`, et la porte inerte **pour tout le monde**.

La lecture rend alors TOUTE participation vivante du lecteur ;
`withoutDeadShareLinks` admet dès qu'UNE ligne admet — le lien ouvre un DROIT,
polarité écrite dans `mentionRecipients.ts` — et une ligne SANS lien est admise
**sans aucune requête** (`linkIdOf === null`). Il suffit donc au lecteur d'avoir
un seul autre tête-à-tête pour que son lien échu cesse d'être jugé.

> C'est la classe que le dépôt nomme depuis #20091 : **une portée est une
> affirmation, et c'est celle que personne ne relit, parce qu'elle ne ressemble
> pas à un inventaire.** Ni le compilateur (les trois champs sont libres dans
> `ParticipantWhereInput`), ni les cliquets d'audience (`spellsTheLawForAudit`
> juge l'épellation de la loi, pas la portée) ne la tiennent. Mon tableau de
> mutations faisait varier la CLAUSE et la PROJECTION — jamais la PORTÉE.

Deux témoins l'ont rejointe : un lecteur à DEUX lignes (lien échu ici, tête-à-tête
sans lien ailleurs) qui doit recevoir 404, et l'assertion que la lecture porte
bien `conversationId`. Le double filtre désormais **ligne à ligne** — sans quoi
il ne peut pas distinguer une lecture bornée d'une lecture qui ratisse.

Et la forme **ABSENTE** de `bannedAt` — celle que la production écrit pour un
participant jamais banni, et que `null` ne modélise pas — a son témoin : la
fixture n'exerçait que la première branche de l'`OR`.

## Ce que l'audit a proposé et que j'ai REFUSÉ, avec la mesure

Il a relevé que ma lecture est un doublon de celle de `loadReaderHistoryFloor`
(même ligne, même conversation, même projection à `id`/`userId` près) et proposé
de calculer le plancher sur `admitted[0]`, pour un aller-retour de moins.
Essayé, puis écarté : **le plancher dépendrait alors de MA projection**, donc une
colonne perdue dans mon `select` (`historyVisibleFrom`, `joinedAt`) rendrait un
plancher NUL — c'est-à-dire plus permissif — en silence. Mesuré : un témoin de
plancher existant est passé de 404 à 200 sous cette forme.

`loadReaderHistoryFloor` possède sa lecture ET sa projection, donc son verdict ne
peut pas être dégradé par un lot qui touche cette route. Deux allers-retours sur
un chemin FROID contre un fail-OPEN silencieux : le choix n'est pas serré.

## Dimensions

Mûre : sécurité (1) pour CETTE route, sur le bannissement et l'échéance du lien.

**NON mûre : cohérence de positionnement (6).** Ma phrase « les deux routes du
fichier jugent enfin la même appartenance » est **fausse : le fichier a TROIS
routes.** `GET /mentions/suggestions` juge le bannissement
(`mentionSuggestions.ts:292`, `resolveScope` épelle `PARTICIPATION_VIVANTE`)
mais **pas la mort du lien** — et elle rend `id`, `username`, `displayName`,
`avatar` de **tous** les membres vivants, plus l'annuaire en portée `directory`.
Donc l'inscrit au lien échu que ce lot vient d'écarter de la liste nominative
d'UN message obtient la liste nominative **entière** de la conversation par la
route voisine, dans le même fichier.

C'est exactement la forme que ce lot reproche à #20969 — « vraie de ce qu'elle
énumère et fausse de ce qu'elle laisse lire » — rejouée contre mon propre diff,
et pour la deuxième fois du cycle. → **#21037**.

**NON mûre : complétude (13)** — le masquage personnel reste asymétrique entre
les deux routes, dans l'autre sens (#20999), `GET /mentions/me` sert ses lignes
après un `take: 50` sans pagination (#21031), et `getMentionsForMessage` ne
filtre **rien** de ce qu'il rend (**#21038** : oracle `User.id` → identité, 50 par requête).

## Deux affirmations de plus que l'audit a mesurées fausses

1. **« la route 401 avant le handler »** — c'est un **403
   `REGISTERED_USER_REQUIRED`**, et ce qui refuse est `isAnonymous`, pas
   l'absence de `userId` : un appelant non authentifié porte
   `userId: 'anonymous'`, donc la colonne n'est jamais vide et ma prémisse
   littérale ne décrivait aucun état atteignable. La conclusion — seul un
   inscrit atteint le gestionnaire — tient.
2. **« le REST … l'ont exclu »** — faux de la route REST la plus porteuse de
   contenu. `GET /messages/:messageId` (`routes/messages-reads.ts:286`) juge sur
   `{ userId, isActive: true }` nu : ni bannissement, ni lien. Un banni-mais-actif
   et un inscrit au lien échu y lisent n'importe quel message de la conversation,
   avec ses traductions et ses pièces jointes. **C'est de la dette CONNUE** —
   inventoriée dans `PORTES_MESUREES_NON_INSTRUITES` (#20155) — donc pas une
   découverte, mais la phrase se remplace par la mesure, pas par un absolu.

## Le canal LATÉRAL qui subsiste, écrit plutôt que TU — #21039

Pour un porteur de lien échu : message inexistant ⇒ 404 après **une** lecture ;
message existant dans sa conversation ⇒ 404 après **trois**. Les quatre sorties
404 du gestionnaire portent la chaîne identique et aucun `code`, donc le CORPS
ne distingue rien — mais la **latence** révèle l'existence du message à cette
population. Le banni, lui, est écarté par la première lecture et n'a pas le
canal. Consigné ici et dans **#21039** plutôt que laissé à la prochaine lecture
du doc-comment, qui argumente « 404 et non 403 » sans dire cette limite.

## Gates

`tsc --noEmit` : 0. 67 témoins sur les cinq suites `mentions-*`. La portée
retirée ⇒ 2 rouges ; la loi réduite à `{ isActive, bannedAt: null }` ⇒ 2
rouges ; la porte des liens retirée ⇒ 1 rouge ; la projection retirée ⇒ 1
rouge ; les deux gardes retirées ⇒ 3 rouges.

## Gates

`tsc --noEmit` : 0. 14 témoins sur les deux suites de la route.
