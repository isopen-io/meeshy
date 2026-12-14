## 2026-12-12 : un manque est une PAIRE, et la preuve de décroché vaut pour les DEUX verbes

**Date** : 2026-12-12 · **Issue** : #23559 · **Suivi de** : #23539 (cycle 263)
**Milestone** : « Un appel vidéo tient en qualité et en énergie, passe derrière tout
pare-feu, et dit sa qualité »

### Contexte

#23539 a posé la loi du décroché — *une fin pré-réponse ne vaut « manqué » que si
personne n'avait décroché* — sur `endCall` **seul**. `leaveCall` portait la même
question et deux réponses en moins :

1. il JETAIT son `endReasonHint` sur ses deux branches pré-réponse
   (`wasPreAnswered ? missed : (hint ?? completed)`) ;
2. il n'interrogeait pas `preAnswerEndProvesPickup` du tout.

La seconde est celle qui se voit. Mesuré : le web est le seul client qui émette
`call:leave` **avant la réponse SDP en tant qu'appelé ayant déjà envoyé
`call:join`** — `awaitRejoin` (`apps/web/src/lib/calls/engine.ts`) force la phase
`reconnecting` puis, 75 s plus tard, quitte. L'appelé a DÉCROCHÉ, il tient une
ligne `CallParticipant` vivante, et le serveur rangeait sa sortie en
`missed` / `missed` : **« Appel audio manqué » et une notification « appel manqué »
pour un appel que la personne avait pris.**

Corroboration : iOS a RETIRÉ son propre `call:leave` pré-décroché pour cette
raison exacte, et son commentaire le dit (`CallManager+Negotiation.swift`) — « le
leave pré-décroché terminait bien l'appel 1:1 mais le serveur le résolvait en
missed ». Le contournement vivait côté client ; le défaut était côté serveur, et
le web le portait encore.

### La décision

**La fin pré-réponse est décidée une fois, pour les deux verbes** :
`preAnswerEndOutcome` (`services/calls/preAnswerPickup.ts`), lue par `endCall` et
par `leaveCall` (ses deux branches). Elle rend `{ isMissed, endReason }`.

#### 1. Le serveur ne décide que du MANQUE

Une fin pré-réponse ne vaut « manqué » que si personne n'avait décroché.
`preAnswerEndProvesPickup` et ses trois bornes (#23539) sont inchangées ; ce lot
les fait seulement **interroger par les deux verbes**, et élargit leur portée à la
fin pré-réponse QUI PORTE UNE RAISON — elle était gatée sur
`effectiveReason === completed`, si bien qu'une raison annoncée ANNULAIT la preuve.

#### 2. Un manque est une PAIRE, et elle ne se scinde pas

Quand la fin vaut « manqué », le statut **et** la raison disent `missed`. C'est le
point que l'issue demandait d'inverser, et c'est la mesure qui a tranché : **trois
lecteurs d'aval lisent cette paire par des moitiés différentes.**

| lecteur | la moitié qu'il lit | ce qu'une paire scindée lui fait |
|---|---|---|
| `handleMissedCall` (×4 sites) | le STATUT | notifie « appel manqué » |
| `sendCallCancellationPushes` (`CallEventsHandler` :456) | la RAISON | n'éteint PLUS la sonnerie fantôme de qui n'a jamais rejoint |
| `resolveOutcome` (`packages/shared/utils/call-summary.ts`) | les deux, `missed` avant `failed` | rend quand même « manqué » |

Garder `connectionLost` sous un statut `missed` rend donc l'appel **à moitié
manqué** : la bulle dit « manqué », la notification part, et la sonnerie fantôme
continue — pour **aucun gain visible**, `missed` primant déjà `failed` dans
`resolveOutcome`. Un refus déclaré garde sa propre paire (`rejected` / `rejected`),
que ces mêmes lecteurs connaissent.

#### 3. La raison annoncée traverse là où elle CHANGE le verdict

Sur une fin que la preuve de décroché sort du manque : statut `ended`, raison
annoncée. C'est là que « Appel audio interrompu » se dit — par la RAISON
(`FAILURE_END_REASONS`), jamais par un statut neuf.

#### 4. Le STATUT n'est pas décidé par la loi, et c'est voulu

Elle rend `isMissed`, pas un `CallStatus`, parce que les deux verbes ne peuvent pas
graver les mêmes statuts. **`leaveCall` ne sait pas dire « refusé » ni
« échoué »** : tout ce qu'il grave est relu par trois gardes du gestionnaire qui
diffusent `call:ended` sur la paire LITTÉRALE `'ended' || 'missed'`
(`CallEventsHandler` :746, :2497, :2750). Y graver `failed` — ce que l'issue
demandait littéralement — **ferait TAIRE `call:ended`** et laisserait le pair « en
appel » jusqu'au ramassage de `CallCleanupService` : un défaut strictement pire que
l'étiquette fautive qu'il corrige. `leaveEffectiveReason` rabat donc `rejected` sur
le défaut pour ce verbe, et un témoin gèle le fait que `leaveCall` ne grave jamais
un statut hors de `{ended, missed}`.

#### 5. Qui est l'initiateur se demande à un seul endroit

`reporterIsCallInitiator`, partagé par les deux verbes, avec son espace d'identité
(`CallParticipant.participantId`, jamais `CallSession.initiatorId`) et le sens de
son fail-open écrits sur place.

### Ce que l'issue demandait et que ce lot NE fait pas

L'issue annonçait que « le web émet `call:leave` avec `connectionLost` ».
**Mesuré FAUX, à deux niveaux** : `leaveServer` émet `{ callId }` et rien d'autre —
`hangupWith(reason, event)` passe sa raison à `finish()`, c'est-à-dire à l'état
LOCAL et au rapport d'analytique — et le contrat de fil ne déclare aucune raison
sur ce verbe (`event-maps.ts` : `(data: { callId: string })`, et
`socketLeaveCallSchema = z.object({ callId })`, qui dépouille le reste). La raison
n'a donc jamais atteint `leaveCall` depuis ce chemin.

Les trois producteurs RÉELS d'`endReasonHint` sont serveur : l'expiration de la
grâce de déconnexion, la boucle de déconnexion anonyme d'`AuthHandler`, et la
délégation de `endCall` pour un appel de groupe.

Suivis ouverts : **#23569** (le verbe QUITTER ne transporte aucune raison, sur le
contrat comme sur les trois clients) et **#23570** (`sendCallCancellationPushes`
s'ancre sur la RAISON là où il veut dire le STATUT).

### Rétrocompatibilité

Aucune charge nouvelle, aucun champ, aucun événement. `ended` / `missed` et les
raisons gravées sont les valeurs que ces mêmes chemins servent déjà, et que les
trois clients rendent depuis l'origine.

### Preuve

- `CallService.preAnswerLeaveOutcome-23559.test.ts` — 10 témoins, RED d'abord
  (4 rouges nommant le statut d'un décroché, la raison perdue et « interrompu »
  qui ne se disait pas).
- `CallService.preAnswerPickup-23539.test.ts` — inchangé, vert : la loi de #23539
  n'est pas retournée, elle est partagée.
- Suites d'appel de la passerelle : **206 suites / 2 331 témoins verts**.
- Voie de parité passerelle : 127/130 ; les 3 rouges sont `heif-convert`,
  `avifenc` et `jpegtran` ABSENTS du conteneur (discriminant joué), tableau du
  `CLAUDE.md` racine.
- `tsc --noEmit` passerelle : vert.
