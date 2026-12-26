# Envoi d'un message et notifications

9 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## envoi-message-1 · Un membre qui arrive dans un groupe fait écrire une ligne « reçu » pour tout l'historique d'avant son arrivée, y compris les messages qu'il n'a pas le droit de lire

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (b4f30df01a3) · **Issue** : #26466

**Où** : `src/services/MessageReadStatusService.ts:686`, `src/services/MessageReadStatusService.ts:780`, `src/services/MessageReadStatusService.ts:1070`, `src/services/messaging/freezeMessageStatus.ts:115`, `src/socketio/autoDeliveryReceipt.ts:175`, `src/routes/conversations/messages-list.ts:831`, `src/services/conversations/ensureGlobalConversationMembership.ts:84`

**Vérifié dans le code** : À l'arrivée dans un groupe de 20 056 messages, seul le dernier message visible est lu : 20 057 lignes et 12,1 s avant, 1 ligne après.

### Preuve

CODE. `markMessagesAsReceived` lit le curseur du membre. Sans curseur, `prevDeliveredPosition` vaut `null`, et `freezeMessageStatus` construit sa fenêtre avec `createdAt: { lte: at, ...(since ? { gt: since } : {}) }`. La borne basse disparaît : `message.findMany` sans `take` sur toute la conversation, puis un `createMany` d'une ligne `MessageStatusEntry` par message. Aucun curseur n'est créé à l'arrivée : les deux seules créations sont `MessageReadStatusService.ts:644` et `messages-read-status.ts:283`. Or tout membre ajouté reçoit `canViewHistory: false` (`participantRights.ts:116-125`), et tout nouvel inscrit rejoint le salon global avec le même droit fermé (`ensureGlobalConversationMembership.ts:84-93`, appelé par `registration.service.ts:600`).

