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

## Preuve

| mutation | rouges |
|---|---|
| `loadAdmittedAudience` rendue à `loadLiveAudience` | **2** (l'invité échu, et le fail-closed) |
| `tsc --noEmit` (passerelle, sans pipe) | **0** |
| `src/socketio` | **209 suites, 3 264 verts** |

## Ce que le lot laisse ouvert, nommé

- **La branche `kind: 'room'` de `translationReaders` garde son ensemble
  d'exclusions vide.** Ce n'est plus une exposition — aucun consommateur ne
  compose d'adresse personnelle sur elle — mais c'est un piège armé : le
  prochain composeur qui le fera doit appeler `loadAdmittedAudience`, et rien ne
  l'y oblige. #20857 touche les trois canaux concernés ; ce constat y est versé.
- **La fiche publique d'un lien et le salon GLOBAL** restent hors de cette
  porte, par décision antérieure (#20183) — inchangé.
