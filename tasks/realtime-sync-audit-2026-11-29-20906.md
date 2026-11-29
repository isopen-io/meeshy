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
