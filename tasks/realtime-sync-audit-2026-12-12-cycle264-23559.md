# Cycle 264 — un manque est une PAIRE, et la preuve de décroché vaut pour les deux verbes (#23559)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-nzbg6j` ·
**`dev` contenue** : voir le commentaire de livraison · **Issue** : #23559 ·
**Milestone** : « Un appel vidéo tient en qualité et en énergie, passe derrière tout
pare-feu, et dit sa qualité » · **Instruit par** : le cycle 263 (#23539), dont ce lot
est le suivi nommé, et la leçon 261

## Comment ce cycle a choisi son lot

`dev` VERTE au relevé (`dev-verte.mjs` : verdict `success` du 2026-12-12T13:32:05Z,
portant sur la tête). #23559 LIBRE (`lot-libre.mjs`), ouverte par le cycle 263 lui-même
comme son suivi, sans milestone — posé au 198 avant la première ligne.

## Le défaut, et la moitié de l'issue qui était FAUSSE

L'issue décrivait un seul écart : `leaveCall` JETTE son `endReasonHint` sur ses deux
branches pré-réponse. C'est vrai. Mais le défaut qui SE VOIT était l'autre, que l'issue
ne nommait pas : **`leaveCall` n'interroge pas `preAnswerEndProvesPickup` du tout**. La
loi du cycle 263 avait été posée sur `endCall` seul.

Mesuré, et c'est ce qui donne sa gravité au lot : **le web est le seul client qui émette
`call:leave` avant la réponse SDP en tant qu'appelé ayant DÉJÀ envoyé `call:join`**.
`awaitRejoin` force la phase `reconnecting` depuis n'importe quelle phase non terminée,
rien ne l'en sort tant qu'ICE n'aboutit pas, et 75 s plus tard il quitte. L'appelé a
décroché, il tient une ligne `CallParticipant` vivante — et le serveur rangeait sa
sortie en `missed` / `missed` : **« Appel audio manqué » et une notification « appel
manqué » pour un appel que la personne avait pris.**

Corroboration trouvée en chemin, et elle vaut plus que le relevé : **iOS a RETIRÉ son
propre `call:leave` pré-décroché pour cette raison exacte**, et son commentaire le dit
(`CallManager+Negotiation.swift`) — « le leave pré-décroché terminait bien l'appel 1:1
mais le serveur le résolvait en missed ». Le contournement vivait côté CLIENT ; le
défaut était côté SERVEUR, et le web le portait encore.

**Et la conséquence que l'issue citait est mesurée FAUSSE, à deux niveaux.** Elle
annonçait que « le web émet `call:leave` avec `connectionLost` », en citant
`hangupWith('connectionLost', CLIENT_EVENTS.CALL_LEAVE)`. Mais `leaveServer` émet
`request(event, { callId })` — la raison va à `finish()`, c'est-à-dire à l'état LOCAL et
au rapport d'analytique — et le contrat de fil ne déclare aucune raison sur ce verbe
(`event-maps.ts` : `(data: { callId: string })` ; `socketLeaveCallSchema =
z.object({ callId })`, qui dépouille le reste). La raison n'a jamais atteint `leaveCall`
depuis ce chemin.

> **Un site d'APPEL qui nomme une valeur ne prouve pas qu'elle VOYAGE.**
> `hangupWith(reason, event)` se lit comme un envoi : les deux arguments sont là, côte à
> côte, et l'un part bien sur le fil. Il a fallu ouvrir `leaveServer` — quarante lignes
> plus bas, trois caractères utiles — pour voir que le second est le seul. C'est la
> forme du cycle 122 (« qui AFFICHE ce qu'il élit ? ») prise par l'autre bout : *qui
> TRANSPORTE ce que ce site nomme ?*

## La loi

**La fin pré-réponse est décidée une fois, pour les deux verbes** : `preAnswerEndOutcome`
(`services/calls/preAnswerPickup.ts`), rendant `{ isMissed, endReason }`, lue par
`endCall` et par les deux branches de `leaveCall`.

| ce qu'elle décide | et pourquoi |
|---|---|
| le serveur ne décide que du MANQUE | `preAnswerEndProvesPickup` et ses trois bornes (#23539) inchangées — ce lot les fait interroger par les deux verbes, et élargit leur portée à la fin QUI PORTE UNE RAISON (elle était gatée sur `completed`, donc une raison annoncée ANNULAIT la preuve) |
| un manque est une PAIRE (`missed` / `missed`) | voir ci-dessous |
| la raison traverse là où elle CHANGE le verdict | sur la fin que la preuve sort du manque : `ended` + raison annoncée ⇒ « Appel audio interrompu », par la RAISON |
| elle rend `isMissed`, pas un `CallStatus` | les deux verbes ne gravent pas les mêmes statuts (voir la borne de structure) |

### Un manque est une PAIRE, et c'est le constat qui a RETOURNÉ le lot

L'issue demandait l'inverse : « une raison annoncée survit à la branche pré-réponse ».
Trois lecteurs d'aval l'ont interdit, et chacun lit une MOITIÉ DIFFÉRENTE de la paire :

| lecteur | la moitié qu'il lit | ce qu'une paire scindée lui fait |
|---|---|---|
| `handleMissedCall` (4 sites) | le STATUT | notifie « appel manqué » |
| `sendCallCancellationPushes` (`CallEventsHandler` :456) | la RAISON | **n'éteint plus la sonnerie fantôme** de qui n'a jamais rejoint |
| `resolveOutcome` (`call-summary.ts`) | les deux, `missed` AVANT `failed` | rend « manqué » quand même |

Garder `connectionLost` sous un statut `missed` rend donc l'appel **à moitié manqué** :
la bulle dit « manqué », la notification part, et la sonnerie fantôme continue — pour
**aucun gain visible**, `missed` primant déjà `failed`.

> **Une donnée dont deux gardes lisent deux moitiés n'est pas deux champs : c'est un
> couple.** La question à poser avant de préserver une valeur « parce que détruire une
> information est mal » n'est pas *qui la lit ?* mais **qui lit l'AUTRE moitié, et que
> conclut-il de mon changement ?** Ici la réponse était : rien de visible à gagner, une
> sonnerie qui ne s'éteint plus à perdre.

**Ce lot a dû se corriger lui-même sur ce point.** Son premier jet préservait la raison
sur la branche de manque, et son propre témoin l'assertait — vert. C'est en cherchant
les lecteurs d'`endReason` **après** avoir fait passer les témoins que
`sendCallCancellationPushes` est apparu. Le témoin a été réécrit en sens inverse, et
l'expectation d'origine du témoin historique (`missed` / `missed`), que le lot avait
commencé par « corriger », s'est révélée JUSTE.

### La borne de structure : `leaveCall` ne sait dire ni « refusé » ni « échoué »

L'issue demandait littéralement `failed` / `connectionLost`. **Mesuré : ce serait un
défaut strictement pire.** Trois gardes du gestionnaire diffusent `call:ended` sur la
paire LITTÉRALE `'ended' || 'missed'` (`CallEventsHandler` :746 grâce de déconnexion,
:2497 `call:leave`, :2750 `call:force-leave`) — non sur `CALL_TERMINAL_STATUSES`, qui
contient pourtant les quatre. Un statut `failed` ferait **TAIRE** la diffusion, et le
pair resterait « en appel » jusqu'au ramassage de `CallCleanupService`.

D'où `leaveEffectiveReason`, qui rabat `rejected` sur le défaut pour ce verbe, et un
témoin qui balaie **toutes** les raisons × les deux rôles pour geler le fait que
`leaveCall` ne grave jamais un statut hors de `{ended, missed}`. C'est le témoin le plus
important du fichier : il tombera sur le lot qui essaiera.

> **Un critère d'issue peut être juste sur la DESTINATION et faux sur la ROUTE.**
> « Appel audio interrompu » était le bon objectif ; `CallStatus.failed` était le mauvais
> moyen, et le bon — `ended` + la raison — n'exige aucun statut neuf et laisse les quatre
> gardes valides, parce que `resolveOutcome` consulte les DEUX moitiés précisément « car
> différents chemins de la passerelle les peuplent différemment ».

## Preuve

| gate | résultat |
|---|---|
| `CallService.preAnswerLeaveOutcome-23559.test.ts` (neuf) | **10 pass** ; RED d'abord : 4 rouges nommant le statut d'un décroché, la raison perdue et « interrompu » qui ne se disait pas |
| `CallService.preAnswerPickup-23539.test.ts` | inchangé, vert — la loi du cycle 263 n'est pas retournée, elle est PARTAGÉE |
| suites d'appel de la passerelle | **206 suites / 2 331 témoins verts** |
| voie de parité passerelle | 127/129 suites ; les **3 rouges sont `heif-convert`, `avifenc` et `jpegtran` ABSENTS** du conteneur (discriminant joué ; `ffmpeg` et `redis-server` présents), tableau du `CLAUDE.md` racine |
| `tsc --noEmit` passerelle | vert |

Deux témoins historiques ont changé, et c'est le lot qui les a instruits : tous deux
portaient une ligne de participation **sans `role`** — une forme que la production
n'écrit jamais (`initiateCall` et `joinCall` en posent un chacun) et qui était
indécidable dès que le rôle décide. Leur participation est désormais EXPLICITE, et leurs
expectations tiennent.

## Ce que ce lot ne ferme pas

- **#23569** — le verbe QUITTER ne transporte AUCUNE raison : ni le contrat de fil, ni
  le schéma Zod, ni le gestionnaire, ni aucun des trois clients. La chaîne est rompue à
  quatre couches et ce lot n'a réparé que la dernière. Décision produit d'abord : ce
  verbe DOIT-il porter une raison ? Si non, c'est le web qui doit cesser de faire croire
  qu'il en envoie une.
- **#23570** — `sendCallCancellationPushes` s'ancre sur la RAISON là où il veut dire le
  STATUT. **Défaut VIVANT sur `endCall` aujourd'hui**, que ce lot ne change pas : un
  `call:end {reason: 'connectionLost'}` pendant la sonnerie grave `missed` /
  `connectionLost`, et la sonnerie fantôme de l'appelé n'est pas éteinte. Une fois ce
  lot livré, la règle « un manque est une paire » pourra se relire : elle tient par
  PRUDENCE devant ces trois lecteurs, pas par nécessité.
- **#23558** — la symétrie (l'initiateur qui annule APRÈS que l'appelé a décroché),
  suivi du cycle 263, toujours ouvert : décision produit touchant `endedByInitiator`.
- **#23461** — la parité iOS / Android du mécanisme de vols, suivi du cycle 262.

Aucun miroir client ne reçoit rien : ce lot est serveur SEUL, et c'est la définition de
sa rétrocompatibilité — `ended` / `missed` et les raisons gravées sont les valeurs que
ces mêmes chemins servent déjà.
