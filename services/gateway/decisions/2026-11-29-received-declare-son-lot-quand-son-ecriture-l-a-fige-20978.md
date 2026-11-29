## Un accusé `received` déclare son lot quand son écriture l'a FIGÉ — l'agrégat ne survit qu'au cas FENÊTRE (2026-11-29, #20978)

**2026-11-29 · #20978**

### Contexte

`ReadStatusBroadcastArgs.messageIds` (`src/socketio/broadcastReadStatus.ts`) fait
émettre UN `read-status:updated` PAR message quand l'appelant déclare le lot que
son écriture a figé, et retombe sur un résumé agrégé en son absence. Depuis
#16961, le champ ne dépend PAS du `type` : c'est l'appelant — seul à connaître la
forme de son écriture — qui décide.

La table de ce doc-comment accordait pourtant à `received` un « rien »
inconditionnel, pour une raison explicite : son écriture avance un curseur sur
tout le préfixe du fil, donc les seuls ids rapportés décriraient MOINS que ce que
l'appel a gravé.

### Décision

**La ligne `received` se scinde par PÉRIMÈTRE D'ÉCRITURE, pas par `type`.**

| `type` | périmètre de l'écriture | `messageIds` |
|---|---|---|
| `received` **sans** périmètre — `markMessagesAsReceived(participant, conversation)` | tout le préfixe, en une passe | rien : l'agrégat décrit PLUS que le lot rapporté |
| `received` **avec** périmètre — `markMessagesAsReceived(…, latestMessageId, { messageIds })` | l'ensemble EXACT gravé par `freezeMessageStatus({ messageIds })` | le lot : c'est l'AGRÉGAT qui décrit moins |

Les quatre appelants EN LIGNE restent dans la première ligne, et la décision y
est intacte — gardée par
`__tests__/unit/routes/delivery-receipt-names-its-message.test.ts` et par
`socketio/__tests__/broadcastReadStatus.perMessage.test.ts` (« un accusé de
RÉCEPTION qui ne déclare AUCUN lot retombe sur l'agrégat »).

Le drain de reconnexion (`socketio/drainDeliveryReceipt.ts`) entre dans la
seconde depuis #18614 / #20084.

### Raison

L'argument d'origine — « servir les seuls ids rapportés décrirait MOINS que ce
que l'appel a figé » — est celui qui COMMANDE le changement dans le second cas :
ce que l'appel a figé est précisément cette liste. La décision n'est pas
retournée, sa prémisse est rendue à son périmètre.

Mesure du défaut qu'elle laissait vivre : les clients appliquent le résumé par
message (`findCachedThreadMessage(…, summary.messageId)` côté web), donc N
messages remis par le drain ne faisaient avancer la coche de l'expéditeur que sur
le dernier, jusqu'à un `GET …/messages` complet.

### Conséquence

Un appelant qui NOMME un périmètre à `markMessagesAsReceived` DOIT le passer en
`messageIds` à la diffusion. Les deux arguments décrivent le même ensemble, et
les faire diverger est précisément le défaut que #20978 ferme.
