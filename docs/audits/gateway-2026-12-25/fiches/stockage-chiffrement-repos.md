# Stockage et chiffrement au repos

7 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## stockage-chiffrement-repos-1 · La galerie d'une conversation ne rend aucune pièce ordinaire : son filtre d'échéance ne trouve que les messages à vue unique, et « Regarder ensemble » reçoit donc toujours une liste vide

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (4dcd0e11538) · **Issue** : #26476

**Où** : `src/services/attachments/carrierMessageLifecycle.ts:164`, `src/services/attachments/carrierMessageLifecycle.ts:169`, `src/services/attachments/AttachmentService.ts:664`, `src/routes/attachments/metadata.ts:782`, `src/services/messaging/ephemeralSendFields.ts:62`

**Vérifié dans le code** : services/attachments/carrierMessageLifecycle.ts : l'échéance absente passe ; la requête et le prédicat en mémoire rendent le même verdict sur quatre documents. La lenteur de la jointure est la fiche stockage-chiffrement-repos-3.

### Preuve

`carrierMessageStillServesWhere` pose `OR: [{ viewOnceBurnAt: null }, { viewOnceBurnAt: { gt: now } }]`. Or l'envoi n'écrit `viewOnceBurnAt` que pour une vue unique : `const viewOnce = input.isViewOnce === true ? { viewOnceBurnAt: retentionCap } : {};`. Sous MongoDB, Prisma n'apparie pas une colonne ABSENTE avec `{ champ: null }` (le dépôt le dit dans `packages/shared/utils/prisma-unset.ts`). La dernière ligne de la même fonction emploie d'ailleurs `unsetOrNull('viewOnceBurnedAt')`, mais pas les deux échéances.
Preuve sur un vrai mongod, avec le vrai `AttachmentService.getConversationAttachments`, les vrais `ephemeralSendFields` et `LIVE_MESSAGE_MARK`, et trois messages portant chacun une pièce :
- ligne écrite pour un message ordinaire : `deletedAt=null expiresAt=null viewOnceBurnAt=ABSENTE viewOnceBurnedAt=ABSENTE`
- `AVANT galerie : [ 'vue-unique.jpg' ]`
- `AVANT detail : [ 'ordinaire.jpg', 'vue-unique.jpg', 'ephemere.jpg' ]` (la forme en code de la MÊME loi)
- `APRES (corrige) : [ 'ordinaire.jpg', 'vue-unique.jpg', 'ephemere.jpg' ]` ; échéances passées : `[ 'ordinaire.jpg' ]`
- avec le filtre des clients, `AVANT ?type=video&together=true : []`, et après correction du porteur seul : `["ordinaire.mp4"]`.
Le témoin existant (`conversation-attachments-carrier-lifecycle.test.ts`) dit lui-même qu'il « compte la requête, pas la réponse » : il ne pouvait pas le voir.

### Effet

`GET /conversations/:id/attachments` répond 200 avec une liste vide pour toute conversation sans vue unique. Les clients relevés l'appellent avec `together=true` (web `apps/web/src/routes/user-profile-together.tsx:175`, iOS `TogetherService.swift`), qui exclut les vues uniques : la liste est toujours vide et « Regarder ensemble » n'a rien à proposer. Sans `together`, la seule chose listée est la pièce à vue unique, soit l'inverse de l'intention. Aucune erreur, aucun journal.

### Correctif

1. `src/services/attachments/carrierMessageLifecycle.ts`, fonction `carrierMessageStillServesWhere` (`unsetOrNull` y est déjà importé).
AVANT :
```ts
      ...CARRIER_DEADLINE_COLUMNS.map((column) => ({
        OR: [{ [column]: null }, { [column]: { gt: now } }],
      })),
```
APRÈS :
```ts
      ...CARRIER_DEADLINE_COLUMNS.map((column) => ({
        OR: [...unsetOrNull(column).OR, { [column]: { gt: now } }],
      })),
```
2. Remplacer dans le commentaire « `null` — l'échéance jamais écrite — passe » par « l'échéance `null` OU ABSENTE passe ».
3. Mettre à jour les témoins qui figent l'ancienne forme : `src/services/attachments/__tests__/carrierMessageLifecycle.test.ts`, `src/__tests__/unit/services/attachments/conversation-attachments-carrier-lifecycle.test.ts`, `src/__tests__/unit/services/attachments/conversation-attachments-select.test.ts`, `src/__tests__/unit/routes/attachments/conversation-attachments-together.test.ts`.
4. Livrer dans le même lot le constat sur la jointure de la galerie : aujourd'hui la route est inutile ET lente ; corrigée seule, elle devient utile et reste lente.

