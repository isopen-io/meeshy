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

### Deux bornes posées par l'audit adversarial du lot, et elles font partie de la décision

**1. Le mode par message est PLAFONNÉ, et le plafond vit dans l'unité qui ÉMET.**
`PER_MESSAGE_FANOUT_MAX` (= `RECEIPTS_MAX_WRITE_MESSAGE_IDS`, 200). Au-delà, le
lot cesse d'être DÉCLARÉ et la diffusion retombe sur l'agrégat — il n'est pas
TRONQUÉ, ce qui priverait silencieusement les ids évincés de tout accusé, c'est-à-dire
le défaut de cette issue à plus petite échelle. Les trois portes REST plafonnent
déjà à la source ; le drain n'était borné que par la file
(`DELIVERY_QUEUE_MAX_PER_USER`, 500), si bien qu'une absence de 48 h pouvait
faire partir 500 accusés chaînés sur la room de chaque participant.

> **Une défense qui vit chez l'appelant protège cet appelant-là.** Le plafond est
> dans `broadcastReadStatus` parce que c'est elle qui émet, et parce que le
> prochain appelant à déclarer un lot n'aura pas lu le site d'en face.

**2. Chaque résumé est ISOLÉ dans la boucle d'émission.** Avant le mode par
message il n'y avait qu'un accusé à perdre quand l'adaptateur levait ; après, une
levée sur le premier privait les N−1 suivants du leur. C'est le correctif qui a
créé ce rayon d'explosion, donc c'est à lui de le borner — et c'est la doctrine
que le drain écrit déjà chez lui (« so one corrupt entry can never poison a whole
drain/peek »).

### L'audience peut arriver par un PARAMÈTRE, et aucun cliquet ne la voit

`ReadStatusBroadcastArgs.participants` remplace la lecture law-abiding de l'unité
par une liste que l'appelant a déjà lue (le drain lit celle de TOUTES les
conversations du lot en une requête ; la faire relire par conversation
échangerait 1 requête contre K sur le chemin de chaque retour au premier plan).

**L'appelant qui le remplit CONTRACTE la loi d'audience** — `PARTICIPATION_VIVANTE`,
la plus étroite, puisqu'il s'agit de « qui REÇOIT ». L'unique appelant
d'aujourd'hui l'épelle, mesuré ; une audience fournie mais VIDE retombe sur la
lecture de secours au lieu de réduire l'éventail à la room de conversation.

Mais `sweepConversationAudiences` est TEXTUEL sur les `where` littéraux : il ne
voit pas une liste venue d'un paramètre, d'une projection imbriquée sans `where`,
ou de la réutilisation d'un des sites déjà nus rangés en dette. **La loi n'est
donc tenue que par un doc-comment**, ce qui est précisément ce que
`CLAUDE.md` § « Une audience de diffusion lit la participation VIVANTE » dit de
ne pas accepter. Dette ouverte et suivie : **#21005**.