MESURE en direct (passerelle compilée de 11689df46, MongoDB 8, groupe de 20 056 messages ; membre `canViewHistory:false` arrivé à l'instant et connecté ; un autre membre envoie UN message) :
- avant : 20 057 lignes écrites pour ce membre, dont 20 056 pour des messages antérieurs à son arrivée, en 12,1 s ; mémoire de la passerelle 523 -> 896 Mo ;
- après correctif : 1 ligne, 0 antérieure ; mémoire 513 -> 540 Mo.

EFFET VISIBLE, avec `EXACT_READ_TRACKING_SINCE=2026-09-22` comme en production : la fiche d'un message du 11 décembre annonce `receivedAt: 2026-12-25T09:45:16Z` pour un membre arrivé le 25 décembre à 09:45:09. Avec le correctif, `receivedAt: null`.

REJEU : `<banc>/envoi/neuf.cjs` et `sheet3.cjs` (la base de banc `envoi` est conservée).

### Effet

L'arrivée d'un membre écrit une ligne par message ancien de la conversation. La table croît comme inscrits x messages. Le coût en mémoire et en écritures grandit avec l'historique. Côté produit, l'auteur voit « reçu par X » sur un message que X ne peut pas ouvrir. La taille réelle du salon global en production n'est pas connue de cette relecture.

### Correctif

1. Créer `src/services/messaging/receiptFloor.ts` (le service hôte est hors budget de taille : n'y mettre que l'appel) :
```ts
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { HISTORY_FLOOR_PARTICIPANT_SELECT, loadHistoryFloor } from '../historyFloor';

export async function receiptFloorOf(
  prisma: Pick<PrismaClient, 'participant' | 'conversationShareLink'>,
  participantId: string,
  known: Date | null,
): Promise<Date | null> {
  if (known) return known;
  const member = await prisma.participant.findUnique({
    where: { id: participantId },
    select: HISTORY_FLOOR_PARTICIPANT_SELECT,
  });
  return member ? loadHistoryFloor(prisma, member) : null;
}
```
2. Dans `MessageReadStatusService.ts`, importer `receiptFloorOf`.
3. Dans `markMessagesAsReceived`, juste APRÈS le bloc `try { prevCursor … } catch { … }` :
`prevDeliveredPosition = await receiptFloorOf(this.prisma, participantId, prevDeliveredPosition);`
4. Même ligne dans `markMessagesAsRead`, au même endroit, pour `prevReadPosition`.
5. Laisser l'appel HORS du `try/catch` qui avale : un plancher illisible doit faire échouer l'accusé (le client le rejoue), jamais rouvrir tout l'historique.
6. Les lignes déjà écrites à tort sont une purge de données : staging d'abord, production avec le feu vert du porteur et une sauvegarde.

### Pourquoi cette solution

20 057 écritures deviennent 1, pour une lecture de plus, payée seulement quand le membre n'a pas encore de position. La borne est la loi déjà en vigueur (`historyFloor`) : un admin ou un membre à qui l'historique est ouvert garde le comportement actuel.

Écarté : borner à `joinedAt` pour tous. Essayé et mesuré (1 ligne aussi), mais le décompte éphémère part de `deliveredAt` (`freezeMessageStatus.ts`), donc un membre à historique ouvert ne verrait plus partir le décompte d'un ancien message éphémère.

Écarté : créer un curseur à l'arrivée. Il faudrait le faire à chaque porte d'entrée, et les membres existants sans curseur resteraient touchés.

### Témoin à écrire

`src/__tests__/unit/services/MessageReadStatusService.arrivalFloor.test.ts`, deux cas, curseur absent et `joinedAt = ARRIVAL` :
- `permissions.canViewHistory: false` : le `where.createdAt.gt` passé à `message.findMany` vaut `ARRIVAL` ;
- `canViewHistory: true` : `gt` reste `undefined`.
JOUÉ : sur le code d'origine 1 rouge (« Expected 2026-12-20T10:00:00.000Z, Received undefined ») et 1 vert ; avec le correctif 2 verts.

### Risque et compatibilité

Aucun changement de forme pour les clients. Une lecture `Participant` qui échoue fait maintenant échouer l'accusé d'un membre sans position : le test « completes normally when participant.findUnique throws during notification sync » de `MessageReadStatusService.test.ts` tombe et doit rejeter seulement le premier appel. Avant la bascule d'exactitude (2026-09-22), la fiche garde son repli par curseur et peut encore afficher « reçu » sur un vieux message.

---

## envoi-message-2 · Chaque message relance six requêtes par destinataire connecté pour graver la même remise, sans borne de simultanéité

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : corrigé (96fb79fd757) · **Issue** : #26466

**Où** : `src/socketio/autoDeliveryReceipt.ts:173`, `src/services/MessageReadStatusService.ts:611`, `src/services/messaging/freezeMessageStatus.ts:103`

**Vérifié dans le code** : Les lecteurs connectés et à jour sont gravés ensemble (services/messaging/markDeliveredTogether.ts) ; un lecteur en retard garde l'accusé unitaire. 300 lecteurs : 1 787 à 1 813 commandes et 2 222 à 2 658 ms avant, 16 commandes et 87 à 144 ms après, 300 remises gravées dans les deux cas.

### Preuve

CODE. `autoDeliverToOnlineRecipients` fait `Promise.allSettled(onlineRecipients.map(r => markMessagesAsReceived(r.id, conversationId, message.id)))`. Les N appels partent ensemble. Pour chacun : lecture du curseur, relecture du MÊME message (`_advanceCursor` :611), `updateMany` du curseur, fenêtre `Message`, lecture des entrées, `createMany` d'une ligne.

MESURE (`<banc>/envoi/b7.cjs`, vrai service, 202 destinataires connectés et à jour, un message neuf) : 1 223 requêtes, dont 406 sur Message, 204 lectures et 202 écritures de ConversationReadCursor, 203 lectures et 202 insertions de MessageStatusEntry. Avec le correctif : 16 requêtes. Durée 1 637 -> 461 ms (machine partagée, durées indicatives ; les comptes sont stables sur trois passages).

Ce coût est inchangé par 11689df46 : 1 223 requêtes avant et après ce commit.

### Effet

C'est le plus gros coût restant d'un envoi quand les membres sont connectés, et il croît avec le nombre de connectés. Il s'ajoute aux 7 opérations par destinataire de l'éventail de notifications. Un groupe de 200 connectés qui échange 5 messages par seconde demanderait environ 6 000 requêtes par seconde à MongoDB pour les seules coches (calcul : 1 223 x 5).

### Correctif

1. Créer `src/services/messaging/markDeliveredTogether.ts` :
```ts
export async function markDeliveredTogether(
  prisma: Pick<PrismaClient, 'message' | 'conversationReadCursor' | 'messageStatusEntry'>,
  { conversationId, messageId, participantIds }: { readonly conversationId: string; readonly messageId: string; readonly participantIds: readonly string[] },
): Promise<ReadonlySet<string>> {
  const none: ReadonlySet<string> = new Set();
  if (participantIds.length < 2) return none;
  const message = await prisma.message.findUnique({ where: { id: messageId },
    select: { createdAt: true, conversationId: true, deletedAt: true, ephemeralDuration: true } });
  if (!message || message.deletedAt || message.conversationId !== conversationId || message.ephemeralDuration) return none;
  const [previous, cursors] = await Promise.all([
    prisma.message.findFirst({
      where: { conversationId, deletedAt: null, createdAt: { lte: message.createdAt }, id: { not: messageId } },
      orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
    prisma.conversationReadCursor.findMany({
      where: { conversationId, participantId: { in: [...participantIds] } },
      select: { participantId: true, ...DELIVERY_FLOOR_SELECT } }),
  ]);
  const ready = cursors.filter((c) => {
    const floor = deliveryFloorOf(c);
    return floor !== null && floor < message.createdAt && (!previous || floor >= previous.createdAt);
  }).map((c) => c.participantId);
  if (ready.length === 0) return none;
  const now = new Date();
  const existing = await prisma.messageStatusEntry.findMany({
    where: { messageId, participantId: { in: ready } }, select: { participantId: true } });
  const known = new Set(existing.map((e) => e.participantId));
  const missing = ready.filter((id) => !known.has(id));
  if (missing.length > 0) await prisma.messageStatusEntry.createMany({
    data: missing.map((participantId) => ({ messageId, conversationId, participantId, deliveredAt: now, receivedAt: now, readAt: null })) });
  if (known.size > 0) await prisma.messageStatusEntry.updateMany({
    where: { messageId, participantId: { in: [...known] }, ...unsetOrNull('deliveredAt') }, data: { deliveredAt: now, receivedAt: now } });
  const guard = buildCursorFreshnessGuard({ idField: 'lastDeliveredMessageId', createdAtField: 'lastDeliveredMessageCreatedAt', messageId, messageCreatedAt: message.createdAt });
  await prisma.conversationReadCursor.updateMany({
    where: { conversationId, participantId: { in: ready }, ...(guard ?? {}) },
    data: { lastDeliveredMessageId: messageId, lastDeliveredAt: now, lastDeliveredMessageCreatedAt: message.createdAt, version: { increment: 1 } } });
  return new Set(ready);
}
```
Imports : `DELIVERY_FLOOR_SELECT` et `deliveryFloorOf` de `./deliveryFloor`, `buildCursorFreshnessGuard` de `../MessageReadStatusService`, `unsetOrNull` de `../../utils/prisma-unset`.
2. Garder l'ordre : entrées d'abord, curseurs ensuite. Si l'écriture des entrées échoue, les curseurs n'ont pas bougé et le chemin unitaire reprend tout.
3. Dans `autoDeliveryReceipt.ts`, remplacer `const results = await Promise.allSettled(…)` par :
```ts
const together = await markDeliveredTogether(deps.prisma, {
  conversationId, messageId: message.id, participantIds: onlineRecipients.map((r) => r.id),
}).catch((error: unknown): ReadonlySet<string> => {
  handlerLogger.warn('auto-deliver grouped mark failed', { conversationId, messageId: message.id, error });
  return new Set();
});
const results = await settleWithConcurrency(onlineRecipients, 16, async (r) =>
  together.has(r.id) ? 1 : deps.readStatusService.markMessagesAsReceived(r.id, conversationId, message.id));
```
La suite de la fonction ne change pas : `results` garde le même ordre et la même forme.

### Pourquoi cette solution

1 223 requêtes deviennent 16 pour 202 connectés, et le compte ne dépend plus du nombre de destinataires à jour. Seuls les cas simples sont groupés : un destinataire en retard, sans curseur, ou un message éphémère garde le chemin actuel, désormais borné à 16 en vol.

Écarté : borner seulement la simultanéité. La boucle respire, mais le nombre de requêtes reste 1 223.

### Témoin à écrire

`src/socketio/__tests__/autoDeliveryReceipt.grouped.test.ts`, 50 destinataires connectés dont la position atteint le message précédent. Le témoin affirme :
- `markMessagesAsReceived` n'est jamais appelé, `messageStatusEntry.createMany` l'est une fois avec 50 lignes ;
- un destinataire sans curseur passe par `markMessagesAsReceived` ;
- si `createMany` lève, les 50 passent par le chemin unitaire et `conversationReadCursor.updateMany` n'a pas été appelé.
Rouge aujourd'hui : 50 appels unitaires. Témoin à écrire, non joué.

### Risque et compatibilité

Même contenu écrit et même événement émis. Les 78 suites touchant ces chemins, jouées avec TOUS mes correctifs réunis, donnent 72 vertes ; d'après le nom des 14 tests rouges, aucun ne vient de ce changement-ci. À vérifier en recette : deux passerelles qui livrent le même message en même temps (la seconde tombe sur l'index unique et reprend par le chemin unitaire).

