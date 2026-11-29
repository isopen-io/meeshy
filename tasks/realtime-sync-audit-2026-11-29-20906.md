# 2026-11-29 — Les QUATRE morts d'un lien ferment enfin la porte des fichiers (#20906)

**Date** : 2026-11-29 · **Branche** : `claude/exciting-planck-5wcfae` ·
**Issue** : #20906 · **Ouvert par** : l'audit adversarial de #20855

## Le défaut : une loi complète, et un lecteur qui n'en lisait qu'un quart

Le dépôt a **une loi** pour « ce lien admet-il encore ? » — `guestAccessEnd` —
qui juge les quatre morts d'un lien de partage. Les deux résolutions de session
l'appellent, par `loadGuestShareLinkGate`, qui projette les quatre faits.

**`withoutExpiredShareLinks` ne lisait que `expiresAt`.** Elle répondait donc
« admis » dans trois cas où la loi répond « révoqué » :

| mort du lien | qui l'écrit | la loi | cette porte |
|---|---|---|---|
| `isActive: false` (fermeture hôte ou admin) | `routes/admin/share-links.ts`, `shareLinkClosure.ts` | révoqué | **ADMIS** |
| ligne SUPPRIMÉE | `deleteShareLinksRevokingGuests.ts` | révoqué | **ADMIS** |
| révocation DIFFÉRÉE en attente | `closeShareLinkRevokingGuests.ts` | révoqué | **ADMIS** |

Et ses QUATRE consommateurs ne sont pas des détails :

| site | ce qui part |
|---|---|
| `attachmentReadVerdict.ts:126` | **les octets du fichier** |
| `readerSignedDelivery.ts:179` | les adresses SIGNÉES, en temps réel |
| `translationReaders.ts:208` | l'audience par lecteur d'une traduction |
| `conversationAudienceRooms.ts` (`loadAdmittedAudience`) | `message:edited`, `attachment-updated` |

**La fermeture d'un lien est le geste par lequel un hôte RETIRE l'accès**, et
elle ne retirait pas l'accès aux fichiers.

> **Deux lecteurs d'un même fait ne divergent pas par inattention : ils
> divergent parce que l'un a été écrit pour une question plus étroite, et que
> son NOM a figé cette étroitesse.** « Sans les liens ÉCHUS » décrivait
> exactement ce que la fonction faisait — donc personne n'a eu de raison de
> l'ouvrir en se demandant si c'était ce qu'il fallait faire.

## La réparation : la loi du LIEN, extraite de la loi de la SESSION

`shareLinkStillAdmits` (`services/shareLinkReadGate.ts`) juge les quatre morts et
rien d'autre. `guestAccessEnd` en DÉRIVE — il garde par-dessus la question de la
participation (active, jamais bannie) et la distinction `'link-expired'` /
`'revoked'`, parce que ses deux refus n'ont pas le même code machine.

`withoutClosedShareLinks` (le nom suit la loi) projette
`SHARE_LINK_ADMISSION_SELECT` et applique la loi partagée. L'ancien nom survit
comme alias déprécié : un renommage de symbole n'est pas une correction.

**Trois choix de forme, chacun avec sa raison :**

- **La marge d'horloge a DÉMÉNAGÉ** (`GUEST_ADMISSION_CLOCK_MARGIN_MS`,
  `pendingRevocationAdmissionCutoff`) vers le fichier de la loi du lien, et
  `guestAccessEnd` les ré-exporte pour ses deux appelants existants. Sans ce
  déménagement, la loi du lien aurait importé de `guestAccessEnd`, qui importe
  d'elle : un cycle.
- **`joinedAt` ne décide QUE sous une révocation en attente, et il y est
  fail-closed.** Un appelant qui ne le projette pas est donc sûr au cas nominal
  et STRICT dans la fenêtre d'une fermeture — jamais laxiste. Les trois
  projections contrôlées l'ajoutent quand même ; la quatrième
  (`attachmentReadVerdict`) le portait déjà par `HISTORY_FLOOR_PARTICIPANT_SELECT`.
