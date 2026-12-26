# Notifications et jeu, second passage

8 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## notifications-jeu-complet-1 · L'Atlas des langues et les missions de langue sont morts dans toute conversation créée depuis le 2026-11-01 : le code prend le chiffrement au repos pour du chiffrement de bout en bout

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (4258030a2d5) · **Issue** : #26477

**Où** : `src/services/game/AtlasService.ts:51`, `src/services/game/AtlasService.ts:129`, `src/services/game/MessageGameSignals.ts:109`, `src/services/game/MessageGameSignals.ts:236`, `src/services/conversations/encryptionRegime.ts:120`, `src/services/conversations/encryptionRegime.ts:135`

**Vérifié dans le code** : services/gateway/src/services/game/AtlasService.ts:55-67 : conversationIsEncrypted juge le mode par serverReadsMode ; une conversation chiffrée seulement au repos n'est plus prise pour du bout en bout, et MessageGameSignals appelle cette même méthode.

### Preuve

`conversationIsEncrypted` lit `select: { encryptionEnabledAt: true }` et rend `row?.encryptionEnabledAt != null`. Or `creationRegimeData` pose `encryptionEnabledAt` pour le mode `server` (chiffrement au repos, lisible par le serveur), et ce mode est celui de TOUTE création (`IMPLICIT_CREATION_ENCRYPTION_MODE = 'server'`). Joué avec le vrai AtlasService et la vraie `creationRegimeData` : `server → actuel chiffrée = true | proposé = false` ; `hybrid → true | false` ; `e2ee → true | true` ; `E2EE → true | true` ; `sans régime → false | false` ; `date sans mode → true | true`. Second script, `recordMessage` sur une conversation née avec le régime implicite : 1 requête, aucun tampon écrit. À côté, `GroupChallengeService.ts:221` fait la bonne comparaison (`encryptionMode === 'e2ee'`) et propose donc le défi de groupe de langue, que `MessageGameSignals` ne fera jamais avancer.

### Effet

Une personne crée un groupe aujourd'hui et y échange en espagnol et en japonais. Son Atlas reste vide. Les missions « message en langue étrangère », « échange entre deux langues », « répondre dans sa langue », le duo Prisme et le défi de groupe Prisme sont proposés mais ne peuvent pas s'accomplir. Aucune erreur n'est journalisée.

### Correctif

Dans src/services/game/AtlasService.ts.
1. Ajouter en haut :
```ts
import { serverReadsMode } from '../conversations/directPair';
```
2. AVANT :
```ts
select: { encryptionEnabledAt: true },
});
return row?.encryptionEnabledAt != null;
```
APRÈS :
```ts
select: { encryptionMode: true, encryptionEnabledAt: true },
});
if (!row) return false;
if (!row.encryptionMode) return row.encryptionEnabledAt != null; // régime daté sans mode : fermé
return !serverReadsMode(row.encryptionMode);
```
Ne pas toucher au `catch { return true; }`. `directPair.ts` n'importe que prisma, prisma-unset et encryptionRegime : pas de cycle d'import. `MessageGameSignals` appelle cette même méthode, il n'y a rien à y changer.

### Pourquoi cette solution

Une seule loi, `serverReadsMode`, déjà employée par les conversations, talkie et bring, répond à « le serveur lit-il cette conversation ? ». Écarté : comparer à `'e2ee'` en dur, car un mode inconnu ou une autre casse serait alors lu comme clair.

### Témoin à écrire

src/services/game/__tests__/AtlasService.test.ts : avec `{ id: CONV, encryptionMode: 'server', encryptionEnabledAt: new Date() }`, puis 'hybrid', `recordMessage` pose les tampons (rouge avant : 0 ligne). Avec 'e2ee' et 'E2EE' : 0 ligne. Le témoin existant (date sans mode ⇒ rien) reste vert sans modification. Ajouter dans MessageGameSignals.test.ts un témoin en mode `server` où `foreign-language-message` est émis.

### Risque et compatibilité

Faible. Le coût décrit au constat « Atlas : une requête par membre » redevient actif dans toutes les conversations : livrer les deux ensemble. Aucun changement pour les clients.

---

## notifications-jeu-complet-2 · Les éventails sociaux lancent toutes les créations de notification à la fois, alors que la borne commune de 16 existe et que la mesure de production l'a jugée indispensable

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : corrigé (1b9b29fad58) · **Issue** : #26466