---

## envoi-message-3 · Le badge de notification relit une fenêtre de messages par conversation du destinataire, et 11689df46 a sorti ce calcul de la borne de 16

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : corrigé (3e958925bc6) · **Issue** : #26453

**Où** : `src/services/MessageReadStatusService.ts:492`, `src/services/notifications/NotificationService.ts:1187`, `src/services/notifications/conversationUnreadBadge.ts:112`

**Vérifié dans le code** : Le calcul de la pastille est borné à 8 à la fois pour toute la passerelle (services/notifications/conversationUnreadBadge.ts) et compte par lot de 200 conversations (services/unreadCountsAcross.ts). 300 destinataires, 120 conversations chacun : 41 986 commandes et 33,7 s avant, 5 686 commandes et 7,9 à 8,4 s après, même pastille. Les participations déjà lues servent aussi au comptage : une personne et 120 conversations tiennent en 6 requêtes, 7 avant.

**Ce qui reste** : Rien au-delà de 300 destinataires n'est mesuré : la dernière pastille attend jusqu'à 5,0 s.

### Preuve

CODE. `measureUnreadCountsForUser` fait `Promise.all(byConversation.entries().map(… measureUnreadCounts …))` : un `message.findMany` par conversation du lecteur, tous en même temps. Il est appelé par destinataire ayant un appareil. Depuis 11689df46, il l'est par `unread: () => conversationUnreadOf(…)` dans un `sendToUser(…).then(…)` que `createNotification` n'attend pas : `settleWithConcurrency(…, 16)` ne le retient donc plus.

