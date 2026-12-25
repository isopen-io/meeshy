# Lecture : conversations, messages, recherche, synchronisation

10 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## lecture-1 · GET /conversations, sa recherche et son décompte relisent toutes les conversations actives de la plateforme, pas seulement celles du lecteur

**Gravité** : critique · **Effort** : S · **État au 2026-12-25** : corrigé (c27b956b504) · **Issue** : #26456

**Où** : `src/routes/conversations/core-list.ts:188`, `src/routes/conversations/core-list.ts:293`, `src/routes/conversations/core-list.ts:445`, `src/routes/conversations/utils/list-viewer-scope.ts:41`, `src/routes/conversations/utils/list-viewer-scope.ts:72`, `src/routes/conversations/search.ts:134`

**Vérifié dans le code** : routes/conversations/core-list.ts:210 lit d'abord les participations du lecteur (list-viewer-scope.ts:148) ; les deux flux et le décompte (core-list.ts:426) portent sur ces identifiants, la recherche aussi (search.ts:168, list-viewer-scope.ts:190). L'ancien filtre `every` de `withUserId` a disparu. Suite dans 7b63593ed9d (lecture par parts).

### Preuve

Le `where` exprime l'appartenance par des filtres de RELATION (`participants: { some: { userId … } }`, plus `some creator` et `none creator` dans emptyDirectVisibility). Le connecteur MongoDB de Prisma les compile en $lookup Participant placés AVANT le $match : seul `isActive` réduit la collection (plan IXSCAN {isActive:1}). Profil Mongo, base de banc de 20 060 conversations dont 60 au lecteur : flux B 4 227 ms / 150 860 documents examinés / 0 rendu ; flux A 4 301 ms / 154 350 examinés / 30 rendus ; count 3 571 ms / 150 860 examinés. La recherche a la même forme : 4 719 ms / 150 910 examinés.
Mesure isolée du correctif (client Prisma, médiane de 3), même `where` avec `id: { in: idsDuLecteur }` ajouté : clés de rang 5 745 -> 161 ms, mêmes ids dans le même ordre ; count 3 993 -> 33 ms ; lecture des 60 ids par l'index [userId,isActive] 2 ms. Recherche : 3 622 -> 42 ms, même résultat (1 ligne sur ce jeu).
Mesure HTTP de bout en bout avec ce correctif ET celui du constat suivant, sur une copie patchée du dist : `GET /conversations?limit=30&offset=0` 16 901 -> 536 ms, `offset=30` 7 770 -> 560 ms ; corps `data` et `pagination` identiques octet pour octet. Selon le nombre de conversations actives sur la plateforme : 1 060 -> 7 485 ms contre 569 ; 5 060 -> 10 071 ms contre 1 072.
Commande : `node <banc>/lecture/ab.cjs '/conversations?limit=30&offset=0'` (4 cœurs partagés, Node 22, MongoDB local).

### Effet

L'ouverture de l'application lit la liste. Son coût grandit avec le nombre TOTAL de conversations de la plateforme, pas avec celles de la personne : chaque inscription ralentit tout le monde, et quelques ouvertures simultanées saturent MongoDB. La recherche de conversations subit la même loi.

### Correctif

1. Dans `src/routes/conversations/utils/list-viewer-scope.ts`, ajouter :
```ts
/** Les conversations où ce lecteur est actif, lues par l'index [userId, isActive]. SUR-ENSEMBLE : le `where` complet reste juge. */
export async function viewerConversationIds(prisma: Pick<PrismaClient, 'participant'>, userId: string): Promise<string[]> {
  const rows = await prisma.participant.findMany({ where: { userId, isActive: true }, select: { conversationId: true } });
  return [...new Set(rows.map((row) => row.conversationId))];
}
```
2. Dans `core-list.ts:188` :
```ts
// AVANT
const whereClause: Prisma.ConversationWhereInput = conversationListScope(userId);
// APRÈS
const whereClause: Prisma.ConversationWhereInput = conversationListScope(userId);
whereClause.id = { in: await viewerConversationIds(prisma, userId) };
```
Ne retirer AUCUNE clause existante : `id in` ne fait que réduire ce que les $lookup parcourent. Les deux flux de `list-rank.ts` et le `count` de la ligne 445 en profitent, puisqu'ils partagent `whereClause`.
3. Dans `search.ts`, juste avant `readPageWithOwnClocks`, lire `const mine = await viewerConversationIds(prisma, userId);` et ajouter EN TÊTE du tableau `AND` : `{ OR: [{ id: { in: mine } }, { type: { in: ['public', 'global'] } }] }`. Garder la clause PARTICIPATION_VIVANTE qui suit.
4. Au passage, dans la branche `withUserId` (core-list.ts:196-210) : supprimer l'affectation `whereClause.participants = { every: … }` et le `delete whereClause.participants` final. Ne garder que `whereClause.AND = [{ participants: { some: { userId: withUserId, isActive: true } } }]`. Le `every` est construit puis jeté, et le `delete` retire aussi le périmètre de base du lecteur (ban, suppression pour soi).

### Pourquoi cette solution

Avant : 3 lectures qui examinent chacune environ 7,5 documents par conversation de la plateforme. Après : 1 lecture indexée des N adhésions, puis les mêmes requêtes sur N documents. Le `where` d'origine étant conservé, l'ensemble rendu ne peut pas changer : c'est vérifié octet pour octet. Alternatives écartées : aucun index n'aide, car le filtre porte sur le résultat d'un $lookup ; dénormaliser les membres dans Conversation demanderait une migration et de nouveaux écrivains ; un cache Redis masquerait le coût au premier accès et ajouterait une invalidation.

### Témoin à écrire

`src/__tests__/unit/routes/conversation-list-scoped-by-membership.test.ts` : monter la route avec un double Prisma dont `participant.findMany` rend deux conversations, puis asserter que CHAQUE appel à `conversation.findMany` et à `conversation.count` porte `where.id.in` égal à ces deux ids (en descendant dans AND, car `list-rank` enveloppe le `where`). Rouge avant : `id` est absent. Deuxième cas pour `?withUserId=` : le `where` porte encore la clause `deletedForMe`. Rouge avant : elle est supprimée. Même assertion sur `/conversations/search`, où la clause est `OR [id in, type in]`.