**Où** : `src/services/notifications/fanout/story-comment.ts:473`, `src/services/notifications/fanout/friend-content.ts:182`, `src/services/notifications/fanout/friend-content.ts:227`, `src/services/notifications/fanout/member-joined.ts:95`, `src/services/notifications/call-recording-ready.ts:67`, `src/services/notifications/community-added.ts:92`, `src/services/notifications/notificationFanOutBudget.ts:33`

**Vérifié dans le code** : services/gateway/src/services/notifications/notificationFanOutBudget.ts:39-45 (settleFanOut, mapFanOut, borne 16), employés dans story-comment.ts:478, friend-content.ts:227, member-joined.ts:96, call-recording-ready.ts:68 et community-added.ts:93.

### Preuve

`notificationFanOutBudget.ts` déclare `NOTIFICATION_FANOUT_CONCURRENCY = 16` « pour TOUS les éventails », avec la mesure du 2026-10-16 : 370 créations à la fois ⇒ 10 à 14 s pendant lesquelles toutes les routes attendent. Seuls `messageNotificationFanOut.ts:888` et le lot de mentions de `NotificationService.ts:1847` l'emploient. Les cinq sites cités font `tasks.push(deps.createNotification(...))` puis `Promise.allSettled(tasks)`, ou un `Promise.all(xs.map(...))` nu. Mesure locale avec le vrai éventail de commentaire (500 commentateurs + 500 réacteurs, base réelle), et une petite requête sonde en parallèle : ACTUEL 1 000 créations en vol, sonde au pire à 3 727 ms ; BORNÉ À 16 : 16 en vol, sonde au pire à 189 ms. Durée totale 32 s contre 41 s.

### Effet

Une personne qui a 500 amis publie : jusqu'à 500 créations partent d'un coup. Un commentaire sous un post populaire en lance jusqu'à 1 000 et plus. Un membre arrive dans un grand groupe : une création par membre actif, sans plafond. Pendant ce temps, l'ouverture d'une conversation ou l'envoi d'un message attend plusieurs secondes chez tout le monde.

### Correctif