### Pourquoi cette solution

La forme requête et la forme code de la loi rendent enfin le même verdict. Écarté : écrire `viewOnceBurnAt: null` à l'envoi, qui laisserait toutes les lignes existantes invisibles et demanderait une migration.

### Témoin à écrire

Dans `src/services/attachments/__tests__/carrierMessageLifecycle.test.ts`, évaluer le `where` rendu avec l'évaluateur `src/__tests__/helpers/mongo-where.ts` (qui distingue absent et null) sur quatre documents : sans `viewOnceBurnAt`, avec `null`, avec une date future, avec une date passée. Assertion : pour chacun, le verdict du `where` égale `carrierMessageStillServesBytes(doc, now)`. Rouge avant : le document sans la colonne est refusé par le `where` et accepté par la fonction. Vérifier d'abord que l'évaluateur apparie bien `null` seulement avec une valeur présente.

### Risque et compatibilité

Faible. La liste redevient non vide pour les clients existants, dans la forme déjà déclarée. Les bornes d'accès (appartenance, plancher d'historique, masquage personnel, `deletedAt`, expirés, brûlés) restent inchangées ; vérifié : les pièces dont l'échéance est passée sortent bien de la liste.

---

## stockage-chiffrement-repos-3 · La galerie et la recherche de pièces joignent toute la collection des pièces jointes à chaque appel, et la recherche peut sauter des résultats entre deux pages

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : à faire · **Issue** : #26474

**Où** : `src/services/attachments/AttachmentService.ts:698`, `src/routes/attachments/search.ts:288`, `src/routes/attachments/search.ts:301`, `src/routes/attachments/search.ts:304`, `src/services/together/togetherGate.ts:58`

**Vérifié dans le code** : services/gateway/src/services/attachments/AttachmentService.ts:675-704 et routes/attachments/search.ts:286-306 : les deux lectures filtrent encore les pièces par leur message ; le curseur de recherche (l.301, l.304) reste sur la date seule. Le script d'index du 2026-12-26 n'ajoute rien sur MessageAttachment.

### Preuve

Les deux requêtes filtrent `messageAttachment` par `message: { conversationId, … }`. Pipeline réel relevé dans `system.profile` : `[{"$lookup":{"from":"Message",…}}, {"$match":…}, {"$unwind":…}, {"$sort":{"createdAt":-1}}, {"$limit":50}]`. La jointure est faite AVANT le filtre, sur toute la collection.
Mesure (9 000 messages, 9 000 pièces, 50 conversations, index du schéma sur `messageId`, machine chargée) :
- galerie : `COLLSCAN docsExamined 18000`, 50 rendues, 12 767 ms
- recherche (10 conversations) : `COLLSCAN docsExamined 18000`, 30 rendues, 23 421 ms
- deux lectures indexées : 101 + 180 documents examinés, 106 ms, mêmes identifiants.
Seconde mesure, sur la conversation la plus grosse (8 000 messages, 1 600 pièces) : jointure 509 ms, lecture par pages proposée 118 ms en 2 requêtes, mêmes identifiants. Les durées varient avec la charge, les documents examinés non.
`MessageAttachment` n'a aucun index qui aide : `messageId`, `uploadedBy`, `filePath`, `thumbnailPath`, `(processingState, createdAt)`. `Message` a `(conversationId, deletedAt, createdAt, id)`.
Curseur de recherche : `createdAt: { lt: cursorCreatedAt }` strict, tri `createdAt` seul, sans `id`.

### Effet

Chaque ouverture de « Regarder ensemble » et chaque frappe dans la recherche de médias coûte un parcours complet : le temps croît avec TOUTES les pièces de Meeshy, pas avec la conversation. Le temps de réponse se dégradera avec le volume total de pièces. Recherche : deux pièces au même milliseconde, à cheval sur une page, et la seconde n'apparaît jamais.

### Correctif