MESURE (groupe de 201 membres avec appareil et session, environ 120 conversations chacun, trois envois). « Attente » = `GET /conversations/:id/messages?limit=20` d'un autre utilisateur pendant l'éventail :
- avant 11689df46 : calculs en vol 21 à 32, attente maximale 6,3 / 11,7 / 8,9 s ;
- à 11689df46 : calculs en vol 21 à 53, attente 12,6 / 12,4 / 16,6 s ;
- agrégation groupée : attente maximale 2,8 / 2,8 / 2,8 s, médiane 68 à 70 ms ;
- agrégation groupée et 4 calculs au plus : attente maximale 0,53 / 0,99 / 0,55 s.
Machine partagée : l'écart entre les deux premières lignes est à prendre comme un ordre de grandeur, celui avec les deux dernières est net.

Par appel, à 120 conversations : 124 requêtes -> 5, CPU Node 122,5 -> 23,8 ms. 0 écart de valeur sur 120 conversations et 7 cas limites. Rejeu : `<banc>/envoi/lourd.cjs` puis `flight.sh`.

### Effet

Un message dans un groupe dont les membres ont beaucoup de conversations fait attendre TOUS les utilisateurs de la passerelle : 12 à 16 s mesurées pour ouvrir une conversation. C'est la forme de l'incident #10819. Le même calcul sert la reconnexion, la liste et la recherche.

### Correctif

1. Créer `src/services/unreadCountsAcross.ts`, exportant `measureUnreadCountsAcross(prisma, items: { conversationId; floor: UnreadFloor }[])`. Par lot de 200 conversations, UNE agrégation :
```ts
prisma.message.aggregateRaw({ pipeline: [
  { $match: { $or: batch.map(({ conversationId, floor }) => ({
    conversationId: { $oid: conversationId },
    deletedAt: { $type: 'null' },           // traduction Prisma de `deletedAt: null`
    createdAt: { $gt: { $date: new Date(floor.floorMs as number).toISOString() } },
    senderId: { $ne: { $oid: floor.id } },
  })) } },
  { $group: { _id: '$conversationId', unread: { $sum: 1 }, notices: { $sum: { $cond: [{ $and: [
    { $eq: ['$messageSource', 'system'] }, { $eq: ['$messageType', 'system'] },
    { $eq: [{ $type: '$expiresAt' }, 'date'] }] }, 1, 0] } } } },
] })
```
Rendre `{ conversationId, count, complete }`. Repasser par `measureUnreadCounts` unitaire quand `floor.floorMs === null`, quand `floor.hiddenMessageIds !== null`, ou quand `notices > 0`. Si l'agrégation lève : `count: 0, complete: false` pour tout le lot.
2. Dans `measureUnreadCountsForUser`, remplacer `const verdicts = await Promise.all(Array.from(byConversation.entries())…)` par :
```ts
const verdicts = await measureUnreadCountsAcross(this.prisma, participants.map((p) => ({
  conversationId: p.conversationId,
  floor: unreadFloorFor(p, cursorMap.get(p.id) ?? null, hidingByConversation.value.get(p.conversationId) ?? NO_PERSONAL_HIDING),
})));
for (const { conversationId, count } of verdicts) unreadCounts.set(conversationId, count);
```
3. Borner dans `conversationUnreadBadge.ts`, au niveau du module :
```ts
const MAX_IN_FLIGHT = 4;
let free = MAX_IN_FLIGHT;
const waiting: Array<() => void> = [];
async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  if (free > 0) free -= 1; else await new Promise<void>((resolve) => waiting.push(resolve));
  try { return await run(); } finally { const next = waiting.shift(); if (next) next(); else free += 1; }
}
```
Renommer le corps actuel de `conversationUnreadOf` et l'appeler par `inTurn(() => …)`.
Code complet compilé : `<banc>/envoi/wh/services/gateway/src/services/unreadCountsAcross.ts`.

### Pourquoi cette solution

124 requêtes par destinataire deviennent 5, et l'attente des autres utilisateurs passe de 12-16 s à moins de 1 s sur la même charge. La borne vit dans la fonction qui coûte : elle tient quel que soit l'appelant, ce que la borne de l'éventail ne fait plus.

Écarté : la borne seule, qui laisse 124 requêtes par destinataire. Écarté : l'agrégation seule, qui laisse 2,8 s d'attente.

### Témoin à écrire

1. `src/__tests__/unit/services/unreadCountsAcross.cost.test.ts` (écrit, vert avec le correctif) : 120 conversations donnent une agrégation et aucun `message.findMany`. Rouge avant : 120 lectures.
2. `src/__tests__/unit/services/conversationUnreadBadge.inflight.test.ts` (à écrire) : 100 appels simultanés avec un Prisma lent, maximum en vol au plus 4. Rouge avant : 100.

### Risque et compatibilité