### Risque et compatibilité

Faible. Les suites de la liste ont un double `participant.findMany` : il doit rendre des lignes portant `conversationId`. Un invité garde le même comportement, car le filtre `userId` est celui d'aujourd'hui. Aucun changement de réponse, donc aucun effet sur les clients.

---

## lecture-2 · Pour afficher 30 aperçus, la liste charge tous les messages et tous les membres des 30 conversations : un `take` imbriqué est appliqué en mémoire

**Gravité** : critique · **Effort** : M · **État au 2026-12-25** : en partie corrigé (f2b6e457509) · **Issue** : #26456

**Où** : `src/routes/conversations/core-selects.ts:372`, `src/routes/conversations/core-selects.ts:388`, `src/routes/conversations/core-selects.ts:403`, `src/routes/conversations/core-list.ts:293`, `src/routes/conversations/search.ts:168`, `src/routes/conversations/search.ts:194`, `src/routes/users/preferences.ts:231`

**Vérifié dans le code** : La liste (core-list.ts:282) et la recherche (search.ts:243) lisent un aperçu par conversation et 200 membres au plus, via utils/list-rows.ts:64-65. Mais routes/users/preferences.ts:231-234 garde le `take` imbriqué sur `messages` et `participants` pour cinq conversations.

**Ce qui reste** : Appliquer la même lecture à GET /users/me/dashboard-stats (routes/users/preferences.ts:231).

### Preuve

`conversationListQuerySelect` porte `messages: { …, take: 1 }` et `participants: { …, take: 5 }`. Avec plusieurs parents, le connecteur MongoDB de Prisma lit TOUTES les lignes enfants puis tronque dans le moteur. Profil de `GET /conversations?limit=30` : environ 66 900 messages transférés, un premier lot puis des getMore de 16,7 + 16,7 + 16,7 + 4,1 Mo, soit environ 54 Mo pour 30 aperçus ; 3 490 participants (722 Ko) pour environ 57 servis ; et un $lookup MessageAttachment par message à cause de `_count.attachments`.
Mesure isolée sur la même page de 30 ids (médiane de 3) : select complet 6 053 ms ; sans `messages` 231 ms ; sans `messages` ni `participants` 16 ms. Remplacement : 30 `findFirst` indexés (id seul) + 1 `findMany id in` = 50 ms ; participants par 30 `findMany take 5` = 35 ms. Un `aggregateRaw` avec $lookup + $limit rend les mêmes 30 messages (comparés par id) en 13 ms.
Même forme sur la page delta `?updatedSince=` : 5 925 ms, dont 4 getMore Message pour environ 54 Mo. La même forme existe sur `GET /users/me/dashboard-stats`.

### Effet

Un seul membre d'un salon de 30 000 messages fait transiter environ 54 Mo de MongoDB vers la passerelle à chaque ouverture de sa liste. Mémoire et boucle d'événements de TOUS les utilisateurs en pâtissent. Le coût suit l'historique : il ne baisse jamais. Il domine même quand la plateforme est petite : 7,5 s avec 1 060 conversations actives.

### Correctif