A. GALERIE (sans migration). Dans `getConversationAttachments`, remplacer le `findMany` joint par deux lectures indexées par page de messages :
```ts
const MESSAGE_PAGE = 500;
const limit = options.limit || 50;
const offset = options.offset || 0;
const messageWhere: Prisma.MessageWhereInput = {
  AND: [options.messageFilter ?? {}, { conversationId }, carrierMessageStillServesWhere(options.now ?? new Date())],
};
const found: AttachmentServiceRow[] = [];
let cursor: string | null = null;
for (;;) {
  const messages: { id: string }[] = await this.prisma.message.findMany({
    where: messageWhere,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: MESSAGE_PAGE,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: { id: true },
  });
  if (messages.length === 0) break;
  const rank = new Map(messages.map((message, index) => [message.id, index]));
  const pieces = await this.prisma.messageAttachment.findMany({
    where: { ...where, messageId: { in: messages.map((message) => message.id) } },
    select: { ...attachmentServiceRowSelect, messageId: true },
  });
  found.push(...[...pieces].sort((a, b) =>
    (rank.get(a.messageId!)! - rank.get(b.messageId!)!) || (a.id < b.id ? -1 : 1)));
  if (found.length >= offset + limit || messages.length < MESSAGE_PAGE) break;
  cursor = messages[messages.length - 1].id;
}
return found.slice(offset, offset + limit).map((att) => this.toAttachment(att));
```
`where` ne garde QUE les colonnes de la pièce (`attachmentFilter`, `encryptionMode`, `mimeType`) : supprimer sa clé `message`. `AttachmentServiceRow` = `Prisma.MessageAttachmentGetPayload<{ select: typeof attachmentServiceRowSelect }>` augmenté de `messageId`.
ATTENTION : `togetherPlayableAttachmentWhere()` contient deux conditions sur `message`, qui ramèneraient la jointure. Le scinder : pièce `{ NOT: { isViewOnce: true } }`, message `{ isViewOnce: false, AND: [unsetOrNull('expiresAt')] }`, ce second passé dans `messageFilter` par la route (combiné par `AND` avec le plancher et le masquage). Vérifié : rend la même pièce ordinaire et écarte vue unique et éphémère.
B. RECHERCHE. Correction immédiate du saut : `orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]` et curseur `{ OR: [{ createdAt: { lt: c } }, { createdAt: c, id: { lt: query.cursor } }] }` placé dans un `AND`. La jointure, elle, demande la dénormalisation décrite dans `redesign` : ne pas parcourir par pages tout l'historique d'un compte.

### Pourquoi cette solution

Coût proportionnel à la page rendue au lieu de la collection entière. Écarté : ajouter un index sur `MessageAttachment.createdAt` seul, qui éviterait le tri mais garderait une jointure par pièce parcourue jusqu'à trouver celles de la conversation.

### Témoin à écrire

`src/__tests__/unit/services/AttachmentService.direct.test.ts` : (1) aucun argument passé à `messageAttachment.findMany` ne contient de clé `message`, y compris avec le filtre `together` (rouge avant) ; (2) ordre et contenu sur trois messages avec plusieurs pièces, `limit`/`offset` à cheval sur deux pages. `src/__tests__/unit/routes/attachments/attachment-search.test.ts` : trois pièces au même `createdAt`, `limit=2`, la page suivante rend la troisième (rouge avant).

### Risque et compatibilité

L'ordre devient celui des messages, puis des pièces dans leur ordre de dépôt, au lieu de la date de dépôt du fichier : différence visible seulement quand une pièce a été téléversée bien avant l'envoi. Forme de réponse inchangée. Un filtre `type` rare dans une très grosse conversation peut lire plusieurs pages ; chacune reste indexée.

---

## stockage-chiffrement-repos-4 · Un seau S3 qui accepte la connexion sans répondre suspend la requête sans fin et arrête le miroir pour toujours : le délai configuré n'émet qu'un avertissement

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26476

**Où** : `src/services/storage/objects/mediaObjectStoreFactory.ts:20`, `src/services/storage/objects/mediaObjectStoreFactory.ts:32`, `src/services/storage/objects/S3ObjectStore.ts:71`, `src/jobs/media-mirror-follow.ts:54`, `src/routes/attachments/storedBytes.ts:180`

**Vérifié dans le code** : services/gateway/src/services/storage/objects/mediaObjectStoreFactory.ts:32 : la configuration ne passe que les deux délais, sans `throwOnRequestTimeout` ; S3ObjectStore.ts:71 n'a pas de délai propre au dépôt.

### Preuve