Une panne d'agrégation rend non prouvées jusqu'à 200 conversations au lieu d'une (#20825) ; la reconnexion se tait alors pour elles, elle n'affiche pas zéro. Les suites qui attendent « un seul message.findMany » ou dont le double n'a pas `aggregateRaw` sont à adapter (`MessageReadStatusService`, `unreadCountsParity`, `conversationUnreadBadge`, `mark-unread-after-reply-e2e`). Le badge peut partir un peu plus tard dans un grand groupe.

**À coordonner avec** : #26453 (ouverte) : l'agrégation y correspond à la case « Le calcul restant ne charge plus le contenu de l'historique pour compter ». La borne perdue n'y est pas décrite.

---

## envoi-message-5 · Les statistiques de conversation sont recalculées à chaque envoi, comptent chaque message deux fois, et aucun écran ne les lit

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (d5303973242) · **Issue** : #26466

**Où** : `src/services/messaging/messagePostSaveEffects.ts:383`, `src/socketio/handlers/MessageHandler.ts:1282`, `src/socketio/MeeshySocketIOManager.ts:2862`, `src/services/ConversationStatsService.ts:111`, `src/services/ConversationStatsService.ts:286`

**Vérifié dans le code** : Un envoi ne recalcule plus les statistiques de la conversation : 171 ms avant avec 5 000 connectés, 0 après. Elles se calculent quand quelqu'un les demande.

### Preuve

CODE. Un envoi appelle `updateOnNewMessage` DEUX fois : dans `messagePostSaveEffects.ts:383` (avec `() => []` comme liste des connectés), puis dans le diffuseur WebSocket (:1282) ou REST (:2862). Donc `messagesPerLanguage` prend +2 par message, et `onlineUsers` vaut `[]` ou la vraie liste selon lequel finit en dernier.

MESURE. `computeOnlineUsers` interroge Mongo avec `userId: { in: <tous les connectés de la passerelle> }`, même pour une conversation à deux. Coût par message direct à 2 membres : 7,5 ms avec 2 connectés, 39,8 ms avec 1 000, 171,0 ms dont 54,6 ms de CPU Node avec 5 000. Cache froid sur 20 000 messages : 7 requêtes, 254,8 ms.

LECTEURS. L'événement `conversation:stats` n'est émis qu'à `ConversationHandler.ts:570`, au `conversation:join`. Le web n'émet jamais ce join ; iOS décode l'événement sans abonné hors double de test ; Android note que « aucun écran ne les lit encore ». `GET /conversations/:id/stats` utilise un autre service.

### Effet

Chaque message paie un coût proportionnel au nombre total de connectés, pour un chiffre faux que personne n'affiche. À 5 000 connectés, 54,6 ms de CPU par message bornent un processus à moins de 20 messages par seconde pour ce seul calcul.

### Correctif

1. Supprimer les trois appels à `conversationStatsService.updateOnNewMessage(…)` avec leur `.catch` : `messagePostSaveEffects.ts:380-390`, `MessageHandler.ts:1278-1287`, `MeeshySocketIOManager.ts:2859-2869`. Supprimer les imports devenus inutiles.
2. Garder `sendConversationStatsToSocket` et l'événement `conversation:stats` au join, sans changer leur forme (rétrocompatibilité iOS et Android) : `getOrCompute` calcule à la demande.
3. Dans `ConversationStatsService`, supprimer `updateOnNewMessage`. Sortir `onlineUsers` du cache et le calculer en servant : lire les membres actifs de LA conversation, puis filtrer en mémoire avec un `Set` des connectés.
4. Retirer ensuite, dans un lot à part, les `getOrCompute(…, () => [])` attendus par `messages-advanced-delete.ts:248` et `messages-advanced-edit.ts:493` avant de répondre (champ `meta` facultatif).

### Pourquoi cette solution

Le coût par envoi passe de 3 à 7 requêtes à zéro, et le compte par langue redevient juste parce qu'il est relu en base au lieu d'être incrémenté deux fois. Écarté : ne garder qu'un des deux appels. Le double comptage disparaît, mais pas le coût proportionnel aux connectés.

### Témoin à écrire

Dans `messagePostSaveEffects.test.ts` et la suite de parité des diffuseurs : un envoi REST puis un envoi WebSocket n'appellent aucune méthode de `conversationStatsService`. Rouge aujourd'hui : deux appels par envoi. Supprimer les tests qui affirment l'appel (`MessageHandler.core`, `MessageHandler`, `links-messages`, `messagePostSaveEffects`).

### Risque et compatibilité

Entre deux joins, les chiffres servis peuvent dater d'une heure au plus (durée du cache). Vérifier par une recherche qu'aucun client déjà livré n'affiche `conversation:stats` ; aucun n'a été trouvé dans le dépôt.

---

## envoi-message-6 · Les pastilles en direct relisent tout l'historique dès qu'un seul membre n'est jamais venu

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (25ec5d41b53) · **Issue** : #26466

**Où** : `src/services/unreadCountsCore.ts:147`, `src/services/MessageReadStatusService.ts:326`

