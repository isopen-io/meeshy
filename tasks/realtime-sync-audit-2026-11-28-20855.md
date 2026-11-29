# 2026-11-28 — La porte des LIENS entre dans l'audience de l'édition (#20855)

**Date** : 2026-11-28 · **Branche** : `claude/exciting-planck-5wcfae` ·
**Issue** : #20855 · **Ouvert par** : l'audit adversarial de #20824

## Le défaut, et l'endroit exact où il vit

`translationReaders` rend `kind: 'room'` **avant** d'interroger la porte des
liens : `withoutExpiredShareLinks` ne tourne que sur sa branche par lecteur.
Sous `kind: 'room'`, l'ensemble des exclusions est donc VIDE — et un invité dont
le lien vient d'échoir est encore **vivant** au sens de
`PARTICIPATION_VIVANTE` (`isActive: true`, `bannedAt` nul), donc il entre dans
toute audience composée sur cette loi.

## L'issue prescrivait la source, et la source n'était pas là

Elle demandait de faire interroger la porte par la branche `kind: 'room'`, « car
le même écart vaut de `message:translation` et d'`emitAttachmentUpdated`, qui
lisent la même loi ». **Mesuré : non.** Les TROIS consommateurs de `kind: 'room'`
émettent vers `conversation:<id>` SEULE :

| consommateur | ce que fait `kind: 'room'` |
|---|---|
| `deliverTextTranslation:176` | `io.to(roomName).emit(...)` |
| `shared-translations.ts:582` | `io.to(ROOMS.conversation(id)).emit(...)` |
| `messageReadership` (avant #20824) | idem |

Un invité qui a quitté l'écran a quitté cette room ; il ne recevait rien. **C'est
#20824, en adressant les rooms PERSONNELLES, qui a rendu la question nôtre** —
donc l'endroit juste n'est pas la loi de LECTORAT (« qui a le droit de lire »)
mais la loi d'AUDIENCE (« à qui compose-t-on l'adresse »).

> **« Fixer à la source » suppose qu'on sache de quelle source il s'agit.** Deux
> lois se touchent ici : `translationReaders` dit qui PEUT lire,
> `loadLiveAudience` dit qui on ADRESSE, et l'invité au lien échu tombait entre
> les deux. Corriger la première aurait ajouté un scan complet de participants
> **sur le chemin nominal de toute traduction** — pour un défaut qui n'existe
> que sur l'édition. La prescription était la bonne intention au mauvais étage.

## L'audit adversarial a rendu BLOQUANT, et sur le point qui décide

La première rédaction ne retirait que la room **PERSONNELLE** de l'invité. Or
`conversationAudienceRooms` amorce TOUJOURS l'adresse avec
`ROOMS.conversation(id)`, et la jonction de cette room ne regarde pas les liens.
**Un invité au lien échu qui avait le FIL OUVERT recevait donc le texte
exactement comme avant** — c'est-à-dire dans le cas le PLUS probable des deux,
celui où une échéance tombe pendant la lecture. Le lot ne fermait que l'invité
connecté qui avait quitté l'écran.

Et la même charge a une **troisième sortie** que les rooms ne gardent pas : la
file hors ligne, dont l'entrée vit 48 h et dont le drain ne relit que
l'activité, le bannissement et le plancher — jamais les liens.

> **Le mécanisme juste était écrit dix lignes au-dessus, dans le fichier que le
> lot modifiait** : « `readership` exclut par NOM DE ROOM, donc la room
> personnelle d'un lecteur bloqué sort de la MÊME diffusion ». Rétrécir une
> LISTE et EXCLURE une clé ne sont pas la même opération, et seule la seconde
> atteint une room qu'on n'a pas composée. J'avais cité le mécanisme pour
> justifier que l'élargissement était sûr, sans voir qu'il était aussi
> l'instrument du rétrécissement.

`loadAdmittedAudience` rend donc l'audience admise **ET SON COMPLÉMENT**
(`excludedKeys`), et `editedAudienceRooms` en fait l'union avec le lectorat :
une seule valeur ferme les TROIS sorties, dans la forme que les deux mécanismes
existants consomment déjà (`blocked` ⇒ `except`, `excludedQueueKeys`).