Le commentaire affirme « un seau muet rend la main, il ne suspend rien ». Dans `@smithy/node-http-handler` 4.14.2, `setRequestTimeout` ne détruit la requête que si `throwOnRequestTimeout` est vrai ; sinon : `logger?.warn?.(msg)`. La configuration ne passe que `{ connectionTimeout, requestTimeout }`.
Mesuré avec le vrai `s3ObjectStoreFrom(config).head(...)` contre un serveur TCP local muet :
- `[WARN] a request has exceeded the configured 15000 ms requestTimeout. Init client requestHandler with throwOnRequestTimeout=true…`
- `actuel (requestTimeout 15000) -> TOUJOURS SUSPENDU 42002 ms`
- avec `throwOnRequestTimeout: true` -> `rejet TimeoutError 30087 ms` (deux tentatives de 15 s).
Le témoin `bucketTimeouts.test.ts` lit les NOMBRES de la configuration, jamais leur effet.
`MediaMirrorFollowJob.tick` fait `if (this.running) return; this.running = true; try { await pass } finally { this.running = false }` : un `await` qui ne finit jamais laisse `running` vrai, et le battement du verrou continue de le renouveler.

### Effet

MinIO en pause ou disque du seau saturé : la route de fichiers qui cherche un média absent du disque garde la requête du lecteur ouverte sans réponse, les écritures doublées du Kernel aussi, et le miroir s'arrête en silence jusqu'au redémarrage, verrou tenu. Aujourd'hui seulement en staging (`MEDIA_S3_*` n'est pas déclaré dans le compose de production). À corriger avant d'allumer le seau en production.

### Correctif

1. `mediaObjectStoreFactory.ts:32`. AVANT :
```ts
    requestHandler: { connectionTimeout: S3_CONNECTION_TIMEOUT_MS, requestTimeout: S3_REQUEST_TIMEOUT_MS },
```
APRÈS :
```ts
    // Sans `throwOnRequestTimeout`, le délai ne fait qu'avertir.
    requestHandler: { connectionTimeout: S3_CONNECTION_TIMEOUT_MS, requestTimeout: S3_REQUEST_TIMEOUT_MS, throwOnRequestTimeout: true },
```
2. INDISPENSABLE dans le même lot : le délai couvre l'envoi du corps, donc un gros dépôt légitime de plus de 15 s serait coupé. Dans `S3ObjectStore.write`, donner à `PutObjectCommand` son propre délai, en second argument de `send` :
```ts
const putTimeoutMs = (size: number): number => 30_000 + Math.ceil(size / (512 * 1024)) * 1_000; // 512 Ko/s au pire
await this.client.send(new PutObjectCommand({ … }), { requestTimeout: putTimeoutMs(object.size) });
```
   Élargir le type : `type S3Like = { send(command: unknown, options?: { requestTimeout?: number }): Promise<unknown> }` (garder la forme actuelle du premier paramètre).
3. Ne PAS employer `socketTimeout` : il compte l'inactivité pendant le corps d'un `GetObject`, et couperait un lecteur lent ou une vidéo en pause.

### Pourquoi cette solution

Prouvé : dépôt lent sous un délai client de 1 s -> `rejet TimeoutError 1045 ms` ; le même avec `{ requestTimeout: 30000 }` -> `rendu 14364 ms`. Le délai propre à la requête est donc respecté. Les lectures ne sont pas coupées en cours de flux : le minuteur est effacé dès les en-têtes reçus.

### Témoin à écrire

`src/services/storage/objects/__tests__/bucketTimeouts.test.ts` : ouvrir un `net.createServer` muet sur le port 0, construire le client avec `s3ClientOptions` en ramenant `requestTimeout` à 100 ms, et attendre un REJET de `head()` en moins de 2 s. Rouge avant : la promesse reste pendante. Ajouter un témoin : `write` passe un `requestTimeout` supérieur au défaut et croissant avec la taille.

### Risque et compatibilité

Un délai de dépôt trop court perdrait la copie du seau, pas l'original : l'échec est journalisé et la passe complète quotidienne le reprend. Aucun client concerné.

---

## stockage-chiffrement-repos-5 · Le balayage horaire du seau efface les copies des fichiers du Kernel et des images d'aperçu, parce qu'il ne connaît que trois tables

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26476