**Vérifié dans le code** : Les pastilles d'un groupe ancien se comptent sur les mille derniers messages : 445 ms avant, 61 ms après.

### Preuve

CODE. `measureUnreadCounts` fait un `message.findMany` SANS `take`, borné par le plancher le plus ancien de tous les participants. Un seul membre sans curseur met `minFloorMs` à `null` ou à sa date d'arrivée. Ce calcul est lancé à chaque envoi pour les pastilles.

MESURE. Groupe de 200, 20 000 messages, un membre jamais venu : 19 913 documents et 2,3 Mo lus par envoi, 445,0 ms dont 265,4 ms de CPU Node, boucle bloquée jusqu'à 95 ms. Avec un plafond de 1 000 lignes : 60,7 ms dont 25,9 ms de CPU.

### Effet

Dans un groupe ancien, un seul compte dormant rend chaque message cher pour toute la passerelle, et le coût grandit avec l'historique.

### Correctif

Dans `unreadCountsCore.ts` :
1. ajouter `export const UNREAD_WINDOW_ROWS = 1000;`
2. dans le `findMany`, avant : `orderBy: { createdAt: 'asc' },`
Après : `orderBy: { createdAt: 'desc' }, take: UNREAD_WINDOW_ROWS,`
Rien d'autre : `allTimestamps` et chaque paquet par expéditeur sont déjà retriés en ordre croissant juste après.

### Pourquoi cette solution

445 -> 61 ms et un coût plafonné quel que soit l'âge du groupe, pour deux lignes. L'affichage ne change pas : les pastilles écrivent « 99+ » dès 100 (`apps/web/src/components/unread-badge.tsx:78`, iOS `ConversationHelperViews.swift:15`).

Écarté : une agrégation par membre, qui multiplie les requêtes par le nombre de participants alors qu'une lecture suffit.

### Témoin à écrire

`src/__tests__/unit/services/unreadCountsCore.window.test.ts` : 5 000 messages non lus et un plancher nul ; `findMany` reçoit `take: 1000` et `createdAt: 'desc'`, le compte rendu vaut 1 000, et un membre en retard de 3 messages reçoit bien 3. Rouge aujourd'hui : pas de `take`.

### Risque et compatibilité

Au-delà de 1 000, la valeur sature. Seules les sommes de sections repliées (`folded-unread.ts`, `SectionFoldedUnread.swift`) peuvent l'afficher plus basse. Un avis de capture au-delà des 1 000 derniers messages n'est plus classé.

**À coordonner avec** : #26453 (ouverte), même sujet général, sans ce correctif

---

## envoi-message-7 · Deux diffuseurs jumeaux envoient message:new avec des contenus différents selon que l'envoi vient de REST ou du WebSocket

**Gravité** : majeur · **Effort** : L · **État au 2026-12-25** : corrigé (7bf05f99c2b) · **Issue** : #26466

**Où** : `src/socketio/MeeshySocketIOManager.ts:2841`, `src/socketio/handlers/MessageHandler.ts:1271`

**Vérifié dans le code** : Un seul code annonce un nouveau message, quel que soit le transport : `socketio/newMessage/broadcastNewMessage.ts` (19b2909f7ce). Les deux anciens corps sont supprimés, environ 500 lignes en double. L'annonce ne relit plus la base : à 300 personnes, 26,6 ms d'attente avant, 0,3 ms après.

### Preuve

`MeeshySocketIOManager._broadcastNewMessage` (REST, ZMQ, avis système, liens, sondages) et `MessageHandler.broadcastNewMessage` (WebSocket) refont chacun : traductions, charge, salles, pastilles, file hors ligne, accusé automatique.

Leurs charges divergent : REST n'enrichit pas `forwardedFrom`, `forwardedFromConversation`, `postReplyTo`, `mentionedUsers` ni `trackingLinks`, et l'écart est inscrit comme admis dans `message-new-producer-parity.test.ts` (vers :303-323).

Un défaut de cette relecture en vient directement : le double comptage des statistiques.

### Effet

Le même message n'a pas le même aspect en direct selon le transport : un transfert envoyé depuis le web arrive sans son origine jusqu'au rechargement. Toute évolution de la charge doit être écrite deux fois, et l'oubli ne se voit pas.

### Correctif

Après les correctifs locaux, un lot par étape :
1. Créer `src/socketio/newMessage/buildNewMessagePayload.ts` : une fonction qui reçoit le message enregistré et rend la charge complète des pairs et celle de l'expéditeur. Partir de `_buildMessagePayload` du `MessageHandler`, le plus riche.
2. Y appliquer une seule fois toutes les règles que portent aujourd'hui les deux diffuseurs.
3. Faire appeler cette fonction par les DEUX diffuseurs, sans toucher au reste.
4. Vider la liste des écarts admis de `message-new-producer-parity.test.ts` : elle doit devenir vide.
5. Créer `src/socketio/newMessage/broadcastNewMessage.ts` avec la suite commune (salles, pastilles, file hors ligne, accusé), y faire déléguer les deux sites, puis supprimer les deux corps. `MeeshySocketIOManager.ts` ne peut que rétrécir.
6. La branche `senderSocket` du diffuseur REST disparaît à cette étape : aucun de ses deux appelants (:3197 et :3416) ne la fournit.