- **Le lien se lit par `guestShareLinkId`**, donc avec le repli
  `anonymousSession.shareLinkId` que les deux autres lecteurs du dépôt
  consultaient déjà. Une ligne qui ne portait que le second était « sans lien »,
  donc admise.

## Le coût

**Zéro requête** quand personne n'est entré par un lien (court-circuit sur
l'ensemble de liens vide), et **une** requête sinon, sur `_id ∈ [liens
dédoublonnés]` : 200 invités d'un même lien coûtent un document. Deux témoins le
gardent — celui du zéro, et celui qui assert la PROJECTION.

## Et TROIS harnais clés sur une projection, en un seul lot

Ajouter `joinedAt` aux projections a fait tomber des témoins dans trois fichiers,
sous trois formes différentes du même pari :

| forme | fichier | ce que le verdict DISAIT |
|---|---|---|
| **ROUTER** vers une table vide | `liveAudienceSharedBound` (`shareLinkId` au lot précédent, `joinedAt` ici) | « zéro lecture d'audience » |
| **FILTRER** les appels comptés | `emitAttachmentUpdated` (×2) | « zéro lecture d'audience » |
| **APPARIER EXACTEMENT** le `select` | `broadcastMessageMutation.queuedSigned` | la panne du plan n'avait plus lieu ⇒ l'enfilage se faisait |

**Et `liveAudienceSharedBound` a perdu DEUX marqueurs en deux lots** — c'est le
motif qui doit alerter, plus que chacune des pertes : un marqueur est un pari
sur ce que personne d'autre ne demandera, et **un seul marqueur instruit vaut
mieux que trois plausibles.** Il n'en garde qu'un, `historyVisibleFrom`, dont
l'appartenance exclusive au plancher d'historique est vérifiable.

> **La troisième forme est la plus fragile** : une égalité exacte casse sur une
> colonne AJOUTÉE autant que retirée. Et les trois cassent dans le sens qui
> inquiète le moins — « rien n'a été lu », « la panne n'a pas eu lieu » — donc on
> cherche dans le code qu'on vient d'écrire.

Le discriminant est désormais `historyVisibleFrom` partout où il s'agit de
distinguer la lecture du PLANCHER : il n'appartient qu'à lui, et aucune lecture
d'audience ne le demande. C'est vérifiable, pas supposé.

## Preuve

| mutation | rouges |
|---|---|
| la loi rendue à l'ÉCHÉANCE seule | **5** nommés (fermeture, suppression, révocation différée, date non projetée, et la convergence) |
| `tsc --noEmit` (passerelle, sans pipe) | **0** |
| `src` (suite complète) | voir le commit — les seuls rouges sont la famille documentée des binaires absents |

Le témoin de CONVERGENCE est celui qui compte le plus : il compare, pour chaque
mort, le verdict de la porte des fichiers à celui de la session. Sans lui, les
deux pouvaient re-divergier sans que rien ne rougisse — et c'est exactement ce
qui s'est passé pendant toute la vie de `guestAccessEnd`.

## Un témoin GELAIT le défaut, et son TITRE le disait

`fileReaderAdmission.test.ts` portait : « écarte un invité dont le lien est
échu, **garde celui dont le lien vit ou a disparu** ». Une ligne de lien
supprimée n'était dans aucun ensemble d'« échus », donc elle admettait — alors
que toute suppression de lien RÉVOQUE ses invités (#10492) et que la loi des
sessions le dit depuis toujours.

> **Un titre de témoin qui énumère ce qu'il GARDE est une affirmation comme une
> autre.** Celle-ci était fausse, et elle a tenu parce qu'elle décrivait
> fidèlement le code — la même raison que le nom `withoutExpiredShareLinks`.
> Deux fois dans le même lot, un énoncé EXACT sur l'implémentation a protégé
> l'étroitesse de cette implémentation.

## Ce que le lot NE ferme pas, et c'est écrit

- **#20896 garde la question de produit** : un invité **INSCRIT** entré par lien
  n'est révoqué par AUCUN chemin actif (`revokeShareLinkGuests` ne vise que les
  anonymes, `guestLinkWatch` n'arme son minuteur que sur la branche anonyme).
  Ce lot ferme les PORTES qu'il franchit ; il ne décide pas s'il faut le
  déconnecter.
- **#20897** — `mention:created` et l'aperçu de `conversation:updated` ne
  passent par aucune de ces portes.

---

# Addendum — l'audit adversarial a rendu BLOQUANT, et il avait raison sur quatre points

Lot d'accès ⇒ audit obligatoire avant fusion. Verdict : **BLOQUANT**, six
constats dont deux critiques. Les quatre premiers sont corrigés dans ce lot ;
les deux derniers deviennent des issues. **Tout ce qui suit a été vérifié dans
la source avant d'être traité** — aucun constat n'a été appliqué sur la foi du
rapport.

## C1 — le repli de session était un NO-OP sur trois des quatre sites

Ce journal affirmait que le lien se lisait « avec le repli
`anonymousSession.shareLinkId` ». **Mesuré faux.** Aucune des trois projections
élargies ne demandait `anonymousSession` :

| site | ce que le `select` demandait |
|---|---|
| `conversationAudienceRooms.ts` (`ADMITTED_TARGET_SELECT`) | `id, userId, shareLinkId, joinedAt` |
| `readerSignedDelivery.ts` | idem |
| `translationReaders.ts` | idem |
| `attachmentReadVerdict.ts` | le seul complet, par `HISTORY_FLOOR_PARTICIPANT_SELECT` |

Un champ non projeté vaut `undefined` : le repli ne se déclenchait JAMAIS, la
ligne était « sans lien », donc **admise inconditionnellement — les quatre morts
comprises**. La forme vit en production : `historyFloor.ts` la documente (lignes
migrées par `migrate-to-participant-model.ts`, qui n'écrit QUE la copie) et
`ExpiredShareLinksCleanupService.shareLinkIdsHeldByActiveGuests` la PAGINE
explicitement.

> **Une projection qu'une porte EXIGE ne se recopie pas chez ses appelants : elle
> est exportée PAR la porte, et son TYPE la rend obligatoire.**
> `LINKED_READER_SELECT` + `LinkedReaderRow` aux champs REQUIS. Mesuré : retirer
> `type` du `select` de `readerSignedDelivery` rend désormais
> `TS2345 — Property 'type' is missing`.

## C2 — la loi était fail-OPEN pour trois de ses quatre colonnes

`ShareLinkAdmissionFacts` déclarait les quatre faits OPTIONNELS. Mesuré :
`shareLinkStillAdmits({ expiresAt: null }, …)` **admettait** un lien fermé — un
appelant qui sous-projetait retombait en silence sur « la date seule », le
défaut même que ce lot répare, sans erreur de compilation ni témoin. Les trois
faits sont désormais REQUIS, la ligne absente étant une forme à part
(`MISSING_SHARE_LINK`), de sorte que le compilateur refuse une ligne partielle.

Le harnais conservé `fileReaderAdmission.test.ts` servait des liens
`{ id, expiresAt }` **sans `isActive`** : il traversait la loi neuve exactement
comme l'ancienne. Son double rend les quatre colonnes.

## C3 — les projections élargies n'avaient AUCUN témoin, et trois choses ont manqué ensemble

Mutation mesurée par l'audit : retirer `joinedAt` d'`ADMITTED_TARGET_SELECT` ⇒
`tsc` muet, 284 suites, **aucun témoin ne tombe**. Idem sur
`translationReaders`. Les trois causes, et elles sont distinctes :

1. **le type ne suivait pas la projection** — `AdmittedRoomTarget` ne déclarait
   que `shareLinkId` ;
2. **le double partagé `liveParticipantTable` est AVEUGLE au `select`** : il rend
   la ligne entière quoi que la production projette. *Un tel double ne peut, PAR
   CONSTRUCTION, pas voir une projection manquante.* Il reçoit un mode
   `projectRows`, et le renversement du DÉFAUT est #20917 — avec le compte de ce
   qui tombe, qui est une mesure à part ;
3. **aucun témoin de site** — `admittedAudience.sessionOnlyLink-20906.test.ts`
   les pose, double en mode projetant.

## C5 — le lot expulsait la population que personne n'avait décidé d'expulser

Le constat le plus intéressant, parce que le lot se croyait neutre là-dessus :
il écrivait « ce lot ferme les PORTES qu'il franchit ; il ne décide pas s'il
faut le déconnecter ». **Il décidait davantage.**

`withoutClosedShareLinks` ne regardait ni `type` ni `userId`. Or un lien admet
DEUX populations : les invités **ANONYMES**, que `revokeShareLinkGuests`
révoque — `shareLinkActiveGuestsWhere` porte `type: 'anonymous'`, vérifié — et
les **INSCRITS**, que `link-admission.ts` appelle « un membre à part entière » et
que RIEN ne révoque (#20896). Pour l'anonyme, les trois morts neuves n'ajoutent
qu'un fail-closed sur une révocation manquée. **Les trois morts neuves ne
frappaient donc, en pratique, que les inscrits**, et le prix n'est pas une
remise différée :

| canal | effet pour l'inscrit exclu |
|---|---|
| `message:edited`, `attachment-updated` | plus rien |
| file hors ligne | `excludedQueueKeys` ⇒ `continue` ⇒ **aucune entrée créée**, donc jamais remise |
| adresses signées, octets | `403` |
| `GET …/messages` | **continue de lui servir le fil** (C4) |

…et la suppression de ligne n'est pas marginale : `cleanupExpiredData.ts`
supprime la ligne de tout lien échu après révocation de ses invités anonymes, et
`deleteShareLinksRevokingGuests` supprime les liens d'un compte purgé. Purger un
compte expulsait donc du temps réel chaque inscrit entré par ses liens.

**Correction** : l'ÉCHÉANCE se juge AVANT la population (elle fermait déjà les
deux avant ce lot — rétrocompatibilité), les trois autres morts APRÈS, et pour
l'anonyme seul. Cinq témoins le gèlent, dont celui de l'ordre des deux tests.
Le sort de l'inscrit reste #20896, décision produit.

> **Un lot qui resserre une porte doit nommer QUI elle ferme, pas seulement
> QUOI.** « Les quatre morts d'un lien » est une propriété du LIEN ; l'effet est
> sur des PERSONNES, et les deux populations derrière ce lien n'ont ni le même
> chemin de révocation ni le même recours. Le lot a instruit la loi et pas sa
> portée.

## Ce qui sort en issues plutôt qu'en code

- **C4 — « site unique » était faux.** Six portes jugent encore sur la seule
  échéance, dont trois **dans le fichier de la loi** : `messages-list.ts`,
  `messageReadAccess.readingLawOf`, `readerShareLinkHasExpired` (recherche,
  épinglés, fil de réponses, stats), `loadExpiredShareLinkConversationIds`
  (favoris), `captureNoticeVisibility`. Pour l'invité ANONYME elles ne s'ouvrent
  pas — `middleware/auth.ts` interroge `guestAccessEnd` sur les quatre morts à
  chaque requête ; l'exposition est bornée aux inscrits entrés par lien. Les
  affirmations « site unique » et « enfin » sont retirées de ce lot. Issue :
  **#20916**.
- **C6 — l'éventail PUSH ne franchit aucune de ces portes** :
  `messageNotificationFanOut.ts` lit `{ ...PARTICIPATION_VIVANTE, type: 'user' }`
  et aucun lien. Pour le lecteur exclu : pas de socket, pas d'octets, pas
  d'entrée de file… et **une bannière d'écran verrouillé avec le texte**. Nommé
  dans **#20897**, qui énumérait les canaux restants sans celui-là.
- **`readerSignedTargets` lit ses participants SANS `take`** — une lecture NUE
  au sens de #4165, trouvée parce que le double partagé la refuse. Issue :
  **#20918**.

## Ce que l'audit n'a PAS trouvé, et qui vaut d'être écrit

- **Aucune cinquième mort.** `ConversationShareLink` relu colonne par colonne :
  `maxUses`, `currentUses`, `maxConcurrentUsers`, `maxUniqueSessions`,
  `allowedIpRanges`, `allowedCountries`, `require*`, `allowedLanguages` se jugent
  tous à l'ADMISSION (`linkAdmission.ts`) et nulle part ailleurs ;
  `allowViewHistory` est un PLANCHER, pas une porte ; il n'y a pas de `deletedAt`
  sur le modèle, la suppression EST l'absence de ligne.
- **Aucune divergence de verdict** entre `guestAccessEnd` et la loi, ligne à
  ligne, y compris `linkMissing`, `joinedAt` nul et la marge de 10 s.
- **Aucun témoin existant affaibli** pour faire passer le lot. Le passage de
  `joinedAt` à `historyVisibleFrom` comme discriminant garde la même force de
  preuve (`historyVisibleFrom` n'est demandé que par le plancher, vérifié), et la
  réécriture du titre de `fileReaderAdmission.test.ts` est un renforcement.

---

# Second addendum — le lot est SUPPLANTÉ par #20909, et il ne reste que son COMPLÉMENT

Pendant que ce lot passait son audit adversarial et sa CI, **une autre session a
livré la même loi** : #20909, « un lien de partage meurt de QUATRE façons, et la
porte des audiences les lit toutes », fusionnée dans `dev` à `a43304f89`, qui
ferme #20896.

Ce n'est pas une collision de fichiers à arbitrer : c'est le même défaut,
instruit deux fois. La règle du dépôt tranche sans négociation — **ce qui est sur
`dev` est gardé** (directive 2026-11-15), et un fichier de `dev` ne se remplace
jamais par la version entière d'une branche. Le lot s'y est donc plié : `dev`
gagne sur `shareLinkReadGate.ts`, `fileReaderAdmission.ts`, `guestAccessEnd.ts`,
`attachmentReadVerdict.ts` et leurs témoins.

## Ce que #20909 fait MIEUX, et il faut le dire

| question | ce lot | #20909 |
|---|---|---|
| la population | discriminée par `Participant.type` | **`userId` REQUIS par le type** — la même technique, appliquée au bon champ, donc le compilateur refuse un appelant qui ne sait pas à qui il parle |
| une date d'admission non lue | fail-closed implicite | **un type SOMME** (`AdmissionDate`) : la loi s'ABSTIENT sur cette seule mort, les trois autres tranchant sans date |
| la cause du refus | un booléen | **`ShareLinkDeath`** nommé — « la cause et le verdict ne sont pas le même fait » |
| les écrivains de la fermeture | non relevés | **huit sites relevés**, dont trois ferment un lien sans aucune révocation ni marque, ce qui rend la divergence NON BORNÉE dans le temps |

Les deux lots ont par ailleurs conclu la MÊME chose sur la population, sans se
lire : #20909 écrit « elle ne dit pas À QUI l'appliquer […] c'est #20896 (2), et
elle n'est pas tranchée ici ». C'est, mot pour mot, le constat C5 de l'audit de
ce lot.

## Ce qui RESTE, parce que c'est mesuré

**Une dégradation documentée n'est pas une dégradation choisie.** Le contrat de
#20909 déclare `anonymousSession` OPTIONNEL avec sa conséquence écrite :
« absent, seule la colonne décide — exactement comme avant ce lot ». La phrase
est juste. Elle ne dit pas **chez qui** la colonne manque — et les TROIS lectures
d'audience étaient précisément dans ce cas :

```
const ADMITTED_TARGET_SELECT = { id: true, userId: true, shareLinkId: true }   // #20909
```

Donc, sur `dev`, un porteur SANS COMPTE dont l'id de lien ne vit que sur sa
session reste « sans lien » dans les audiences : **admis, les quatre morts
comprises**, y compris un lien FERMÉ. La forme vit en production —
`historyFloor.ts` la documente (lignes migrées par
`migrate-to-participant-model.ts`, qui n'écrit QUE la copie) et
`ExpiredShareLinksCleanupService.shareLinkIdsHeldByActiveGuests` la PAGINE.

Le complément est donc :

1. **`LINKED_READER_SELECT` exporté PAR la porte** (`shareLinkId`, `joinedAt`,
   `anonymousSession.shareLinkId`), copié par les trois lectures d'audience —
   la projection d'une porte ne se retape pas chez ses appelants ;
2. **le mode `projectRows` du double PARTAGÉ**, qui applique le `select`
   **relations imbriquées comprises** ;
3. **trois témoins de site**, qui tombent sous la mutation « la projection perd
   le repli ».

### Pourquoi les témoins de #20909 ne pouvaient pas le voir

Son `admittedAudienceProjectionApplied.test.ts` monte un double qui APPLIQUE la
projection — exactement la bonne idée, et le lot la justifie par la leçon de
#20855. Mais il filtre les clés **PLATES** :

```ts
Object.fromEntries(Object.entries(row).filter(([key]) => select?.[key] === true))
```

Une relation (`anonymousSession: { select: { … } }`) n'a pas la valeur `true` :
elle est donc TOUJOURS retirée de la ligne rendue, quelle que soit la
projection. **Un double qui ne sait pas exprimer une relation ne peut ni la
projeter ni en attraper l'absence** — six témoins verts au-dessus d'un repli
mort.

> C'est la leçon C3 de l'audit de ce lot, d'un cran plus fin : un double aveugle
> au `select` ne voit aucune projection manquante ; un double qui l'applique à
> plat n'en voit que la MOITIÉ, et la moitié qu'il ne voit pas est précisément
> celle qui porte les replis.

Mesuré : mutation « la projection perd `anonymousSession` » ⇒ **2 de mes 3
témoins tombent, les 6 de #20909 restent verts.**

## Ce que #20906 devient

**Fermé comme SUPPLANTÉ par #20909**, son complément livré ici. Les trois issues
que son audit a ouvertes restent valides et ne dépendent pas de lui : #20916 (six
portes de lecture sur la seule échéance), #20917 (le double partagé aveugle au
`select`, dix suites à remesurer), #20918 (`readerSignedTargets` sans `take`).
#20896 est fermée par #20909 sur sa partie (1) ; sa partie (2) — le sort de
l'inscrit entré par lien — reste la décision produit, et #20909 l'écrit comme
telle.

## Le cliquet des tests non chargés a attrapé un `TS2554` que la suite ne voyait pas

Le seul rouge réel de la CI du complément : `tsc-never-loaded-tests-ratchet`,
**77 contre un plafond de 76**. Un diagnostic, dans mon propre témoin :

```
src/socketio/__tests__/admittedAudience.sessionOnlyLink-20906.test.ts(92,7):
  error TS2554: Expected 0 arguments, but got 1.
```

`findMany: jest.fn(async () => […])` déclare un double à ZÉRO argument ;
`toHaveBeenCalledWith({ where: … })` en passe un. **La suite était VERTE** — en
local comme sur les deux autres tranches de la CI — parce que `ts-jest` ne
compile que ce qu'une suite CHARGE et que le `tsc` du cliquet compile le PROJET
entier. Le rouge est donc tombé à deux jobs de distance de sa cause.

> **Un double qui ne déclare pas ses arguments rend toute assertion sur l'APPEL
> indémontrable au compilateur, sans rien casser à l'exécution.** Le cliquet de
> dette de types est, ici, la seule garde qui le voit — et ce qu'il mesure n'est
> pas de la dette : c'est un témoin qui assert sur un appel que son double dit
> ne jamais recevoir.

Réparé à la source (le double déclare `{ where, select }`), pas en montant le
plafond. Remesuré : **76**, le plafond exact.