**Où** : `src/services/storage/objects/mediaMirrorCli.ts:185`, `src/services/storage/objects/mediaBucketSweep.ts:67`, `src/services/kernel/KernelDepositService.ts:279`, `src/services/kernel/kernel-deposit-store.ts:96`, `src/routes/me/kernel-http.ts:31`, `src/services/linkUnfurl/ogImage/cache.ts:88`

**Vérifié dans le code** : services/gateway/src/services/storage/objects/mediaMirrorCli.ts:185-190 : les sources sont toujours les trois mêmes tables ; mediaBucketSweep.ts:67 condamne toute clé inconnue assez ancienne, sans épargner `kernel/` ni `og-images/`.

### Preuve

`mediaMirrorSources` nomme `messageAttachment`, `postMedia` et `sound`. Mais `processMediaObjectStores().store`, disque doublé du seau, sert aussi au Kernel (clés `kernel/<coffre>/<fichier>/<part>`) et aux images d'aperçu (`og-images/<post>/…`). `S3ObjectStore.list()` énumère tout le seau sans préfixe, et `isDoomed` condamne toute clé non référencée de plus de 24 h.
Exécuté avec les vraies fonctions (`mediaMirrorSources`, `collectReferencedKeys`, `sweepBucket`, `kernelStorageKey`, `ogImageStorageKey`), trois médias, une part de Kernel et un aperçu âgés de trois jours :
`{"kind":"swept","counts":{"kept":3,"removed":2,…}}`
`efface du seau : [ 'kernel/coffre1/item1/0', 'og-images/p1/v1-wide.png' ]`
Le garde-fou « plus de la moitié » ne se déclenche que si ces clés dominent le seau.

### Effet

La copie de secours des coffres personnels disparaît un jour après chaque dépôt, sans avertissement. Le disque garde l'original : rien n'est perdu aujourd'hui. Mais si le volume est reconstruit depuis le seau, ou le jour où le seau devient primaire (#11267, #9232), les fichiers du Kernel n'y sont pas. Actif en staging, éteint en production tant que le seau n'y est pas configuré. À fermer avant de compter sur le seau comme sauvegarde.

### Correctif

Restreindre le balayage à ce que ses sources savent nommer, plutôt que d'effacer l'inconnu.
1. `mediaBucketSweep.ts` : ajouter
```ts
/** Ces dépôts ont leurs propres lignes et leur propre effacement : ce balayage ne les juge pas. */
const FOREIGN_PREFIXES = ['kernel/', 'og-images/'] as const;
const isForeign = (key: string) => FOREIGN_PREFIXES.some((prefix) => key.startsWith(prefix));
```
   puis, en première ligne des DEUX boucles `for await` : `if (isForeign(object.key)) continue;`.