### Pourquoi cette solution

Une garde s'écrit une fois au lieu de deux, et la parité devient une conséquence du code au lieu d'un test avec exceptions. Écarté : ajouter les cinq champs au diffuseur REST. La divergence se reformerait au champ suivant.

### Témoin à écrire

Le témoin existe : retirer une à une les exceptions de `message-new-producer-parity.test.ts`. Chaque retrait est rouge aujourd'hui et passe au vert à l'étape 3.

### Risque et compatibilité

Les clients reçoivent en direct des champs qu'ils ne recevaient que par la liste ; ils sont facultatifs et déjà décodés sur ce même événement depuis le WebSocket. Le chemin est central : une étape par PR, avec recette à deux comptes par transport.

---

## envoi-message-8 · Le contrôle de blocage charge tous les membres d'un groupe avant de répondre, alors qu'il ne concerne que les conversations à deux

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (6f1596eb05b) · **Issue** : #26466

**Où** : `src/routes/conversations/messages-send.ts:372`, `src/utils/direct-message-block.ts:12`, `src/socketio/handlers/MessageHandler.ts:322`, `src/socketio/handlers/MessageHandler.ts:507`

**Vérifié dans le code** : Le contrôle lit d'abord le type de la conversation ; les membres ne se lisent que pour un tête-à-tête, par la même fonction pour REST et le socket. Conversation de 5 000 membres : 49,2 ms et 5 001 documents avant, 2,2 ms et 1 document après.

### Preuve

CODE. Les deux chemins lisent `conversation.findUnique({ select: { type, participants: { where: { isActive: true }, select: { userId } } } })`, puis n'utilisent `participants` que si `type` vaut `direct` ou `dm`.

MESURE. 200 participants : 4,1 ms dont 2,4 ms de CPU. 5 000 participants : 34,2 ms dont 22,4. Avec `type` seul : 0,9 ms dont 0,6. Cette lecture se fait AVANT l'accusé rendu à l'expéditeur. REST réécrit de plus la règle au lieu d'appeler la fonction partagée.

### Effet

Chaque message dans le salon global attend une lecture proportionnelle au nombre d'inscrits avant que l'expéditeur voie son message accepté.

### Correctif

1. `direct-message-block.ts` : lire `select: { type: true }`, sortir si ce n'est pas `direct` ou `dm`, puis seulement : `const members = await prisma.participant.findMany({ where: { conversationId, isActive: true }, select: { userId: true } });`. Le reste ne change pas. Ajouter `'participant'` au `Pick<PrismaClient, …>`.
2. `messages-send.ts` : remplacer le bloc `if (!authRequest.authContext.isAnonymous && userId) { … }` par :
```ts
if (!authRequest.authContext.isAnonymous && userId
  && await isDirectMessageBlocked(prisma, conversationId, userId)
  && !(await bringSentGoesThrough(bringSendDepsOf(prisma), { ...bodyResult.data, conversationId, userId }))) {
  return sendForbidden(reply, ErrorMessages[ErrorCode.USER_BLOCKED].en, { code: ErrorCode.USER_BLOCKED });
}
```
3. Remplacer l'import d'`isBlockedBetween` par celui d'`isDirectMessageBlocked`.

### Pourquoi cette solution

Le coût devient constant pour un groupe (0,9 ms au lieu de 34 à 5 000 membres), et une règle remplace deux copies. Un tête-à-tête paie une lecture de plus, de deux lignes. Écarté : `take: 2` sur les participants. Il lirait toujours pour rien dans un groupe.

### Témoin à écrire

`src/__tests__/unit/utils/direct-message-block.cost.test.ts` : pour un groupe, `participant.findMany` n'est pas appelé et le `select` de `conversation` ne contient que `type`. JOUÉ : rouge sur l'original, vert après.

### Risque et compatibilité

REST passe d'une lecture fraîche au verdict en cache de 5 minutes que le WebSocket utilise déjà ; ce cache est effacé quand on pose ou lève un blocage. Doubles à adapter dans `MessageHandler*.test.ts`, `messages-routes`, `message-send-block` et `bring-link-block-gate-26050`.

---

## envoi-message-9 · Chaque notification recompte toute la boîte du destinataire, deux fois

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (bc691e325cd) · **Issue** : #26466

**Où** : `src/services/notifications/NotificationService.ts:1015`, `src/services/notifications/NotificationService.ts:2585`

**Vérifié dans le code** : La première demande part tout de suite, celles des 250 ms suivantes se comptent une seule fois, et une réponse lente ne passe plus derrière une plus récente (services/notifications/notificationCountsEmitter.ts). Dix notifications en 100 ms : 20 comptages avant, 4 après.

### Preuve

CODE. `emitCountsUpdate` lance deux `notification.count` (non lues, et total) après CHAQUE notification créée, donc 2N comptages pour un message à N destinataires. L'index `[userId, isRead, expiresAt]` sert les deux, mais `total` parcourt toute la boîte de la personne.

