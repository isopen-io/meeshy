## #20969 — la porte qui sert le TEXTE d'une mention jugeait sous `isActive` NU

**Date** : 2026-11-29 · **Branche** : `claude/exciting-planck-aot3lf` ·
**Issue** : #20969 (constat C2 de l'audit adversarial de #20897)

### Le défaut

`GET /mentions/me` sert `Message.content` du message qui nomme le lecteur. Sa
seule admission était, dans `MentionService.getRecentMentionsForUser`, une
clause imbriquée `participants: { some: { userId, isActive: true } }` —
`isActive` **NU** : ni plancher d'historique, ni `bannedAt`, ni admission par le
lien de partage.

Elle était donc **strictement plus ouverte que les six portes de #20916**, qui
jugent au moins l'échéance du lien — et c'est elle qui sert le texte.

| lecteur | ce que les autres portes lui opposent |
|---|---|
| **lien de partage ÉCHU** | `GET …/messages` le refuse par cette exacte loi ; #20947 et #20966 lui ont fermé les quatre canaux push |
| **sous PLANCHER**, nommé par une ÉDITION | ce que le cycle 123 bis et #20100 bis ont fermé sur la bannière |
| **actif-et-BANNI** | exclu de `conversation:<id>`, du REST et des trois éventails (#20100) |

### Comment il a été trouvé, et la leçon de méthode

#20897 justifiait de garder la REMISE plutôt que la MENTIONNABILITÉ en écrivant
« vérifié, aucune route ne sert une ligne de mention avec du texte ». **Vrai de
`src/routes/` ; faux du SERVICE qui alimente la route.**

> **Chercher un lecteur par le répertoire où on s'attend à le trouver mesure la
> popularité d'un chemin, pas une propriété.** C'est la forme du cycle 107, et
> l'audit de #20906 (C4) l'avait déjà payée sur la même famille.

Et **la sœur du même fichier est gardée, elle** :
`GET /mentions/messages/:messageId` applique `loadReaderHistoryFloor` — et ne
sert que la LISTE des nommés, pas le texte. **La route qui sert le TEXTE était la
seule des deux sans plancher.** C'est l'asymétrie qui doit alerter : on garde ce
qu'on vient d'instruire, pas ce qui porte le secret.

### La réparation, sur une lecture qui a déjà lieu

La route lisait déjà une participation par conversation, pour les clés de la
coupure éphémère. Elle est désormais aussi la PORTE : clause
`PARTICIPATION_VIVANTE`, projection `HISTORY_FLOOR_PARTICIPANT_SELECT`,
`withoutDeadShareLinks` (la loi partagée) et `loadHistoryFloorsFor` pour le
plancher par conversation. **Fail-closed** : une conversation dont le lecteur n'a
aucune ligne admise ne sert rien — lue dans l'autre sens, « pas de ligne »
voudrait dire « rien ne s'oppose », donc servirait PLUS.

La clause du SERVICE passe aussi à la loi : elle ferme le bannissement à la
SOURCE, et les deux ne se subsument pas — l'une borne les LIGNES lues, l'autre
ce que la page SERT.

### Preuve : le ROUGE d'abord

Les 7 témoins écrits AVANT le correctif : **3 verts** (nominal, message d'après
l'arrivée, liste vide) et **4 ROUGES** nommant le défaut. Le défaut est donc
**mesuré**, pas déduit.

---

## Addendum — l'audit adversarial a rendu NON BLOQUANT, et il avait raison sur trois points

Lot de contrôle d'accès ⇒ audit obligatoire (#9228). Verdict **NON BLOQUANT** :
la logique n'a pas pu être cassée sur le chemin qu'elle ferme. **Ce qui était
faux est la PREUVE.** Tout a été re-mesuré avant d'être traité.

### C1 — la moitié « BANNISSEMENT » n'avait AUCUN témoin

Mutation rejouée par moi :

| mutation | avant correction |
|---|---|
| la clause de la ROUTE revient à `isActive` nu | **2 suites / 27 témoins VERTS** |
| la clause du SERVICE revient à `isActive` nu | **17 suites / 268 témoins VERTS** |

Et le témoin qui PRÉTENDAIT couvrir le cas — « ne sert RIEN d'une conversation
où le lecteur n'a aucune participation admise » — **passait pour une raison
étrangère** : son double de `participant.findMany` ignorait entièrement le
`where`, et la fixture FABRIQUAIT l'absence de ligne. Il prouvait la POLARITÉ du
fail-closed, pas que la clause écarte un banni. Son doc-comment, lui, AFFIRMAIT
le mécanisme.

> **Une garde ANNONCÉE par un doc-comment n'est pas une garde**, et un double qui
> contourne la clause qu'il prétend exercer la rend indémontrable. C'est la forme
> du constat C4 de l'audit de #20897 — « un témoin de la loi et un témoin de la
> fonction ne disent rien du câblage » — déplacée sur la CLAUSE.

**Réparé** : le double **ÉVALUE** désormais le `where` reçu
(`matchesMongoWhere`, le patron du dépôt), la fixture porte une vraie ligne
`isActive: true, bannedAt ≠ null`, et deux témoins de REQUÊTE lisent la loi
depuis la **constante importée** — un sur la route, un sur le service, ce dernier
étant le **seul du dépôt** à asserter le `where` de `getRecentMentionsForUser`.

Remesuré : les trois mutations tombent, chacune par son témoin.

### C2 — aucun cliquet ne voit ces deux clauses, et c'est structurel

Les trois cliquets de la famille restent verts sous les deux mutations, pour des
raisons déjà écrites dans le dépôt :

- le cliquet des audiences écarte toute clause qui **NOMME** une personne
  (`namesAParticularMember`), et les deux clauses portent `userId` ;
- le cliquet des portes à clé d'appelant n'instrumente que
  `participant.findFirst|findUnique` et **écarte `findMany`** — son propre
  doc-comment mesure la lacune : « 44 sites, dont 41 nus ».

`routes/mentions.ts` est l'un de ces 41, et il ne figure dans **aucun** des
quatre inventaires. **Ce lot est donc la preuve vivante que #20260 n'est pas une
dette documentaire** : c'est la lacune par laquelle ce défaut a vécu jusqu'à
l'audit de #20897. Rattaché à **#20260** ; la réparation du cliquet n'appartient
pas à ce lot.

### C3 — la projection du LIEN est obtenue par RECOUVREMENT, et le spread naïf serait une RÉGRESSION

Le site projette `HISTORY_FLOOR_PARTICIPANT_SELECT`, qui **recouvre** les
colonnes que `withoutDeadShareLinks` exige — mais il ne spread pas
`LINKED_READER_SELECT`, que la porte EXPORTE précisément pour ça (#20906-C1).

Mesuré par l'audit : une recopie à la main sans `anonymousSession` laissait les
**7 témoins VERTS** et ne rendait qu'un `TS6133` d'import inutilisé. On retombe
alors exactement dans #20906-C1 — « sans lien » (admis, les quatre morts
comprises) **et** « sans plancher » (tout l'historique) : **les deux lois
perdues d'un coup**, et les deux champs étant OPTIONNELS dans
`ShareLinkBoundParticipant`, le compilateur ne dit rien.

**Et le remède évident est un piège** : `{ ...HISTORY_FLOOR_PARTICIPANT_SELECT,
...LINKED_READER_SELECT }` écrase `anonymousSession` et **supprime `rights`**,
donc le rang du plancher qui lit `anonymousSession.rights.canViewHistory`. Le
correctif retenu est donc le **témoin** qui gèle le recouvrement
(`anonymousSession.select.shareLinkId` ET `.rights`), pas un spread de plus.

> **Un recouvrement n'est pas une dépendance déclarée.** Quand une projection
> satisfait une loi par accident, c'est un témoin qui doit le dire — sinon le
> prochain « nettoyage » la perd, et dans le sens qui ouvre.

### C4 — « c'est une projection, pas une requête » était FAUX d'un champ

`permissions` et `anonymousSession` sont des types COMPOSITES, donc gratuits sur
un document déjà lu. **`user` est une RELATION** (`User? @relation`), et le
connecteur MongoDB de Prisma ne joint pas nativement : il ouvre une seconde
lecture, bornée par la page. Le cas nominal coûte donc **une requête de plus**,
pas zéro.

Corrigé dans le commentaire du site et dans la prose du lot. **Un COÛT est une
affirmation comme un compte** — et la colonne est nécessaire (le plancher lit le
rôle plateforme, #3892/#11217).

### C5 — le témoin du plancher n'exerce que le rang `historyVisibleFrom`

La fixture porte une date d'octroi, donc la descente tranche avant d'avoir à lire
le lien : le chemin le plus FRÉQUENT en production — un lien qui REFUSE
l'historique — n'est pas exercé. **Écrit dans le doc du témoin plutôt que corrigé
en silence** : un témoin dont la limite n'est pas écrite se lit comme une garde
complète.

### Ce que l'audit a mesuré VRAI

Douze points tenus, dont ceux qui portaient le risque : **l'inégalité du
plancher** (`>= floor` est le complément exact de l'idiome `< floor`, mesuré sur
7 sites), **l'alignement par index** de `loadHistoryFloorsFor`, **l'exactitude de
`take`** (une seule ligne par conversation pour un inscrit, prouvée par
`@@unique` et par le relevé des écrivains de `sessionTokenHash`), **l'absence de
régression de produit** (le cas `directory` sans ligne était déjà exclu AVANT le
lot), **le retrait ENTIER** d'une mention écartée (ni total, ni pagination, ni
compteur ne la révèlent), **les bornes** (aucune lecture non bornée ; 0 requête
de lien au cas nominal), **la coupure éphémère intacte** (#16583, #18556), et
**la rétrocompatibilité** (#9223 : aucun champ retiré, aucune route touchée, une
liste plus courte pour trois populations — le but).

### Ce qui n'a PAS été vérifié

Aucune exécution contre MongoDB : tous les verdicts de requête sont lus sur le
schéma et les témoins. **La population réelle de lignes actives-et-bannies n'est
pas mesurée** — le dépôt le dit lui-même, la migration n'a été exécutée nulle
part. L'impact est un risque instruit, pas un incident constaté. Ni recette
staging, ni vérification client de ce que devient une liste raccourcie.

### Les suivis

**#20998** — `GET /notifications` sert le texte dérivé d'un message sous AUCUNE
clause de participation, et **rien ne purge le stock** au bannissement (mesuré :
aucun `deleteMany`/`updateMany` dans les deux sites de bannissement). C'est la
porte VOISINE, strictement plus ouverte, trouvée par la même phrase qui a motivé
ce lot. · **#20999** — le masquage PERSONNEL, décision produit. ·
**#20260** — le cliquet qui n'a pas vu ce défaut (C2).