**Et l'union vit dans la LOI, pas aux trois sites.** La première réparation la
recopiait trois fois — exactement ce que ce module existe pour empêcher, et le
gate de taille l'a dit en refusant la troisième copie.

L'audit a aussi invalidé la prémisse du lot — « aucun consommateur de
`kind: 'room'` ne compose d'adresse personnelle » — en trouvant **deux** canaux
qui le font avec du texte (`mention:created` et l'aperçu de
`conversation:updated`). Le troisième qu'il nommait, `emitAttachmentUpdated`,
est migré dans ce lot : il transporte plus qu'une édition (transcription Whisper
entière, traductions, adresse du fichier) et il savait déjà qu'il fallait
`except()` — « retirer leur room PERSONNELLE ne suffit pas » est écrit chez lui.
Les deux autres sont #20897.

## La réparation : une seconde loi d'audience, nommée

`loadAdmittedAudience` (`socketio/conversationAudienceRooms.ts`) rend l'audience
VIVANTE **et admise** : une colonne de plus (`shareLinkId`) sur un scan qui
tourne déjà, puis `withoutExpiredShareLinks` — la porte que la route des
fichiers et leur remise temps réel jugent déjà.

**Deux fonctions, pas une option**, et c'est l'arbitrage du lot :

| loi | la question | qui la demande |
|---|---|---|
| `loadLiveAudience` | « qui est MEMBRE ? » | la jonction de room, la file hors ligne |
| `loadAdmittedAudience` | « à qui a-t-on le droit de SERVIR ? » | une émission qui porte du TEXTE |

Une option à défaut LARGE laisserait le défaut gagner par omission ; à défaut
ÉTROIT elle changerait en silence ce que « l'audience » signifie pour une
douzaine d'émetteurs. Deux noms portent deux phrases, et le site d'appel choisit
en les lisant.

## Le coût, mesuré et gardé par un témoin

**Zéro requête** quand aucun participant n'est entré par un lien :
`withoutExpiredShareLinks` court-circuite sur un ensemble de liens vide, soit la
forme d'une conversation entre comptes. Le cas qui paie une lecture est
exactement celui qui en a besoin.

Un témoin le GARDE (`ne lit AUCUN lien quand aucun participant n'en porte`) —
sans quoi la garde pourrait devenir une requête par édition sans que rien ne le
dise.

## FAIL-CLOSED, et il est hérité

Une lecture de liens qui tombe retire **TOUS** les invités de lien, pas aucun :
c'est la posture de `withoutExpiredShareLinks`. L'audience n'est pas pour autant
`complete: false` — la TRONCATURE du scan est une autre question, et c'est elle
que ce verdict porte. Les membres inscrits, qui ne dépendent d'aucun lien,
restent servis.

## Et une COLLISION, résolue comme la directive l'ordonne

Pendant que ce lot tournait, une autre session a livré **#20868** dans `dev` :
la même narrowing, le même `loadAdmittedAudience`, la même porte. La fusion de
`dev` a donc rendu un conflit sur `editedAudienceRooms.ts`.

**La correction de `dev` a été gardée, et ce lot s'y est adapté** (directive
porteur du 2026-11-15) : sa signature (`options` portant `now`), son nom
`AdmittedRoomTarget`, son doc-comment de coût, et son fichier de témoins. Ce
lot n'ajoute par-dessus que ce que `dev` n'a pas :

- le **COMPLÉMENT** (`excludedKeys` / `blocked`) — #20868 porte exactement le
  défaut que l'audit a mesuré, c'est-à-dire la narrowing sans l'exclusion ;
- l'**union dans la loi**, consommée par les trois transports ;
- la migration d'**`emitAttachmentUpdated`** ;
- les deux corrections de HARNAIS (le routage sur `shareLinkId`, la projection
  appliquée).

Les six témoins de #20868 lisaient une adresse NUE ; ils lisent `.rooms`, et un
septième exerce l'autre moitié. Leurs assertions sont inchangées.