2. Importer les préfixes depuis les modules qui les écrivent : exporter `KERNEL_KEY_PREFIX = 'kernel/'` de `kernel-deposit-store.ts` (et l'employer dans `kernelStorageKey`), `OG_IMAGE_KEY_PREFIX = 'og-images/'` de `ogImage/cache.ts`.
3. Suivi séparé : une écriture au seau qui échoue pour le Kernel n'est jamais reprise (`runMediaMirror` parcourt les trois mêmes sources). Ajouter `prisma.kernelItem` comme source demande d'énumérer ses parts : lot distinct.
Les effacements du Kernel restent assurés par `removeKernelFiles(store, …)`, qui efface disque et seau.

### Pourquoi cette solution

Le défaut inverse le risque : une clé inconnue est gardée, pas détruite. Écarté : ajouter seulement `kernelItem` aux sources, ce qui laisserait le même piège au prochain écrivain du magasin.

### Témoin à écrire

`src/services/storage/objects/__tests__/mediaBucketSweep.test.ts` : seau contenant trois médias référencés, une clé `kernelStorageKey('v','i') + '/0'` et une clé `ogImageStorageKey(…)`, toutes vieilles de trois jours ; `remove` n'est appelé pour aucune. Rouge avant : deux effacements. Garder un témoin où une clé datée non référencée est bien effacée.

### Risque et compatibilité

Les images d'aperçu périmées ne sont plus retirées du seau par ce balayage : leur volume est faible, et leur purge se traite avec celle du disque.

### Correction apportée par la contre-vérification

Ajouter une source Kernel au balayage : une clé est référencée si elle commence par KernelItem.storageKey + '/'. Un objet kernel/ sans ligne reste donc effaçable. og-images/, cache régénérable, peut être ignoré. À faire après la PR #26450, qui touche kernel-deposit-store.ts.

---

## stockage-chiffrement-repos-6 · Le balayage du scellement fait une requête par conversation toutes les dix minutes, même quand aucune pièce n'a été déposée

**Gravité** : mineur · **Effort** : M · **État au 2026-12-25** : à faire · **Issue** : #26476

**Où** : `src/services/attachments/atRest/atRestBackfill.ts:37`, `src/services/attachments/atRest/atRestBackfill.ts:45`, `src/services/attachments/atRest/atRestBackfill.ts:62`, `src/jobs/at-rest-file-sweep.ts:40`

**Vérifié dans le code** : services/gateway/src/services/attachments/atRest/atRestBackfill.ts:60-63 : toutes les conversations concernées sont lues, puis une requête part par conversation, même quand `since` est donné (jobs/at-rest-file-sweep.ts:140).

### Preuve

`atRestConversations` lit toutes les conversations `server`/`hybrid` sans borne, et `Conversation` n'a aucun index sur `encryptionMode`. Puis, EN SÉRIE, un `message.findMany` par conversation. Or `server` est le mode par défaut d'une conversation neuve (`IMPLICIT_CREATION_ENCRYPTION_MODE`) : le balayage tend vers toute la collection.
Mesuré avec la vraie fonction `backfillAtRestAttachments` et `since` = 48 h, sans aucune pièce récente :
- 100 conversations -> 101 requêtes, 263 ms
- 400 conversations -> 401 requêtes, 940 ms
- 1 600 conversations -> 1 601 requêtes, 2 987 ms, `pieces 0`.
S'y ajoute `planAttachmentSealing` pour chaque pièce des 48 h, déjà scellée ou non.

### Effet

Coût proportionnel au nombre de conversations, pas à l'activité. Sans gêne à moins de 1 000 utilisateurs. À 100 000 conversations, l'extrapolation linéaire donne environ trois minutes de requêtes en série par passage de dix minutes, sur chaque passerelle.

### Correctif

Quand `since` est donné, partir des pièces récentes ; garder le parcours par conversation pour le rattrapage en ligne de commande (sans `since`).
1. `atRestBackfill.ts` :
```ts
const PIECE_PAGE = 500;
/** Un ObjectId porte sa date : la borne passe par `_id`, déjà indexé. */
const objectIdAt = (date: Date): string => Math.floor(date.getTime() / 1000).toString(16).padStart(8, '0') + '0'.repeat(16);

async function* recentPieces(prisma: AtRestBackfillDeps['prisma'], since: Date) {
  let after = objectIdAt(since);
  for (;;) {
    const page = await prisma.messageAttachment.findMany({
      where: { id: { gt: after } }, orderBy: { id: 'asc' }, take: PIECE_PAGE, select: { id: true, messageId: true },
    });
    if (page.length === 0) return;
    yield page.flatMap((piece) => (piece.messageId ? [{ id: piece.id, messageId: piece.messageId }] : []));
    if (page.length < PIECE_PAGE) return;
    after = page[page.length - 1].id;
  }
}
```
2. Pour chaque page, une lecture `message.findMany({ where: { id: { in } }, select: { id, conversationId } })`, puis une lecture `conversation.findMany({ where: { id: { in } }, select: { id, encryptionMode, encryptionEnabledAt } })` filtrée par `isServerAtRestMode && sealsAtRest`. Garder les pièces retenues et appeler le corps de boucle existant (`planAttachmentSealing`, puis `sealAttachmentFiles`) inchangé.
3. Appeler cette branche avec `since` moins une marge de 24 h : une pièce peut être téléversée avant l'envoi de son message, alors que la borne actuelle porte sur la date du MESSAGE.
Vérifier s'il existe déjà un utilitaire pour l'ObjectId (`objectIdAtOrAfter` dans `mediaMirrorCli.ts`) et le réutiliser au lieu d'en écrire un second.

### Pourquoi cette solution

Passage à vide : une requête au lieu de N + 1. Aucun index ni migration. Écarté : un index sur `encryptionMode`, qui accélérerait la première lecture et laisserait les N suivantes.

### Témoin à écrire

Suite du rattrapage : trois cents conversations `server` sans pièce récente, `since` donné ; le double Prisma compte ses appels et l'assertion est « moins de 5 ». Rouge avant : 301. Second témoin : une pièce récente en clair est bien scellée, et une pièce déposée 23 h avant son message n'est pas oubliée.

### Risque et compatibilité

Oublier la marge laisserait en clair une pièce déposée longtemps avant l'envoi : le deuxième témoin garde ce cas. Le rattrapage complet en ligne de commande est inchangé.

**À coordonner avec** : Lot de #13100 (ouverte) ; aucune issue sur ce coût

---

## stockage-chiffrement-repos-7 · La fiche d'une pièce ordinaire porte un ETag constant : une transcription ou un rendu arrivé après la première lecture peut ne jamais atteindre ce client

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26476

**Où** : `src/routes/attachments/metadata.ts:312`, `src/routes/attachments/metadata.ts:315`, `src/routes/attachments/metadata.ts:319`

**Vérifié dans le code** : services/gateway/src/routes/attachments/metadata.ts:314 : l'ETag d'une pièce ordinaire lit toujours `updatedAt`, champ absent du modèle MessageAttachment, donc il reste constant ; le cache d'une heure est inchangé (l.319).

### Preuve

Pour une adresse non signée : `"${stored.id}-${(stored as { updatedAt?: Date }).updatedAt?.getTime() ?? 0}"`. Le modèle `MessageAttachment` n'a pas de champ `updatedAt` (schéma : `createdAt` seul), d'où le cast nécessaire. L'ETag vaut donc toujours `"<id>-0"`. L'en-tête est `private, max-age=3600, stale-while-revalidate=86400`, puis `if-none-match === etag` rend 304.
Pourtant la charge change après la création : `transcription`, `translations`, `processingState`, vignette, adresse après scellement.
Pour une adresse signée, l'ETag ne suit que `fileUrl`, pas le reste non plus, mais il tourne avec l'échéance de la signature.

### Effet

Un client avec un cache HTTP standard (navigateur, `URLSession`) relit la fiche d'une pièce encore en traitement : il garde l'ancienne pendant une heure, puis reçoit 304 à chaque relecture tant que son cache vit. Lecteurs relevés : web `photo-source.ts:75`, iOS `ComposerFilesPage.swift:213`, `ConversationBackgroundPhotoVerdict.swift:68`, `TogetherService.swift:100`, Android `MediaApi`. Effet limité : la conversation reçoit ces mises à jour par socket, seule cette fiche reste figée. Je n'ai pas observé la panne sur un client réel.

### Correctif

Calculer l'ETag sur ce qui est SERVI, et toujours revalider.
1. Déplacer le calcul après la construction de `served` (l'objet passé à `sendSuccess`).
2. AVANT : le bloc `const signed = … const etag = signed ? … : …; if (…) 304; reply.header('Cache-Control', signed ? … : …); reply.header('ETag', etag);`
APRÈS, juste avant `return sendSuccess(reply, { attachment: served });` :
```ts
const etag = `"${stored.id}-${createHash('sha256').update(JSON.stringify(served)).digest('base64url').slice(0, 22)}"`;
reply.header('Cache-Control', 'private, no-cache');
reply.header('Vary', 'Authorization, X-Session-Token');
reply.header('ETag', etag);
if (request.headers['if-none-match'] === etag) return reply.code(304).send();
```
3. Supprimer `signed` s'il n'a plus d'autre lecteur.

### Pourquoi cette solution

Le 304 redevient vrai : il ne part que si la charge est identique. Coût : une revalidation légère au lieu d'une heure de cache, la lecture en base étant déjà faite avant le 304. Écarté : ajouter `updatedAt` au modèle, ce qui demande une migration et oublierait les droits, qui changent sans toucher la ligne.

### Témoin à écrire

Suite de la route : deux appels `inject` sur la même pièce, le second avec `If-None-Match` et une transcription ajoutée entre les deux. Attendu 200 avec la transcription ; rouge avant : 304. Troisième appel inchangé : 304.

### Risque et compatibilité

Un peu plus de requêtes de revalidation. Aucun changement de corps. Adapter le témoin qui fige `max-age=3600` s'il existe.

---

## stockage-chiffrement-repos-8 · Un téléversement dont l'écriture en base échoue laisse son fichier et ses rendus sur le disque pour toujours

**Gravité** : mineur · **Effort** : M · **État au 2026-12-25** : à faire · **Issue** : #26476

**Où** : `src/routes/uploads/tus-handler.ts:529`, `src/routes/uploads/tus-handler.ts:618`, `src/services/attachments/UploadProcessor.ts:384`, `src/services/attachments/UploadProcessor.ts:444`, `src/services/storage/OrphanMediaCleanupService.ts:182`

**Vérifié dans le code** : services/gateway/src/routes/uploads/tus-handler.ts:529, 679 et 763 : rien n'entoure les créations en base après le renommage du fichier, donc un échec le laisse sur le disque ; même forme dans UploadProcessor.ts:444.

### Preuve

Établi par lecture, non exécuté. `onUploadFinish` renomme le temporaire vers `destPath` (l.529), produit vignettes et variantes, puis appelle `prisma.postMedia.create` ou `prisma.messageAttachment.create`. Chaque refus métier efface `destPath` à la main, mais aucun `catch` ne couvre les levées de `lensAttributionFields`, de `renderMedia` (hors `UnconvertibleImageError`) ni des deux `create`. Même forme dans `UploadProcessor.uploadFile` : `saveAdmittedFile` l.384, `create` l.444.
Rien ne rattrape : le parcours des `readdir` de `src` ne montre aucun balayage des dépôts datés (`TusCleanupService` ne lit que `.tus-resumable`, `MaintenanceService` part des LIGNES, le miroir aussi).
Voisin, même famille : `OrphanMediaCleanupService.reapExpired` supprime ses lignes AVANT d'appeler `storage.delete`, et `MediaService.deleteMedia` avale l'échec (`fs.unlink(fullPath).catch(() => {})`), alors que le commentaire annonce « safe to retry ».

### Effet

Bascule de primaire MongoDB ou délai dépassé pendant un gros envoi : l'utilisateur voit une erreur et recommence, et la première copie, jusqu'à plusieurs gigaoctets avec ses variantes, reste sur le volume sans qu'aucune ligne ne la nomme.

### Correctif

1. `tus-handler.ts` : envelopper tout ce qui suit le renommage.
```ts
const removeDeposited = async (): Promise<void> => {
  await Promise.all([destPath, ...conventionalDerivedPaths(destPath), ...(renderedPath ? [renderedPath, ...conventionalDerivedPaths(renderedPath)] : [])]
    .map((file) => fs.unlink(file).catch(() => undefined)));
};
let recorded = false;
let renderedPath: string | null = null;
try {
  // … corps actuel depuis `const signaturePrefix = …` jusqu'au `return` …
  // après chaque renderMedia() : renderedPath = path.join(UPLOAD_PATH, rendered.storedPath);
  // juste après chaque `create` : recorded = true;
} catch (error) {
  if (!recorded) await removeDeposited();
  throw error;
}
```
   `conventionalDerivedPaths` existe déjà (`services/attachments/derivedAttachmentFiles.ts`). Vérifier que `rendered.storedPath` est bien relatif à `UPLOAD_PATH`.
2. Ne JAMAIS effacer quand `recorded` est vrai : `scheduleDeferred` et le quota viennent après la ligne, et la pièce est alors vivante.
3. Même enveloppe autour du `create` dans `UploadProcessor.uploadFile`.
4. Par prudence, ajouter un `.catch` journalisé aux deux `tusServer.handle(req.raw, reply.raw)` (l.913 et 921), dont la promesse est détachée.
5. L'effacement réessayable d'`OrphanMediaCleanupService` se traite avec #14089.

### Pourquoi cette solution

Une seule sortie efface tout, au lieu de sept `unlink` recopiés dont chaque nouvelle branche peut oublier le sien. Écarté : un balayage du disque comparé à la base, coûteux et dangereux (il effacerait ce qu'une table oubliée désigne, comme le balayage du seau).

### Témoin à écrire

Suite TUS de `src/routes/uploads/__tests__` : `messageAttachment.create` rejette ; après la réponse, le dossier `année/mois/utilisateur` est vide. Rouge avant : le fichier y est. Second témoin : `scheduleMediaJob` rejette APRÈS la création, et le fichier reste.

### Risque et compatibilité

Un `recorded` mal placé effacerait un fichier vivant : c'est ce que garde le second témoin. Une erreur de délai peut survenir alors que la ligne a été écrite ; pour ce cas, relire la ligne par `filePath` avant d'effacer.

**À coordonner avec** : #14089 (effacement qui échoue après le départ de la ligne) et #12528 (pièce refusée en conversation chiffrée) couvrent des cas voisins, pas celui-ci