MESURE. À 200 destinataires, les documents examinés par ces comptages montent au fil des envois : 800, 1 198, 2 403, puis 2 803. Le coût croît avec la boîte, pas avec le message.

### Effet

Une personne qui reçoit dix messages en une seconde déclenche vingt comptages et dix événements `notification:counts`, dont seul le dernier sert.

### Correctif

1. Extraire `emitCountsUpdate` dans `src/services/notifications/notificationCountsEmitter.ts` (l'hôte est au budget de taille).
2. Y tenir une `Map<userId, Timer>` : le premier appel arme un délai de 250 ms, les suivants ne font rien ; à l'échéance, retirer la clé PUIS compter et émettre une fois.
3. Ne pas repousser le délai à chaque appel : sous un flux continu, la pastille ne bougerait jamais.
4. Appeler `unref()` sur le délai et vider la table à l'arrêt.
Garder `{ unread, total }` tel quel : iOS, Android et le web lisent `total`.

### Pourquoi cette solution

Dix notifications en une seconde coûtent au plus 8 comptages au lieu de 20, et l'écran reçoit la même valeur finale. Écarté : un compteur en mémoire incrémenté. Il dériverait dès que deux passerelles servent la même personne.

### Témoin à écrire

`src/__tests__/unit/services/notificationCountsEmitter.test.ts`, horloge simulée : 10 appels en 100 ms donnent 2 `notification.count` et 1 émission ; un appel suivant après l'échéance émet de nouveau. Rouge aujourd'hui : 20 et 10.

### Risque et compatibilité

La pastille de la boîte se met à jour jusqu'à 250 ms plus tard. Les tests qui attendent l'émission immédiate doivent avancer l'horloge. Le gain du regroupement est calculé, pas mesuré.

---

## envoi-message-10 · Trois restes inutiles sur le chemin d'envoi : une option jamais passée, un paramètre ignoré et une vérification de citation jouée deux fois

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (e65753214cc) · **Issue** : #26466

**Où** : `src/services/messaging/MessagingService.ts:770`, `src/services/notifications/NotificationService.ts:3518`, `src/socketio/MeeshySocketIOManager.ts:1717`, `src/routes/conversations/messages-send.ts:440`, `src/services/messaging/MessagingService.ts:449`

**Vérifié dans le code** : L'admission d'une citation se juge une fois : renvoyer une réponse après coup rend le message déjà envoyé. Une panne de lecture pendant l'admission rend 503, que le client peut rejouer, au lieu d'un refus définitif. La mise en file d'une traduction perd ses options mortes (d202cfe1764).

### Preuve

Recherche dans `src` hors tests :
- `queueTranslation(message, lang, options: { skip?: boolean })` n'a que deux appelants (`MessagingService.ts:258` et `:569`). Aucun ne passe `options`, et aucun ne lit le retour (`void this.queueTranslation(…).catch(…)`). La branche `skip` et l'objet `{ status: 'skipped', … }` sont inatteignables.
- `setSocketIO(io, _userSocketsMap?)` : le second paramètre n'est pas lu (son commentaire dit « non utilisé dans V2 »). Seul appelant : `MeeshySocketIOManager.ts:1717`.
- `admitAttachmentReply` s'exécute dans la route REST (:440), puis de nouveau dans `MessagingService.handleMessage` (:449) pour le même envoi.

### Effet

Aucun effet pour l'utilisateur, sinon des lectures doublées quand on répond à une pièce jointe par REST. Le coût est surtout de lecture : un agent croit que `skip` protège contre une double traduction, alors que rien ne l'active.

### Correctif

1. `queueTranslation` : supprimer le paramètre `options`, le bloc `if (options.skip) { … }` et la phrase « Phase 4 » du commentaire ; déclarer le retour `Promise<void>`.
2. `setSocketIO(io)` : supprimer `_userSocketsMap`, et passer seulement `this.io` à la ligne 1717.
3. `messages-send.ts:440` : supprimer l'appel et sa réponse d'erreur APRÈS avoir vérifié que l'erreur rendue par `handleMessage` donne le même statut et le même `code` HTTP. Si elle diffère, aligner d'abord la traduction d'erreur. À faire dans un commit séparé des points 1 et 2.

### Pourquoi cette solution

Moins de chemins à relire sur le code le plus chaud, à comportement égal. Pour la citation, le service est le bon endroit : il sert les trois transports, la route n'en sert qu'un.

### Témoin à écrire

Points 1 et 2 : le compilateur suffit (`npx tsc --noEmit`), sans nouveau test. Point 3 : dans la suite des routes de messages, une réponse à une pièce d'une autre conversation rend le même statut et le même `code` avant et après, et `admitAttachmentReply` n'est appelé qu'une fois (deux aujourd'hui).

### Risque et compatibilité

Points 1 et 2 : des tests peuvent passer l'argument retiré. Point 3 : le corps d'erreur est un contrat client, d'où la vérification préalable.