1. Importer dans chaque fichier :
```ts
import { settleWithConcurrency } from '@meeshy/shared/utils/concurrency'; // ou mapWithConcurrency
import { NOTIFICATION_FANOUT_CONCURRENCY } from '../notificationFanOutBudget'; // './notificationFanOutBudget' hors de fanout/
```
2. story-comment.ts et friend-content.ts. AVANT :
```ts
const tasks: Array<Promise<unknown>> = [];
tasks.push(
  deps.createNotification({ ... })
);
await Promise.allSettled(tasks);
```
APRÈS (la fonction n'est PAS appelée au moment du push) :
```ts
const tasks: Array<() => Promise<unknown>> = [];
tasks.push(() =>
  deps.createNotification({ ... })
);
await settleWithConcurrency(tasks, NOTIFICATION_FANOUT_CONCURRENCY, (run) => run());
```
Faire le changement à CHAQUE `tasks.push` du fichier (trois familles dans story-comment.ts).
3. member-joined.ts. AVANT `await Promise.all(reachable.map((recipientUserId) => createMemberJoinedFor(...)))`. APRÈS :
```ts
const results = await mapWithConcurrency(reachable, NOTIFICATION_FANOUT_CONCURRENCY, (recipientUserId) =>
  createMemberJoinedFor(deps, recipientUserId, common, snapshot, langs.get(recipientUserId) ?? 'fr'));
```
4. Même remplacement de `Promise.all(readers.map(...))` dans call-recording-ready.ts et de `Promise.all(recipients.map(...))` dans community-added.ts.

### Pourquoi cette solution

L'attente imposée aux autres routes passe de 3,7 s à 0,19 s, pour un éventail à peine plus long que personne n'attend. Écarté : une file de travaux séparée, plus lourde, inutile tant que la borne commune suffit.

### Témoin à écrire

src/services/notifications/__tests__/fanout-concurrency.test.ts (nouveau) : un double de `createNotification` compte les appels en vol (incrémente, attend un tick, décrémente) sur 100 destinataires. Pour story-comment, friend-content et member-joined, le maximum doit être ≤ 16 et le total vaut 100. Rouge avant : 100 en vol.

### Risque et compatibilité

Faible. `createNotification` attrape déjà ses erreurs. L'ordre d'arrivée des notifications n'était pas garanti. Les témoins qui vérifient le nombre d'appels restent justes.

### Correction apportée par la contre-vérification

Appliquer le correctif proposé et y ajouter les deux fan-out de mentions : construire des tâches différées (() => Promise) et les passer à settleWithConcurrency(tasks, NOTIFICATION_FANOUT_CONCURRENCY, (run) => run()). Attention : tant que `tasks` contient des promesses déjà lancées, la borne n'a aucun effet. Non examiné : broadcast-inapp-sender.ts:88.

---

## notifications-jeu-complet-3 · Chaque commentaire de premier niveau relit tous les commentaires et toutes les réactions du post, parce que la borne de 501 lignes n'atteint jamais la base

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : corrigé (ec61273a810) · **Issue** : #26460

**Où** : `src/services/notifications/fanout/story-comment.ts:63`, `src/services/notifications/fanout/story-comment.ts:93`, `src/services/notifications/fanout/row-cap.ts:31`, `src/routes/posts/commentAddedNotifications.ts:151`, `../../packages/shared/prisma/schema.prisma:2187`

**Vérifié dans le code** : services/gateway/src/services/notifications/fanout/story-comment.ts:64-105 : plus de distinct, la base lit au plus FANOUT_ENGAGEMENT_WINDOW + 1 lignes (row-cap.ts, 1 000) ; l'index PostReaction (postId, createdAt) est dans schema.prisma:2188 et dans la migration.

**Ce qui reste** : Jouer la migration 2026-12-26-hot-read-indexes.mongodb.js pour créer l'index PostReaction (postId, createdAt).

### Preuve

Les deux lectures portent `distinct: ['authorId']` (ou `['userId']`) et `take: FANOUT_ROW_CAP + 1`. Prisma sur MongoDB dédoublonne en mémoire : il lit donc tout le post, et `take` ne s'applique qu'après. Mesuré au profileur sur un post de 5 000 commentaires (40 auteurs) et 5 000 réactions : ACTUEL 180 ms, 5 000 commentaires lus et rendus, 5 000 réactions lues, triées en mémoire et rendues, pour 40 et 501 identifiants utiles. PROPOSÉ 59 ms, 1 000 + 501 documents, les mêmes 40 et 501 identifiants. `PostReaction` n'a que `[postId]` pour ce tri. L'appelant est la route de commentaire de tout post, réel ou story.

### Effet

Plus un post marche, plus chaque nouveau commentaire coûte : à 50 000 réactions, chacun ferait passer 50 000 lignes par le moteur Prisma et la mémoire de la passerelle.

### Correctif

1. row-cap.ts, ajouter :
```ts
/** Derniers gestes relus pour trouver les engagés d'un post : une borne que la BASE applique. */
export const FANOUT_ENGAGEMENT_WINDOW = 1_000;
```
2. story-comment.ts, dans les DEUX lectures : retirer la ligne `distinct: [...]` et remplacer `take: FANOUT_ROW_CAP + 1` par `take: FANOUT_ENGAGEMENT_WINDOW`. Garder `orderBy: { createdAt: 'desc' }`.
3. Juste après le `Promise.all`, dédoublonner avant tout calcul de saturation :
```ts
const commenterIds = [...new Set(previousComments.map((row) => row.authorId))].slice(0, FANOUT_ROW_CAP + 1);
const reactorIds = [...new Set(reactors.map((row) => row.userId))].slice(0, FANOUT_ROW_CAP + 1);
```
puis employer `commenterIds` et `reactorIds` là où le code lisait `previousComments` et `reactors` (longueur comparée à FANOUT_ROW_CAP comprise).
4. schema.prisma, modèle PostReaction : `@@index([postId])` devient `@@index([postId, createdAt])` (le préfixe sert toujours les lectures par postId), avec une migration dans packages/shared/prisma/migrations/ sur le modèle de 2026-12-26-hot-read-indexes.mongodb.js.

### Pourquoi cette solution

Le coût devient constant : au plus 2 000 lignes, quel que soit le post, au lieu de tout l'historique. Écarté : un `$group` en agrégation brute, qui lirait encore toutes les lignes du post côté base.

### Témoin à écrire

src/__tests__/unit/services/NotificationService.storycomments.test.ts : les `findMany` reçus n'ont plus `distinct` et portent `take: 1000` (les assertions `take: 501` sur postComment et postReaction, l.277, 358, 1116 et 1122, sont à relire : seules celles de ces deux tables changent). Ajouter : 1 000 lignes d'un même auteur ⇒ un seul destinataire. Mettre à jour story-comment-fanout-nominal-form.test.ts, qui documente l'emploi de `distinct`.

### Risque et compatibilité

Au-delà des 1 000 derniers gestes d'un post, une personne engagée depuis longtemps n'est plus prévenue. À dire dans la PR. schema.prisma est très disputé (la PR #26450 y touche aussi) : l'index peut partir dans un lot séparé, le gain sur les commentaires existe sans lui.

### Correction apportée par la contre-vérification

Déclarer le seau tronqué si `rows.length === FANOUT_ENGAGEMENT_WINDOW` OU si le nombre d'identifiants distincts dépasse le plafond, et le journaliser comme aujourd'hui. Mettre à jour le témoin de forme src/__tests__/unit/story-comment-fanout-nominal-form.test.ts. Livrer l'index PostReaction [postId, createdAt] dans un lot séparé : schema.prisma est déjà modifié par la PR #26450.

---

## notifications-jeu-complet-4 · Retirer une réaction à un message ou à un commentaire parcourt toutes les notifications de réaction de la plateforme

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : corrigé (f075c1379cd) · **Issue** : #26455

**Où** : `src/services/notifications/retractReactionNotifications.ts:177`, `src/services/notifications/reactionNotify.ts:133`, `src/socketio/handlers/CommentReactionHandler.ts:766`, `src/routes/posts/comments.ts:818`

**Vérifié dans le code** : services/gateway/src/services/notifications/retractReactionNotifications.ts (retractOneBatch) : le filtre porte le userId du destinataire pour un message ou un commentaire ; il est passé par reactionNotify.ts:129, CommentReactionHandler.ts:768 et routes/posts/comments.ts:822.

### Preuve

Le `find` brut filtre sur `type`, `actor.id`, `context.messageId` (ou les chemins du commentaire) et l'emoji, sans `userId`. Aucun index du modèle Notification ne couvre `actor.id`, `context.messageId` ni `context.commentId` : ne sont indexés que des clés commençant par `userId`, puis `createdAt`, `type`, et hors schéma `context.postId`, `metadata.repostId`, `metadata.originalPostId`. Mesuré par explain sur 12 001 notifications : message, 3 001 documents lus pour 1 rendu (index `type` seul) ; avec `userId` : 16. Commentaire, 6 000 lus pour 0 rendu ; avec `userId` : 30. Le doc-comment de `notifyReactionRemoved` affirme que lire l'auteur « ne servirait qu'à re-dériver un userId » : la mesure dit le contraire, c'est lui qui donne accès à l'index.

### Effet

Chaque personne qui retire ou change un emoji fait lire à MongoDB toutes les notifications de ce type, de tous les comptes. Le coût grandit avec la plateforme entière. Le cas nominal est le pire : quand il n'y a rien à retirer, tout est lu quand même.

### Correctif

1. retractReactionNotifications.ts, type `RemovedReaction` : ajouter `readonly recipientId?: string;`. Dans `retractOneBatch`, AVANT :
```ts
filter: {
  type: { $in: [...] },
```
APRÈS :
```ts
filter: {
  ...(removed.recipientId ? { userId: { $oid: removed.recipientId } } : {}),
  type: { $in: [...] },
```
2. reactionNotify.ts, `notifyReactionRemoved` : lire aussi l'auteur, puis le passer :
```ts
const [reactorParticipant, message] = await Promise.all([
  deps.prisma.participant.findUnique({ where: { id: params.reactorParticipantId }, select: { userId: true } }),
  deps.prisma.message.findUnique({ where: { id: params.messageId }, select: { sender: { select: { userId: true } } } }),
]);
const reactorUserId = reactorParticipant?.userId;
const recipientId = message?.sender?.userId;
if (!reactorUserId || !recipientId) return; // auteur sans compte : rien n'a été notifié
```
et ajouter `recipientId` à l'objet remis à `retract`. Corriger le doc-comment.
3. CommentReactionHandler.ts:768 : ajouter `...(thread.authorId ? { recipientId: thread.authorId } : {})` (c'est l'auteur du COMMENTAIRE). routes/posts/comments.ts : `recipientId: result.authorId`.
4. Ne PAS le passer pour un POST : cette famille est servie par l'index `context.postId` et peut avoir plusieurs destinataires.

### Pourquoi cette solution

16 lectures au lieu de 3 001 sur ce jeu, et un coût qui ne dépend plus que des notifications d'une seule personne. Écarté : deux index de plus sur Notification, une des collections les plus écrites.

### Témoin à écrire

src/services/notifications/__tests__/retractReactionNotifications.test.ts : avec `recipientId`, le filtre reçu porte `userId: { $oid: ... }` ; sans, il n'a pas de clé `userId`. reactionNotify.test.ts:200 : l'objet attendu gagne `recipientId: 'user-author'`, et le double `message.findUnique` rend `{ sender: { userId: 'user-author' } }`. Rouge avant : clé absente.

### Risque et compatibilité

Un message effacé en dur entre-temps ne rend plus d'auteur : ses notifications sont déjà retirées par la suppression du message. Onze suites citent `notifyReactionRemoved` : leur double Prisma doit servir `message.findUnique`.

**À coordonner avec** : Voisin du constat connu sur `retractMessageNotifications` (autre fichier, autre filtre). La PR #26450 touche PostService.ts, pas ces quatre fichiers.

---

## notifications-jeu-complet-5 · Un fournisseur d'e-mail qui accepte la connexion sans répondre bloque l'envoi pour toujours, et la bascule vers le suivant n'a jamais lieu

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (cba4e7dc265) · **Issue** : #26468

**Où** : `src/services/email/providers.ts:28`, `src/services/email/providers.ts:42`, `src/services/email/providers.ts:57`

**Vérifié dans le code** : services/gateway/src/services/email/providers.ts:16-19 : délai de 10 s et signal d'arrêt (bounded), posés sur les trois envois (Brevo, SendGrid, Mailgun).

### Preuve

Les trois `axios.post` n'ont ni `timeout` ni `signal`, et le dépôt ne pose aucun `axios.defaults` ni `axios.create` : la valeur d'axios est donc 0, sans limite. Joué avec les vraies fonctions contre un serveur local qui accepte et ne répond jamais : « timeout configuré : 0, signal : undefined » pour Brevo, SendGrid et Mailgun, et « toujours en attente après 6 s » pour les trois. La boucle de bascule d'EmailService (Brevo → SendGrid → Mailgun) n'avance que sur une erreur, qui n'arrive jamais.

### Effet

Brevo ralentit sans tomber : la demande de réinitialisation de mot de passe attend sous son verrou, le lien magique et le renvoi de vérification laissent la requête ouverte, et l'utilisateur ne reçoit rien alors que SendGrid était disponible. Les connexions et les promesses s'accumulent en mémoire.

### Correctif

Dans src/services/email/providers.ts, sous le logger :
```ts
/** Au-delà, le fournisseur est tenu pour muet et EmailService passe au suivant. */
export const EMAIL_PROVIDER_TIMEOUT_MS = 10_000;
const bounded = () => ({
  timeout: EMAIL_PROVIDER_TIMEOUT_MS,
  signal: AbortSignal.timeout(EMAIL_PROVIDER_TIMEOUT_MS),
});
```
Puis dans les trois configurations. AVANT :
```ts
}, {
  headers: { ... }
});
```
APRÈS :
```ts
}, {
  ...bounded(),
  headers: { ... }
});
```
Ne pas toucher EmailService.ts (dans la PR #26450) : sa boucle attrape déjà l'erreur et passe au suivant.

### Pourquoi cette solution

L'attente maximale passe de l'infini à 10 s par fournisseur, et la bascule déjà écrite sert enfin. `signal` complète `timeout`, qui dans axios ne couvre pas toutes les phases de la connexion. Écarté : une limite dans chaque appelant, à répéter et à oublier.

### Témoin à écrire

src/services/email/__tests__/providers-timeout.test.ts (nouveau) : espionner `axios.post` et vérifier que les trois fonctions passent `timeout: 10000` et un `AbortSignal`. Rouge avant : `undefined`.

### Risque et compatibilité

Doublon rare si un fournisseur a accepté l'e-mail sans répondre dans les 10 s et que le suivant l'envoie aussi. Acceptable face à un e-mail jamais reçu. Un témoin qui compare exactement la configuration axios serait à élargir.

**À coordonner avec** : PR #26450 pour EmailService.ts seulement ; providers.ts n'y est pas

---

## notifications-jeu-complet-7 · L'Atlas relit le tampon de chaque membre un par un à chaque message, même quand tout est déjà tamponné

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (4258030a2d5) · **Issue** : #26477

**Où** : `src/services/game/AtlasService.ts:129`, `src/services/game/AtlasService.ts:145`, `src/services/game/MessageGameSignals.ts:109`

**Vérifié dans le code** : services/gateway/src/services/game/AtlasService.ts:147-159 : les tampons se lisent en une seule requête et un membre déjà tamponné est sauté ; MessageGameSignals.ts passe readable: true, donc la conversation n'est plus relue.

### Preuve

`for (const receiverId of receivers) push(await this.record(...))` : un `atlasStamp.findUnique` par personne, en série. Compté sur 13 membres dont tous les tampons sont déjà posés : 15 requêtes par message (1 conversation, 1 participants, 13 tampons), pour n'écrire rien. S'y ajoute une seconde lecture de la conversation, que `MessageGameSignals` vient de faire l.109 et que `recordMessage` refait l.129.

### Effet

Un groupe de 13 personnes qui parle français : dès le deuxième message, chacun coûte 15 requêtes inutiles, pour toujours. Borné à 12 destinataires, donc mineur. Endormi dans les conversations récentes par le constat sur le régime `server` : le corriger réveille ce coût partout.

### Correctif

Dans `recordMessage` :
1. Garder la langue normalisée : `const language = atlasLanguage(params.originalLanguage); if (language === null) return [];`.
2. Ajouter le paramètre `readonly readable?: boolean` et remplacer la garde par `if (params.readable !== true && (await this.conversationIsEncrypted(params.conversationId))) return [];`. `MessageGameSignals.ts` l'appelle déjà sous `if (!encrypted)` : lui faire passer `readable: true`.
3. Lire les participants d'abord, puis une seule fois les tampons :
```ts
const people = receivers.length > ATLAS_RECEIVER_CAP ? [params.senderUserId] : [params.senderUserId, ...receivers];
const rows = await this.prisma.atlasStamp.findMany({
  where: { language, userId: { in: people } },
  select: { userId: true, sentAt: true, receivedAt: true },
});
const byUser = new Map(rows.map((row) => [row.userId, row]));
for (const userId of people) {
  const kind = userId === params.senderUserId ? 'sent' : 'received';
  const row = byUser.get(userId);
  if ((kind === 'sent' ? row?.sentAt : row?.receivedAt) != null) continue;
  push(await this.record({ ...common, userId, kind }));
}
return stamped;
```
`record()` ne change pas : il relit la ligne et reste juste en cas de course.

### Pourquoi cette solution

2 requêtes au lieu de 15 dans le cas courant. Le coût complet n'est payé qu'à la première rencontre d'une langue. Écarté : un cache en mémoire, faux dès qu'il y a deux passerelles.

### Témoin à écrire

src/services/game/__tests__/AtlasService.test.ts : 13 membres déjà tamponnés, compter les appels ⇒ `atlasStamp.findUnique` jamais appelé et `findMany` une fois (13 et 0 avant). Les témoins existants de `recordMessage` restent verts.

### Risque et compatibilité

Faible. Vérifier que le faux client (`fakeGameDb.ts`) sert `atlasStamp.findMany` avec `in`. L'expéditeur est désormais traité après la lecture des membres : sans effet visible.

**À coordonner avec** : Voisin du constat connu « chaque gain de points recalcule le bloc de jeu en 40 requêtes » (autre chemin)

---

## notifications-jeu-complet-9 · L'e-mail « nouvelle connexion » part en anglais aux utilisateurs espagnols, portugais, italiens et allemands, et sans accents aux Français

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (9c73a2bf753) · **Issue** : #26474

**Où** : `src/services/email/translations.ts:276`, `src/services/email/translations.ts:342`, `src/services/email/translations.ts:408`, `src/services/email/translations.ts:474`, `src/services/email/translations.ts:144`, `src/services/auth/new-session-email.ts:184`

**Vérifié dans le code** : L'alerte de nouvelle connexion, le type d'alerte et le résumé se lisent en espagnol, portugais, italien et allemand.

### Preuve

Le bloc `loginAlert` des langues es, pt, it et de est une copie du bloc anglais (l.210) : `subject: 'New login detected - Meeshy'`, `revokeButton: 'Disconnect all my devices'`. Les blocs voisins de chaque langue sont bien traduits (`emailChange` en es : « Confirma tu nueva dirección de correo »). Le bloc français écrit « Nouvelle connexion detectee », « a ete effectuee », « Deconnecter tous mes appareils ». `new-session-email.ts:187` résout pourtant la langue du destinataire correctement.

### Effet

C'est l'e-mail qui permet de couper un compte volé, avec un bouton. Une personne qui ne lit pas l'anglais reçoit une alerte qu'elle ne comprend pas, ou qu'elle prend pour un hameçonnage.

### Correctif

Remplacer les textes, sans toucher aux clés. Dans l'ordre subject / title / intro / deviceLabel / appLabel / locationLabel / ipLabel / timeLabel / previousTitle / revokeTitle / revokeButton / revokeExpiry / mapAlt :
- es : 'Nuevo inicio de sesión - Meeshy' / 'Nuevo inicio de sesión' / 'Se ha iniciado sesión en tu cuenta.' / 'Dispositivo' / 'Aplicación' / 'Ubicación' / 'Dirección IP' / 'Fecha y hora' / 'Último inicio de sesión conocido' / '¿No has sido tú?' / 'Desconectar todos mis dispositivos' / 'Este enlace caduca en 24 horas.' / 'Mapa'
- pt : 'Novo início de sessão - Meeshy' / 'Novo início de sessão' / 'Foi iniciada uma sessão na sua conta.' / 'Dispositivo' / 'Aplicação' / 'Localização' / 'Endereço IP' / 'Data e hora' / 'Último início de sessão conhecido' / 'Não foi você?' / 'Desligar todos os meus dispositivos' / 'Este link expira em 24 horas.' / 'Mapa'
- it : 'Nuovo accesso rilevato - Meeshy' / 'Nuovo accesso rilevato' / 'È stato effettuato un accesso al tuo account.' / 'Dispositivo' / 'Applicazione' / 'Posizione' / 'Indirizzo IP' / 'Data e ora' / 'Ultimo accesso noto' / 'Non sei stato tu?' / 'Disconnetti tutti i miei dispositivi' / 'Questo link scade tra 24 ore.' / 'Mappa'
- de : 'Neue Anmeldung erkannt - Meeshy' / 'Neue Anmeldung erkannt' / 'Bei Ihrem Konto hat eine Anmeldung stattgefunden.' / 'Gerät' / 'Anwendung' / 'Standort' / 'IP-Adresse' / 'Datum/Uhrzeit' / 'Letzte bekannte Anmeldung' / 'Waren Sie das nicht?' / 'Alle meine Geräte abmelden' / 'Dieser Link läuft in 24 Stunden ab.' / 'Karte'
- fr, à corriger : 'Nouvelle connexion détectée - Meeshy', 'Nouvelle connexion détectée', 'Une connexion a été effectuée sur votre compte.', 'Dernière connexion connue', 'Déconnecter tous mes appareils'.
Vérifier que le tutoiement ou le vouvoiement suit celui des autres blocs de la langue.

### Pourquoi cette solution

Une alerte de sécurité lisible par son destinataire, sans aucun changement de logique.

### Témoin à écrire

src/services/email/__tests__/login-alert-translated.test.ts (nouveau) : pour es, pt, it et de, `intro`, `title` et `revokeButton` diffèrent du bloc `en` (rouge avant) ; pour fr, `title` contient « détectée ».

### Risque et compatibilité

Un témoin existant peut citer l'ancien sujet : le chercher par `New login detected` et `detectee` avant de modifier.

### Correction apportée par la contre-vérification

Garder les textes es, it et fr proposés. Allemand au tutoiement : « Bei deinem Konto hat eine Anmeldung stattgefunden. », « Warst du das nicht? », « Alle meine Geräte abmelden ». Portugais du Brésil : « Novo login detectado - Meeshy », « Novo login detectado », « Foi feito um login na sua conta. », « Aplicativo », « Localização », « Data e hora », « Último login conhecido », « Não foi você? », « Desconectar todos os meus dispositivos », « Este link expira em 24 horas. », « Mapa ».

---

## notifications-jeu-complet-10 · Les compteurs quotidiens de points ne sont jamais purgés : une ligne par personne, par geste et par jour, pour toujours

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : en partie corrigé (0a4b0f0c000) · **Issue** : #26477

**Où** : `src/services/engagement/EngagementQuotas.ts:35`, `src/services/engagement/EngagementQuotas.ts:157`, `src/services/cleanupExpiredData.ts:181`

**Vérifié dans le code** : La purge des compteurs quotidiens de plus de trois jours existe et est livrée éteinte. 200 000 lignes : 89 999 comptées en 205 ms éteinte, 89 999 effacées en 1 756 ms allumée.

**Ce qui reste** : L'allumer (`ENGAGEMENT_DAY_PURGE_ENABLED=true`) est une décision du porteur, après une sauvegarde vérifiée.

### Preuve

`dayBucket(today)` crée une ligne `day:<date>` par compte et par opération plafonnée. Le catalogue en compte 19 sur 55 (compté par script). `purgeVisitBuckets` ne vise que `visit:`, et son commentaire dit que les seaux `day:` ne sont pas touchés. Les autres suppressions sont la fin de compte et le prestige. Les cinq lectures d'`engagementQuota` hors tests n'interrogent jamais un `day:` : elles visent les seaux de contenu, de reçu ou de prestige. Un `day:` ne sert donc plus une fois le jour passé. L'ampleur est une estimation, d'où « probable ».

### Effet

Avec 1 000 personnes actives qui font 8 gestes différents par jour : environ 2,9 millions de lignes mortes par an, dans une collection écrite à chaque point gagné, avec trois index à tenir et une sauvegarde qui grossit.

### Correctif

1. EngagementQuotas.ts, sous `purgeVisitBuckets` :
```ts
/** Les seaux du JOUR : lus le jour même seulement. Trois jours couvrent tous les fuseaux. */
async purgeDayBuckets(olderThanMs: number, now: Date = new Date()): Promise<number> {
  const result = await this.prisma.engagementQuota.deleteMany({
    where: { bucket: { startsWith: 'day:' }, createdAt: { lt: new Date(now.getTime() - olderThanMs) } },
  });
  return result.count;
}
```
2. cleanupExpiredData.ts : `const DAY_BUCKET_RETENTION_MS = 3 * 24 * 60 * 60 * 1000;`, puis un bloc `try/catch` identique à celui des visites, juste après lui, qui appelle `purgeDayBuckets(DAY_BUCKET_RETENTION_MS)`.
3. Corriger le commentaire de `purgeVisitBuckets`. NE PAS toucher `target:`, `content:`, `account`, `link:`, `streak:` : ils empêchent de créditer deux fois.

### Pourquoi cette solution

La collection garde trois jours de compteurs au lieu de toute l'histoire. Écarté : un index TTL sur `createdAt`, qui effacerait aussi les seaux permanents et rouvrirait des crédits déjà payés.

### Témoin à écrire

Suite d'EngagementQuotas : trois lignes, `day:` de 5 jours, `day:` d'aujourd'hui et `target:x` de 5 jours ; après l'appel, seule la première a disparu. Rouge avant : méthode absente.

### Risque et compatibilité

Le premier passage supprime beaucoup de lignes d'un coup et parcourt la collection : le lancer d'abord sur le staging. En production, c'est une purge de données : feu vert du porteur et sauvegarde vérifiée exigés par la règle du dépôt.

### Correction apportée par la contre-vérification

Couvrir les deux formes : `day:` en préfixe, et operationKey `startsWith: 'gesture:'` avec createdAt trop ancien. Placer l'appel derrière une variable d'activation fausse par défaut en production, à ouvrir après feu vert du porteur et sauvegarde vérifiée. Aucun index ne sert ce filtre : c'est un parcours complet, comme purgeVisitBuckets, à garder à cadence basse. Témoin : une ligne `gesture:` de cinq jours part, `target:` et `content:` de cinq jours restent.