> **Deux sessions ont trouvé le même défaut le même jour, et une seule a vu
> qu'il avait trois sorties.** La différence n'est pas l'attention : c'est
> l'audit adversarial. Le lot qui a fusionné le premier n'en a pas eu, et son
> correctif est resté sur la moitié visible — celle que le symptôme raconte.

## Preuve

| mutation | rouges |
|---|---|
| `loadAdmittedAudience` rendue à `loadLiveAudience` | **4** |
| le COMPLÉMENT n'est plus rendu (`excludedKeys` vidé) | **2** (0 avant l'audit) |
| l'union retirée de la loi (`blocked: readerBlocked`) | **2** (0 avant l'audit) |
| **la PROJECTION perd `shareLinkId`** | **4** — et 0 avant que le double n'APPLIQUE le `select` |
| `tsc --noEmit` (passerelle, sans pipe) | **0** |
| `src/socketio` + `src/__tests__/unit/socketio` + `src/routes/conversations` | **327 suites, 4 416 verts** |
| les trois gates de taille | **verts** (et celui de la passerelle a refusé la troisième copie de l'union) |

**Trois mutations étaient VERTES avant l'audit**, et la quatrième l'était pour
une raison de HARNAIS : le double d'audience partagé est aveugle au `select`,
donc retirer la projection laissait tout vert pendant qu'en production Prisma ne
rendrait pas la colonne. Le double l'APPLIQUE désormais dans ce fichier.

> **Un témoin de PROJECTION ne s'écrit pas en assertant la requête.** La forme
> évidente — « un `select` porte `shareLinkId` » — est satisfaite par la lecture
> du PLAN signé, qui projette la même colonne pour une autre raison : elle
> mesurerait la POPULARITÉ d'une colonne, pas la propriété du lot. C'est la
> leçon du cycle 107, rencontrée dans le témoin écrit pour l'éviter. La forme
> qui marche est de faire APPLIQUER la projection au double, et de laisser les
> témoins de comportement tomber.

Et un défaut de harnais symétrique a coûté quatre rouges ailleurs :
`liveAudienceSharedBound.test.ts` ROUTAIT vers une table vide toute lecture dont
le `select` porte `shareLinkId`, parce qu'avant ce lot seule une lecture de
lectorat le projetait. **Un double qui ROUTE sur une projection parie que
personne d'autre ne la demandera**, et le pari se perd dans le sens qui inquiète
le moins : « zéro lecture d'audience ».

## Ce que le lot laisse ouvert, nommé

- **#20897 — `mention:created` et l'aperçu de `conversation:updated`** portent
  le texte vers une room PERSONNELLE sans interroger la porte. Deux charges
  différentes, avec leur propre composition d'audience ; la mention pose en plus
  une question de placement (un mentionné est nommé par son `User.id`, pas par
  une participation — la loi juste est peut-être « un non-admis n'est pas
  mentionnable »).
- **#20896 — un INSCRIT entré par lien n'est jamais révoqué** quand le lien est
  fermé, supprimé ou en révocation différée : `withoutExpiredShareLinks` ne lit
  que `expiresAt`, et `revokeShareLinkGuests` ne vise que les anonymes. La borne
  « ≤ 6 min » que l'issue invoquait ne vaut donc que des anonymes — pour un
  inscrit, la fenêtre est la durée de vie de la socket. C'est le constat le plus
  grave de l'audit, et il est PRÉEXISTANT.
- **La branche `kind: 'room'` de `translationReaders` garde son ensemble
  d'exclusions vide** : un piège armé pour le prochain composeur d'adresse
  personnelle, versé dans #20857.
- **`complete` ne dit pas le fail-closed du lien** : `loadAdmittedAudience` rend
  `complete` du SCAN, alors que la lecture des liens a pu rétrécir la liste sur
  une panne. Aucun consommateur ne lit `complete` sur ce chemin aujourd'hui, et
  c'est écrit sur place.
- **La fiche publique d'un lien et le salon GLOBAL** restent hors de cette
  porte, par décision antérieure (#20183) — inchangé.
