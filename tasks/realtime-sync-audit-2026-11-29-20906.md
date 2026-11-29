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