1. Créer `src/routes/conversations/utils/list-rows.ts` :
```ts
export async function readConversationListRows(prisma: PrismaClient, userId: string, query: RowsQuery): Promise<ConversationListRow[]> {
  const { messages, participants, ...bare } = conversationListQuerySelect(userId);
  const rows = await prisma.conversation.findMany({ ...query, select: bare });
  const [lastIds, members] = await Promise.all([
    Promise.all(rows.map((c) => prisma.message.findFirst({ where: { AND: [{ conversationId: c.id }, messages.where] }, orderBy: messages.orderBy, select: { id: true } }))),
    Promise.all(rows.map((c) => prisma.participant.findMany({ where: { conversationId: c.id, ...participants.where }, take: participants.take, select: participants.select }))),
  ]);
  const ids = lastIds.flatMap((m) => (m ? [m.id] : []));
  const previews = new Map((await prisma.message.findMany({ where: { id: { in: ids } }, select: messages.select })).map((m) => [m.id, m]));
  return rows.map((c, i) => {
    const preview = lastIds[i] ? previews.get(lastIds[i]!.id) : undefined;
    return { ...c, participants: members[i], messages: preview ? [preview] : [] };
  }) as ConversationListRow[];
}
```
2. Dans `core-list.ts:293` :
```ts
// AVANT
readRows: ({ where, orderBy, skip, take }) => prisma.conversation.findMany({ where, orderBy, skip, take, select: conversationListQuerySelect(userId) }),
// APRÈS
readRows: (query) => readConversationListRows(prisma, userId, query),
```
La forme de ligne est inchangée : rien d'autre ne bouge dans le handler.
3. Garder `conversationListQuerySelect` tel quel : c'est la source que lit `conversation-list-select-parity.test.ts`.
4. Appliquer le même découpage à `search.ts` (retirer `messages` et `participants` de l'`include`, les relire par conversation) et à `users/preferences.ts:231`. Aucun appelant de cette dernière route n'a été trouvé dans apps/ : elle passe en dernier.
5. Règle à écrire dans `services/gateway/CLAUDE.md` : jamais de `take` sur une relation to-many dans un `findMany` qui rend plusieurs parents.

### Pourquoi cette solution

Avant, le volume lu est la somme de tous les messages des conversations de la page. Après, il est de 30 aperçus, 30 lectures indexées d'une ligne et au plus 150 participants. La mesure HTTP (16 901 -> 536 ms, réponse identique) inclut ce correctif. `findFirst` typé est préféré à `aggregateRaw`, plus rapide (13 ms), car il garde le `where` partagé `withoutCaptureNotices` au lieu d'en recopier la règle en JSON brut. Dénormaliser `lastMessageId` sur Conversation demanderait de tenir tous les écrivains (suppression, purge, avis de capture).

### Témoin à écrire

`src/__tests__/unit/routes/conversation-list-rows-bounded.test.ts` : appeler `readConversationListRows` avec un double Prisma et asserter que (a) le `select` passé à `conversation.findMany` ne contient ni `messages` ni `participants`, (b) `message.findFirst` est appelé une fois par conversation, (c) la ligne rendue a la forme `{ messages: [aperçu], participants: [≤5] }`. Ajouter un cliquet de source : aucun `findMany` de `src/routes/conversations` ne passe `conversationListQuerySelect(...)` directement en `select`. Rouge avant : `core-list.ts` le fait.

### Risque et compatibilité

Environ 60 petites requêtes parallèles remplacent 2 énormes : le pool Prisma les sérialise au besoin (mesuré : 50 + 35 ms). Six suites citent ces selects (capture-notice-served-surfaces, preferences-dashboard, select-parity, reader-preferences-wire, container-settings, message-request) : leurs doubles doivent servir `message.findFirst` et `participant.findMany`. Réponse inchangée pour les clients.

---

## lecture-3 · Le recalcul des statistiques d'une conversation charge tout l'historique en une lecture : 204 secondes pour 30 000 messages

**Gravité** : critique · **Effort** : S · **État au 2026-12-25** : corrigé (a956a5da6a2) · **Issue** : #26457

**Où** : `src/services/ConversationMessageStatsService.ts:512`, `src/services/ConversationMessageStatsService.ts:139`, `src/services/ConversationMessageStatsService.ts:365`, `src/services/conversations/messageStatsAggregate.ts:277`

**Vérifié dans le code** : services/ConversationMessageStatsService.ts:492 lit par pages (`take: FOLD_PAGE`) et `scan` (ligne 566) n'utilise plus que ce chemin ; `joinOrStart` (ligne 558) fait partager un même recalcul aux lecteurs simultanés.

### Preuve

`recompute()` fait `prisma.message.findMany({ where: { conversationId, deletedAt: null }, select: { …FOLDABLE_MESSAGE_SELECT, …BORN_MASKED_SELECT } })` sans `take`. Les relations `sender`, `attachments` et `userDeletions` sont alors relues avec un filtre `$or` d'un `$eq` par message (une agrégation UserMessageDeletion observée en cours pendant plus de 96 s).
Mesure HTTP : `GET /conversations/:id/stats` sur 30 000 messages, sans ligne de stats : 200 après 204 293 ms (journal de la passerelle de banc).
Le coût est superlinéaire. Lecture + `userDeletions` seul : 2 000 messages 1,5 s ; 4 000 : 10,6 s ; 8 000 : 29,7 s.
Correctif mesuré, pages de 500 avec les fonctions `foldMessageStats` et `mergeFoldedStats` du dépôt : 3 000 messages 1 745 -> 544 ms, résultat identique ; 500 messages 130 -> 86 ms, résultat identique ; 30 000 messages en 6 440 ms. Commande : `node <banc>/lecture/t7.cjs`.

### Effet

La première personne qui ouvre les statistiques d'un grand salon, ou le premier message envoyé dans une conversation dont la ligne de stats manque (ligne 139), lance ce balayage. La route ne répond pas pendant plusieurs minutes, MongoDB est occupé, et tout l'historique est en mémoire. Un second appel pendant ce temps lance un second balayage : rien ne mutualise. `recomputeIfTracked` (maintenance, réparation d'expéditeurs, masque illisible) passe par le même code.

### Correctif

Dans `recompute()`, remplacer la lecture unique par la boucle que `foldFlooredWindow` utilise déjà dans le même fichier :
```ts
// APRÈS
const folded = await withOrphanedSenderRepair({ prisma, conversationIds: [conversationId] }, async () => {
  const pages: FoldedMessageStats[] = [];
  let after: string | null = null;
  for (;;) {
    const page = await prisma.message.findMany({
      where: { conversationId, deletedAt: null, ...(after ? { id: { gt: after } } : {}) },
      select: { id: true, ...FOLDABLE_MESSAGE_SELECT, ...BORN_MASKED_SELECT },
      orderBy: { id: 'asc' },
      take: FLOORED_FOLD_PAGE,
    });
    if (page.length === 0) break;
    pages.push(foldMessageStats(page.filter((line) => !isBornMasked(line)) as unknown as readonly FoldableMessage[]));
    if (page.length < FLOORED_FOLD_PAGE) break;
    after = page[page.length - 1].id;
  }
  return mergeFoldedStats(pages);
});
```
ATTENTION : `id: true` est OBLIGATOIRE dans le `select`. Il est absent aujourd'hui ; sans lui `after` reste vide et la boucle ne finit jamais (faute commise sur le banc). Le tableau `pages` reste DANS la lambda : une réparation d'expéditeur rejoue la lecture depuis le début.
Puis mutualiser les recalculs simultanés : `private readonly inFlight = new Map<string, Promise<Record<string, unknown>>>();`. `recompute` rend la promesse présente, sinon enregistre la sienne et la retire dans `finally`.

### Pourquoi cette solution

Temps : environ 32 fois moins sur 30 000 messages (204 s HTTP contre 6,4 s de lecture et de pli), et croissance linéaire. Mémoire : 500 lignes à la fois plus un pli par page. Aucune nouvelle logique : `mergeFoldedStats` sert déjà les lecteurs à plancher, et l'égalité est vérifiée sur 500 et 3 000 messages. Alternative écartée : une agrégation Mongo devrait réécrire en BSON le comptage des mots, des genres de pièces et des lignes masquées, donc créer une seconde définition de chaque compteur.

### Témoin à écrire

Dans `src/__tests__/unit/services/ConversationMessageStatsService.test.ts`, avec un double `message.findMany` qui honore `take` et `id.gt` sur 1 200 messages : (a) chaque appel porte `take: 500` et aucun n'en manque ; (b) `upsert.create.totalMessages` vaut 1 200 ; (c) deux `recompute` simultanés ne font qu'UNE série de lectures. Rouge avant : un seul appel sans `take`, et deux séries.

### Risque et compatibilité

Un message créé pendant le parcours peut être compté par la page et par `onNewMessage` : même fenêtre de course qu'aujourd'hui, mais plus courte. Les doubles actuels qui rendent un tableau fixe restent verts tant qu'il contient moins de 500 lignes.

---

## lecture-4 · Ouvrir une conversation trie tout son historique en mémoire : l'ordre (createdAt, id) n'est couvert par aucun index

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (c4addbb48), actif après la migration d'index · **Issue** : #26461

**Où** : `../../packages/shared/prisma/schema.prisma:1436`, `src/routes/conversations/messages-cursor-window.ts:104`, `src/routes/conversations/messages-list.ts:516`

**Vérifié dans le code** : packages/shared/prisma/schema.prisma:1436 déclare (conversationId, deletedAt, createdAt, id), et la migration 2026-12-26-hot-read-indexes.mongodb.js:47 crée cet index.

**Ce qui reste** : Jouer la migration.

### Preuve

`totalMessageOrderBy` rend `[createdAt desc, id desc]`, mais l'index est `[conversationId, deletedAt, createdAt]`, sans `id`. MongoDB examine alors toutes les lignes. Profil de `GET /conversations/:id/messages?limit=50` sur 30 000 messages : `docsExamined 30000, nreturned 50, hasSortStage true`.
Mesure Prisma (médiane de 7), avant puis après création de `{conversationId:1, deletedAt:1, createdAt:1, _id:1}` sur la même base : page 1 269 -> 4 ms ; page suivante (keyset) 170 -> 5 ms ; mêmes lignes dans le même ordre. Contrôle : `orderBy createdAt` seul, sur l'index actuel, 3 ms. C'est donc bien la clé de départage qui coûte.
Commande : `node <banc>/lecture/t6.cjs`.

### Effet

Chaque ouverture et chaque défilement d'une conversation paie un tri de tout l'historique. Le coût suit l'âge de la conversation. Le salon commun, que tous rejoignent, est le pire cas, multiplié par tous ses lecteurs.

### Correctif

1. `packages/shared/prisma/schema.prisma:1436` :
```prisma
// AVANT
@@index([conversationId, deletedAt, createdAt])
// APRÈS
@@index([conversationId, deletedAt, createdAt, id])
```
2. Écrire `packages/shared/prisma/migrations/2026-12-26-message-page-index.mongodb.js` sur le modèle de `2026-12-24-translation-request-indexes.mongodb.js` (DRY_RUN, reconnaissance par CLÉ, idempotente) : collection `Message`, clé `{ conversationId: 1, deletedAt: 1, createdAt: 1, _id: 1 }`, nom `Message_conversationId_deletedAt_createdAt_id_idx`, non unique. Jamais `prisma db push` (#9035).
3. Jouer la migration sur staging, vérifier par `explain` l'absence d'étage SORT, puis demander le feu vert du porteur pour la production.
4. Dans une migration SUIVANTE seulement, retirer l'ancien index à trois clés : c'est un préfixe du nouveau.

### Pourquoi cette solution

Le nouvel index sert l'ordre exact demandé et reste le préfixe de tout ce que servait l'ancien : une fois l'ancien retiré, le coût d'écriture reste d'un seul index. Alternative écartée : retirer `id` du tri rendrait la vitesse mais ramènerait les lignes sautées quand deux messages partagent une milliseconde (#16684).

### Témoin à écrire

Étendre `src/__tests__/unit/routes/messages-cursor-window.test.ts` : lire `schema.prisma`, extraire les `@@index` du modèle Message, et asserter qu'il en existe un qui commence par `conversationId, deletedAt` suivi exactement des champs de `totalMessageOrderBy({ createdAt: 'desc' })`. Rouge avant : `id` manque.

### Risque et compatibilité

La construction de l'index en production ajoute de la charge pendant sa durée ; elle ne bloque pas les écritures sous MongoDB 8. Additif, donc sans effet sur les clients.

**À coordonner avec** : PR #26450 modifie aussi packages/shared/prisma/schema.prisma (45 lignes, autres modèles) : conflit textuel possible, pas sémantique

---

## lecture-5 · Chaque page de messages charge les accusés de tous les membres pour les 50 messages, alors que les clients ne les affichent que sur leurs propres messages

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26457

**Où** : `src/routes/conversations/messages-list.ts:691`, `src/routes/conversations/messages-list-reader-state.ts:18`, `src/services/messaging/readStatusSummaries.ts:140`

**Vérifié dans le code** : routes/conversations/messages-list.ts:691 passe encore toute la page à `loadMessageReadStatusMap`, et services/messaging/readStatusSummaries.ts:154 lit les accusés de tous les membres pour tous ces messages.

### Preuve

`summarizeMessages` lit tous les participants actifs, tous les curseurs, et toutes les lignes `MessageStatusEntry` des 50 messages (une par message ET par lecteur), puis construit pour chaque message des ensembles de la taille de l'effectif.
Mesure de `GET /conversations/:id/messages?limit=50` dans un salon de 3 000 membres, selon le nombre de lecteurs ayant une ligne d'accusé (médiane de 5) : aucun autre 371 ms ; 300 lecteurs 560 ms (15 000 lignes, 2 Mo) ; 1 000 lecteurs 1 386 ms (50 000 lignes, 6,8 Mo). La réponse servie pèse 105 Ko dans tous les cas.
Correctif mesuré sur la passerelle patchée (médiane de 9) : 1 353 -> 213 ms ; avec l'index du constat précédent 103 ms. Seuls `deliveredCount`, `readCount` et `recipientCount` des messages des AUTRES changent (0). La page mesurée ne contenait aucun message du lecteur : c'est le cas nominal d'un salon.
Usage client lu : iOS ne résout l'état de livraison que si `message.isMe` (`BubbleContentBuilder.swift:346`) ; sa feuille de détail relit `readStatusData` par sa propre route et n'utilise `message.readCount` qu'en attendant.

### Effet

Le coût est le produit messages x lecteurs. Plus le salon commun est lu, plus il est lent à ouvrir pour tous, et le calcul des ensembles occupe la boucle d'événements de la passerelle.

### Correctif

Dans `messages-list.ts:691` :
```ts
// AVANT
const readStatusMap = await loadMessageReadStatusMap(prisma, conversationId, messages, authRequest.authContext);
// APRÈS
const ownMessages = messages.filter((message: { senderId: string }) => message.senderId === currentParticipantId);
const readStatusMap = await loadMessageReadStatusMap(prisma, conversationId, ownMessages, authRequest.authContext);
```
`loadMessageReadStatusMap` rend déjà une carte vide sans requête quand la liste est vide, et la projection retombe déjà sur `?? 0` / `?? null` (messages-list-query.ts:581-589). Rien d'autre à changer. Vérifier avant la fusion, sur Android et sur le web, qu'aucune bulle REÇUE ne peint un accusé.

### Pourquoi cette solution

Le travail passe de 50 x N à (messages du lecteur) x N, donc zéro dans la plupart des pages d'un salon, sans changer la règle de confidentialité ni écrire d'agrégat. Alternative écartée pour l'instant : agréger en base demanderait de réécrire en pipeline la bascule d'exactitude, le repli par curseur et la réciprocité des traces.

### Témoin à écrire

`src/__tests__/unit/routes/messages-list-read-status-own-only.test.ts` : page de trois messages dont un du lecteur ; asserter que `messageStatusEntry.findMany` est appelé avec `messageId.in` égal au seul id du lecteur, et que le message du lecteur garde ses compteurs. Rouge avant : les trois ids. Second cas, aucun message du lecteur : `messageStatusEntry.findMany` n'est pas appelé pour les accusés.

### Risque et compatibilité

Les compteurs des messages reçus deviennent 0 sur la page : un client qui les afficherait montrerait « envoyé ». iOS vérifié ; web (`apps/web/src/lib/view/message.ts`) et Android (`BubbleContentBuilder.kt`) consomment les mêmes champs et doivent être relus avant livraison. Les suites qui assertent ces compteurs sur un message reçu sont à adapter.

---

## lecture-6 · GET /sync sert un effectif de 0 à toutes les conversations : il lit une colonne que le code courant n'écrit pas

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (9fe26f68fad) · **Issue** : #26457

**Où** : `src/routes/sync/conversations.ts:83`, `src/routes/sync/conversations.ts:346`, `src/routes/conversations/utils/active-member-count.ts:1`, `src/routes/links/user.ts:178`, `src/routes/links/user.ts:658`

**Vérifié dans le code** : L'effectif se compte dans les membres présents : synchronisation (routes/sync/conversation-member-counts.ts), liens de partage (routes/links/user.ts) et bannière d'invitation (services/notifications/content-detail.ts). Plus aucun lecteur servi de la colonne Conversation.memberCount.

### Preuve

`syncConversationSelect` porte `memberCount: true`, la colonne `Conversation.memberCount Int @default(0)`. Grep sur les écritures du service : seuls `migrations/migrate-from-legacy.ts:259` et `open-external-conversation.ts:120` (valeur 1) la posent ; aucun `increment`. `active-member-count.ts` le dit lui-même : « La colonne n'est pas en retard : elle est morte ».
Mesuré sur le même compte : `GET /sync?collections=conversations` rend 60 lignes, `memberCount` distincts = [0], types direct, group et global ; `GET /conversations` rend au même instant `global:199, direct:2, direct:2`.
Côté clients : iOS écrit `fusion.memberCount = recue.memberCount` (`ConversationDeltaRules.swift:24`) et appelle `/sync` avec `collections: ["conversations"]` au delta comme au chargement complet ; Android écrit `serverMemberCount = row.memberCount ?: existing` (`ConversationDeltaRules.kt:69`), et 0 n'est pas nul.

### Effet

Après un rattrapage, un groupe déjà en cache passe à 0 membre sur iOS et Android. iOS masque alors l'effectif (`if conversation.memberCount > 1`, `> 0`) et passe 0 comme nombre de participants actifs à l'écran de conversation. La valeur ne revient que si la ligne est relue par la route riche. La liste des liens de partage sert la même colonne.

### Correctif

Dans `src/routes/sync/conversations.ts`, garder `memberCount: true` dans le `select` (le vocabulaire `?fields=` en dérive) mais servir le compte réel. Après `changedRowsRaw` :
```ts
const counted = changedRowsRaw.some((row) => row.memberCount !== undefined)
  ? await prisma.participant.groupBy({ by: ['conversationId'], where: { conversationId: { in: changedRowsRaw.map((row) => row.id) }, isActive: true }, _count: { _all: true } })
  : [];
const activeByConversation = new Map(counted.map((row) => [row.conversationId, row._count._all]));
const roleByConversation = new Map(membership.memberships.map((m) => [m.conversationId, m.role ?? null]));
```
puis, dans le `map` qui construit `changedRows`, pour un compte inscrit :
```ts
memberCount: presentMemberCount(activeByConversation.get(row.id) ?? 0, {
  viewerSeesExactCount: canViewExactMemberCount({ platformRole: opts.platformRole ?? null, conversationRole: roleByConversation.get(row.id) ?? null }),
}).memberCount,
```
seulement si `row.memberCount !== undefined`. Les deux fonctions viennent de `@meeshy/shared/utils/member-visibility`. Ajouter `platformRole` aux options de `syncConversations` et le passer depuis `sync/index.ts:382` (`authContext.registeredUser?.role ?? null`). L'invité garde le retrait actuel.
Même remplacement dans `routes/links/user.ts` : `_count: { select: conversationActiveMemberCountSelect }` au lieu de la colonne.

### Pourquoi cette solution

Une requête par page, mesurée à 32 ms pour 60 conversations dont une de 3 000 membres, et le même plafond de 199 que la liste. Retirer simplement le champ ne réparerait pas l'iOS installé : il retomberait sur `participants?.count`, que `/sync` sert vide pour un groupe, donc encore 0. Entretenir la colonne demanderait d'instrumenter toutes les arrivées et tous les départs, avec un risque de dérive permanent.

### Témoin à écrire

Dans `src/__tests__/unit/routes/sync-collections.test.ts` : une conversation dont la colonne vaut 0 et dont `participant.groupBy` rend 12 doit être servie avec `memberCount: 12`. Rouge avant : 0. Second cas : 250 membres et lecteur simple membre => 199. Les doubles de `sync-guest-10205.test.ts` servent 42 par la colonne : c'est ce qui cachait le défaut ; ils doivent servir le `groupBy`.

### Risque et compatibilité

Le corps de `/sync` change une fois : son ETag aussi, donc un seul rechargement par client. Les clients en service sont réparés sans mise à jour. Au-delà de 199, Android affichera « 199 » sans le « + » tant que `memberCountCapped` n'est pas ajouté au schéma et lu par lui.

---

## lecture-7 · La recherche ne lit les traductions que des 200 messages candidats les plus récents et annonce qu'il n'y a rien d'autre

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : à faire · **Issue** : #26457

**Où** : `src/routes/conversations/messages-list-views.ts:301`, `src/routes/conversations/messages-list-views.ts:323`, `src/routes/conversations/messages-search.ts:269`, `src/routes/conversations/messages-search.ts:281`

**Vérifié dans le code** : routes/conversations/messages-list-views.ts:301 et 344 gardent la fenêtre de 200 messages traduits, et routes/conversations/messages-search.ts:281 garde `take: 200`. Aucune recherche en base dans les traductions.

### Preuve

Les deux surfaces lisent les messages dont le contenu ne contient PAS le terme, triés par date décroissante, avec `take: 200`, puis filtrent `translations` en mémoire. Au-delà des 200, aucune traduction n'est lue et rien ne le dit.
Témoin : le même mot posé dans une traduction du 51e et du 901e message le plus récent d'un salon de 30 000. `GET …/messages/search?q=zygomatique` : 1 trouvé, ancien absent, `hasMore: false, nextCursor: null`. `GET …/messages?view=search&q=zygomatique` : 1 trouvé, ancien absent, `hasMore: false`.
Une agrégation Mongo qui teste le terme dans toutes les traductions trouve les deux : 843 ms de médiane, 202 ms au minimum, sur 30 000 messages. Aujourd'hui, le balayage de contenu coûte déjà 1,7 à 5 s sur cette base.
Commande : `node <banc>/lecture/t12.cjs`.

### Effet

Une personne qui cherche un mot qu'elle a lu dans SA langue, dans une conversation écrite dans une autre, ne le retrouve que s'il est récent. L'application affirme qu'il n'existe pas.

### Correctif

1. Dans `messages-list-views.ts`, ajouter une fonction qui ne rend que des IDS CANDIDATS :
```ts
export async function messageIdsWithTranslatedTerm(prisma: Pick<PrismaClient, 'message'>, input: { conversationId: string; term: string; before: Date | null; limit: number }): Promise<string[]> {
  const pattern = input.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rows = await prisma.message.aggregateRaw({ pipeline: [
    { $match: { conversationId: { $oid: input.conversationId }, deletedAt: null, ...(input.before ? { createdAt: { $lt: { $date: input.before.toISOString() } } } : {}) } },
    { $sort: { createdAt: -1 } },
    { $match: { $expr: { $anyElementTrue: { $map: {
      input: { $objectToArray: { $ifNull: ['$translations', {}] } },
      in: { $and: [{ $ne: ['$$this.v.isEncrypted', true] }, { $regexMatch: { input: { $ifNull: ['$$this.v.text', ''] }, regex: pattern, options: 'i' } }] },
    } } } } },
    { $limit: input.limit },
    { $project: { _id: 1 } },
  ] }) as unknown as ReadonlyArray<{ _id: { $oid: string } }>;
  return rows.map((row) => row._id.$oid);
}
```
2. Dans les deux `findMany` de candidats traduits, remplacer `take: 200` et `translations: { not: { equals: null } }` par `id: { in: ids }`, et GARDER la base Prisma, `applyHistoryFloor` et `applyPersonalHistoryHiding` : ce sont elles qui décident ce que le lecteur a le droit de voir.
3. Appeler avec `limit` = taille voulue + 200, pour absorber ce que les gardes retirent. Si la base rend exactement `limit` ids, poser `hasMore: true`.
4. Le filtre JavaScript reste, comme second contrôle. Vérifier sur staging qu'aucune valeur de `translations` n'est une simple chaîne : `$$this.v.text` rend alors vide et le message serait manqué, comme la forme `content` que le filtre actuel accepte aussi (ajouter `$$this.v.content` au besoin).

### Pourquoi cette solution

La fenêtre de 200 porte sur les messages LUS ; ici la limite porte sur les messages TROUVÉS, donc la recherche est complète. On cesse aussi de transférer 200 cartes de traductions entières par requête. Monter 200 à 5 000 ne ferait que déplacer le trou en multipliant le transfert. Un index texte ne couvre pas une carte à clés dynamiques sans changer le modèle.

### Témoin à écrire

`src/__tests__/unit/routes/messages-search-translated-beyond-window.test.ts` : double Prisma dont `aggregateRaw` rend l'id d'un message situé après les 200 récents ; asserter que la route le sert et que le `findMany` final porte `id.in` ET le plancher d'historique. Rouge avant : `aggregateRaw` n'est jamais appelé et le message manque. Second cas : un id candidat antérieur au plancher n'est pas servi.

### Risque et compatibilité

`aggregateRaw` contourne les gardes Prisma : ne JAMAIS servir ses lignes, seulement ses ids relus par la requête gardée. Garder la préparation du terme faite par `pattern` ci-dessus. Réponse de même forme.

**À coordonner avec** : #26229 (recherche dans une conversation chiffrée au repos) touche les mêmes fonctions : traiter les deux dans le même lot

---

## lecture-8 · Compter les non-lus d'un lecteur ramène toutes les lignes non lues en mémoire au lieu de demander un compte

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (6d6fcec84e2) · **Issue** : #26457

**Où** : `src/services/unreadCountsCore.ts:127`, `src/services/unreadCountsCore.ts:147`, `src/services/MessageReadStatusService.ts:493`, `src/socketio/emitUnreadCountsToRecipients.ts:218`

**Vérifié dans le code** : services/gateway/src/services/unreadCountsCore.ts : un lecteur seul lit 200 lignes au plus, puis sa fenêtre se compte dans la base ; 493,5 → 75,9 ms sur 28 883 messages.

### Preuve

`measureUnreadCounts` fait `message.findMany({ where: { conversationId, deletedAt: null, createdAt > plancher }, select: 6 colonnes })` sans `take`, puis compte en JavaScript.
Mesure (client Prisma, médiane de 5) pour UN lecteur : 30 000 messages dans la fenêtre 391 ms, contre 58 ms par `message.count` avec `senderId: { not: lui }` ; même résultat, 29 925. Sur 1 440 non-lus : 21 -> 5 ms.
Le profil de `GET /conversations` montre 30 de ces lectures par page, jusqu'à 1 440 lignes chacune.
L'éventail d'un message neuf (`emitUnreadCountsToRecipients`) appelle la même fonction pour tous les destinataires avec le plancher le PLUS ANCIEN : 3 000 lecteurs dont un qui n'a jamais lu = 377 ms et 30 000 lignes. Son propre commentaire dit que ce chemin est attendu en ligne dans la diffusion.
Commande : `node <banc>/lecture/t11.cjs`.

### Effet

Une personne qui ne lit jamais le salon commun fait relire, à chaque ouverture de sa liste, tout ce qui y a été écrit depuis son arrivée. Et tant qu'un seul membre est dans ce cas, chaque message envoyé dans ce salon relit la même fenêtre avant la fin de sa diffusion.

### Correctif

Dans `unreadCountsCore.ts`, au début du `try` de `measureUnreadCounts`, ajouter le chemin d'un lecteur seul :
```ts
const [only] = floors;
if (floors.length === 1 && only !== undefined && only.hiddenMessageIds === null) {
  const scope = { conversationId, deletedAt: null, ...(only.floorMs !== null ? { createdAt: { gt: new Date(only.floorMs) } } : {}) };
  const notice = await prisma.message.findFirst({
    where: { ...scope, messageSource: 'system', messageType: 'system', expiresAt: { not: null } },
    select: { id: true },
  });
  if (notice === null) {
    const unread = await prisma.message.count({ where: { ...scope, senderId: { not: only.id } } });
    return unreadCountsMeasured(new Map([[only.id, unread]]));
  }
}
```
Dès qu'un avis de capture est présent ou qu'un message est masqué, le chemin actuel reprend, inchangé. La sonde reproduit exactement `isCaptureNoticeCandidate` et a été mesurée à 3 ms. Une erreur tombe dans le `catch` existant, qui rend le verdict « non prouvé ».
La liste, le badge de push, l'accusé et l'ouverture passent tous par une seule fonction : ils en profitent sans modification. L'éventail à plusieurs lecteurs est un second lot, à mesurer séparément.

### Pourquoi cette solution

Le compte se fait sur l'index, sans transférer ni désérialiser une ligne : environ 7 fois moins de temps sur la grande fenêtre, 4 fois sur la petite, et rien en mémoire. La loi du non-lu reste à un seul endroit. Alternatives écartées : plafonner à 999 changerait une valeur que les clients affichent et comparent ; un compteur dénormalisé rouvrirait la dérive déjà documentée dans ce service.

### Témoin à écrire

Dans `src/__tests__/unit/services/unreadCountsParity.test.ts` : un plancher seul sans masque ni avis appelle `message.count` et jamais `message.findMany`, et rend la même valeur que l'éventail à deux lecteurs sur le même jeu. Rouge avant : `findMany` est appelé. Second cas : la sonde rend un avis => le chemin par lignes tourne et le verdict de `captureNoticeUnreadCounts.test.ts` reste vert.

### Risque et compatibilité

Deux requêtes légères au lieu d'une lourde. Beaucoup de suites doublent `message.findMany` pour fixer un non-lu : elles devront doubler `message.count` et `message.findFirst`. Aucun changement de contrat.

**À coordonner avec** : Des modifications non validées de l'arbre de travail touchent le badge de push (NotificationService.ts, NotificationService.conversationBadge.test.ts) : ce correctif est en dessous et s'y ajoute

---

## lecture-9 · Retrouver le tête-à-tête de deux personnes examine toutes les conversations directes de la plateforme

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (d84316e3500) · **Issue** : #26456

**Où** : `src/services/conversations/directPair.ts:34`, `src/services/conversations/directPair.ts:103`, `src/services/conversations/directPair.ts:137`, `src/routes/conversations/core-lifecycle.ts:255`, `src/services/battery/batteryContext.ts:28`, `src/routes/directory/contact-name.ts:28`

**Vérifié dans le code** : services/gateway/src/services/bring/bringConversation.ts passe par pairDirectConversation : plus aucune recherche ne parcourt toutes les conversations directes.

### Preuve

`bothActive` pose deux filtres de relation `participants: { some: … }` sur `type: 'direct'` : même compilation en $lookup avant $match que la liste.
Mesure (client Prisma, base de 20 060 conversations) : `directConversationIdsOf` 1 994 ms ; `directLookupWheres` + `firstFound`, le chemin de `POST /conversations` pour un direct, 2 762 ms. Remplacement par deux adhésions lues sur l'index [userId,isActive] puis `id in` : 6 ms, même id rendu.
Commande : `node <banc>/lecture/t12.cjs`.

### Effet

Écrire à quelqu'un depuis son profil, ouvrir un direct existant, renommer un contact ou partager sa batterie attend environ 2 à 3 s sur cette base, et davantage à chaque direct créé par n'importe qui. `core-lifecycle` multiplie ce coût : jusqu'à deux régimes, chacun lisant deux flux de rang.

### Correctif

1. Dans `directPair.ts`, ajouter :
```ts
/** Les conversations où les DEUX sont actifs, par l'index [userId, isActive]. Sur-ensemble : le `where` complet reste juge. */
export async function sharedConversationIds(prisma: Pick<PrismaClient, 'participant'>, pair: DirectPair): Promise<string[]> {
  const rows = await prisma.participant.findMany({
    where: { userId: { in: [pair.userId, pair.peerId] }, isActive: true },
    select: { conversationId: true, userId: true },
  });
  const mine = new Set(rows.filter((r) => r.userId === pair.userId).map((r) => r.conversationId));
  return [...new Set(rows.filter((r) => r.userId === pair.peerId && mine.has(r.conversationId)).map((r) => r.conversationId))];
}
```
2. `directConversationIdsOf` et `otherDirectOf` : lire `const ids = await sharedConversationIds(prisma, pair);` et ajouter `{ id: { in: ids } }` au tableau `AND`, sans retirer `bothActive`. Élargir leur type de `prisma` à `Pick<PrismaClient, 'conversation' | 'participant'>`.
3. `core-lifecycle.ts:270` : lire les ids À L'INTÉRIEUR du rappel de `firstFound`, avant `highestRankedConversation`, et les ajouter au `where` de chaque flux. Ne PAS les lire une seule fois avant `firstFound` : le régime chiffré doit rester cherché sur une lecture fraîche à chaque étape (`conversation-reopen-regime-before-rank.test.ts`).
4. `services/bring/bringConversation.ts` utilise aussi `firstFound` : même geste.

### Pourquoi cette solution

De 7,5 documents examinés par direct de la plateforme à la somme des adhésions des deux personnes. Le `where` d'origine étant conservé, un faux positif est impossible. Une clé unique de paire sur Conversation serait plus rapide encore, mais demande une migration de données et le règlement des doublons historiques que le code mentionne.

### Témoin à écrire

Dans `src/__tests__/unit/services/conversations/directPair-obsolete.test.ts` (ou un voisin) : `directConversationIdsOf` doit interroger `conversation.findMany` avec un `id.in` égal à l'intersection des adhésions des deux comptes, et rendre `[]` quand l'intersection est vide. Rouge avant : aucun `id.in`.

### Risque et compatibilité

Les doubles Prisma de ces suites doivent servir `participant.findMany`. L'ordre régime puis rang doit rester intact : relancer `conversation-reopen-regime-before-rank.test.ts`, `conversation-encryption-direct-pair.test.ts` et `conversation-encryption-direct-pair-upgrade.test.ts`. Le lot touche le choix clair/chiffré, donc audit adversarial avant fusion.

---

## lecture-10 · Les statistiques par membre perdent des messages quand plusieurs arrivent ensemble, et rien ne les corrige ensuite

**Gravité** : mineur · **Effort** : M · **État au 2026-12-25** : à faire · **Issue** : #26457

**Où** : `src/services/ConversationMessageStatsService.ts:124`, `src/services/ConversationMessageStatsService.ts:201`, `src/services/ConversationMessageStatsService.ts:74`

**Vérifié dans le code** : services/ConversationMessageStatsService.ts:167 relit la carte des membres puis la réécrit en entier, sans incrément atomique ; le cache (ligne 121) n'a pas de borne et le commentaire promet toujours un recalcul périodique.

### Preuve

`onNewMessage` incrémente les totaux de façon atomique, mais relit puis réécrit en entier les JSON `participantStats`, `dailyActivity`, `hourlyDistribution` et `languageDistribution`.
Mesure : 10 appels simultanés du même auteur => `totalMessages` +10, `participantStats[auteur].messageCount` +1. Neuf messages perdus.
Le commentaire (lignes 117-123) promet une correction « by periodic recompute() ». Les appelants de `recompute` sont : ligne absente, réparation d'expéditeur, balayage des messages vides, masque illisible. Aucun n'est périodique.
Coût : 32 ms par message dans un salon dont la carte fait 87 Ko pour 400 auteurs.
Incrément atomique testé sur la même ligne : 15 messages dont 10 simultanés => +15 partout, 7 ms. Commandes : `t16.cjs` et `t17.cjs` dans <banc>/lecture.
Par ailleurs, `cache` n'a ni borne ni purge : une entrée périmée ne part que par `invalidate` ou remplacement.

### Effet

Dans une conversation active, la somme des messages par membre s'éloigne du total affiché, et l'écart ne se referme pas. Chaque message réécrit aussi toute la carte des membres.

### Correctif

Dans `onNewMessage`, garder la lecture d'existence (réduite à `select: { id: true, participantStats: true }` tant que d'anciennes lignes peuvent être des chaînes) et remplacer l'`update` par une commande atomique :
```ts
const path = `participantStats.${senderId}`;
await prisma.$runCommandRaw({ update: 'ConversationMessageStats', updates: [{
  q: { conversationId: { $oid: conversationId } },
  u: {
    $inc: {
      totalMessages: 1, totalWords: words, totalCharacters: chars,
      ...(isTextMessage ? { textMessages: 1 } : {}), ...(isLocationMessage ? { locationCount: 1 } : {}), ...attachmentIncrements,
      [`${path}.messageCount`]: 1, [`${path}.wordCount`]: words, [`${path}.characterCount`]: chars,
      [`${path}.imageCount`]: images, [`${path}.audioCount`]: audios, [`${path}.videoCount`]: videos,
      [`dailyActivity.${day}`]: 1, [`hourlyDistribution.${hour}`]: 1,
      ...(originalLanguage ? { [`languageDistribution.${originalLanguage}`]: 1 } : {}),
    },
    $min: { [`${path}.firstMessageAt`]: now }, $max: { [`${path}.lastMessageAt`]: now },
    $set: { updatedAt: { $date: now } },
  },
}] } as unknown as Prisma.InputJsonObject);
```
`images`, `audios` et `videos` valent 0 par défaut : l'entrée d'un nouvel auteur est alors complète. Si une carte est encore une chaîne JSON, appeler `recompute` une fois au lieu d'incrémenter.
L'élagage à 90 jours de `dailyActivity` passe à la lecture, dans `shapeMessageStats` (`pruneDailyActivity` existe déjà).
Même forme avec des décréments pour `onMessageDeleted` et `onMessageEdited`, puis plancher à 0 à la lecture.
Pour le cache : dans `setCache`, supprimer la plus ancienne entrée au-delà de 1 000, comme le fait déjà le seau `flooredCache`.
Corriger enfin le commentaire qui promet un recalcul périodique.

### Pourquoi cette solution

La base additionne elle-même : aucune mise à jour perdue, même avec plusieurs instances, et l'écriture ne dépend plus de l'effectif (32 -> 7 ms ici). Une file par conversation en mémoire ne tiendrait pas à deux instances. Un recalcul périodique masquerait la perte et relirait tout l'historique.

### Témoin à écrire

Dans `ConversationMessageStatsService.test.ts`, avec un double qui applique réellement `$inc` sur un objet : deux `onNewMessage` lancés par `Promise.all` pour le même auteur donnent `messageCount` = 2. Rouge avant : 1. Second cas : après 1 001 conversations consultées, la taille du cache reste à 1 000.

### Risque et compatibilité

`$runCommandRaw` contourne le typage et `@updatedAt`, d'où le `$set`. Les codes de langue servent de clé : refuser ceux qui contiennent un point ou commencent par `$`. Les suites qui assertent la forme de `update` sont à réécrire. La réponse de la route est inchangée.
