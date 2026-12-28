# Social, second passage

6 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## social-complet-2 · Fermer un sondage n'écrit rien en base : l'auteur voit « fermé », les autres continuent de voter et le sondage se rouvre au rechargement

**Gravité** : critique · **Effort** : S · **État au 2026-12-25** : corrigé · **Issue** : #26493

**Où** : `src/services/polls/pollService.ts:197`, `src/services/polls/pollService.ts:69`, `src/services/polls/pollService.ts:163-174`, `src/routes/conversations/polls.ts:363`

**Vérifié dans le code** : services/gateway/src/services/polls/pollService.ts:198 : la fermeture utilise unsetOrNull('closedAt'), qui retient aussi un sondage dont le champ est absent.

### Preuve

`createPoll` n'écrit pas `closedAt` : le champ est ABSENT du document. `closeOnce` filtre ensuite `{ id: poll.id, closedAt: null }`, or sur MongoDB `null` ne retient que le champ présent et nul. Mesuré avec le vrai service, le vrai client Prisma et mongod (poll.ts) :
- le document stocké n'a pas la clé closedAt
- closePoll -> {"ok":true, … "closedAt":"2026-12-25T11:23:27.844Z"}
- événements closed : 0
- relu en base closedAt = null
- vote après fermeture -> {"ok":true…}
Le test ne le voit pas : pollMemoryPrisma.ts pose `closedAt: null` à la création et compare à `null` strictement. Le même piège est déjà documenté dans src/services/calls/callGroupConversation.ts et src/services/together/togetherGate.ts.

### Effet

L'auteur ferme son sondage et reçoit une réponse positive. Personne d'autre ne reçoit `poll:closed`, les votes restent acceptés, et le sondage réapparaît ouvert chez l'auteur au prochain chargement. Pour un sondage à échéance (`closesAt`), le refus de voter fonctionne, mais l'annonce de fermeture ne part jamais.

### Correctif

Fichier src/services/polls/pollService.ts.
1. Ajouter en tête : `import { unsetOrNull, type UnsetOrNull } from '../../utils/prisma-unset';`
2. Ligne 69, AVANT
```ts
    updateMany(args: { where: { id: string; closedAt: null }; data: { closedAt: Date } }): Promise<{ count: number }>;
```
APRÈS
```ts
    updateMany(args: { where: { id: string } & UnsetOrNull<'closedAt'>; data: { closedAt: Date } }): Promise<{ count: number }>;
```
(si le type générique ne s'écrit pas ainsi, utiliser `{ id: string } & ReturnType<typeof unsetOrNull<'closedAt'>>`).
3. Ligne 197, AVANT
```ts
  const { count } = await deps.prisma.poll.updateMany({ where: { id: poll.id, closedAt: null }, data: { closedAt } });
```
APRÈS
```ts
  const { count } = await deps.prisma.poll.updateMany({ where: { id: poll.id, ...unsetOrNull('closedAt') }, data: { closedAt } });
```
Ne pas se contenter d'écrire `closedAt: null` à la création : les sondages déjà en base n'ont pas la clé.
4. Dans pollMemoryPrisma.ts, retirer `closedAt: null` de `create`, et faire lire `where.OR` à `updateMany` (branche null : clé présente et nulle ; branche isSet:false : clé absente).

### Pourquoi cette solution

Une seule condition corrigée, avec l'outil que le dépôt emploie déjà. Alternative écartée : une reprise de données, inutile puisque la condition couvre les deux formes.

### Témoin à écrire

src/__tests__/unit/services/polls/ : créer un sondage, le fermer, et asserter que `emit.closed` est appelé une fois, que `closedAt` est relu non nul et qu'un vote ensuite est refusé. Rouge avant, une fois la base en mémoire rendue fidèle (champ absent). Ajouter aussi `closedAt` à la liste COLONNES de src/__tests__/soft-state-equality-filter-guard.test.ts, en triant les autres sites que la garde relèvera.

### Risque et compatibilité

Faible. Les clients savent déjà traiter `poll:closed`. Deux fermetures simultanées restent départagées par `count === 1`.

---

## social-complet-5 · Chaque lettre tapée après « @ » recharge tous les membres de la conversation, par une requête dont le coût croît plus vite que leur nombre

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : corrigé (8e84ef64745) · **Issue** : #26473

**Où** : `src/services/mentions/mentionSuggestions.ts:322-331`, `src/services/mentions/mentionSuggestions.ts:436-444`, `src/services/mentions/mentionSuggestions.ts:465-474`

**Vérifié dans le code** : services/gateway/src/services/mentions/mentionSuggestions.ts:320-346 : les fiches des membres sont gardées 60 s par conversation et lues par parts de 100 (utils/read-by-ids.ts) ; chaque lettre ne relit plus que les identifiants des membres.

### Preuve

`rankedMembers` lit `participant.findMany({ where: { conversationId, … }, include: { user } })`, sans borne, pour rendre 10 noms ; le cache Redis est rangé par texte tapé, donc chaque lettre recommence. Mesuré avec le vrai MentionSuggestionFinder sur mongod, machine chargée (charge 15 à 20 pour 4 cœurs, donc retenir les rapports) :
- 200 membres : 400 ms ; 1 000 : 879 ms ; 2 000 : 3 581 ms ; 5 000 : 9 511 à 14 121 ms
La cause est la jointure. Prisma traduit `id: { in: [N] }` en `$expr: { $and: [{ $or: [N fois $eq] }, …] }`. À identifiants égaux :
- 1 000 : Prisma 1 296 ms, commande brute `$in` 91 ms
- 5 000 : Prisma 15 168 ms, commande brute 144 ms
La lecture des 5 000 participants seule prend 76 à 111 ms.

### Effet

Dans une conversation de 1 000 membres, chaque lettre après « @ » attend près d'une seconde et occupe un cœur de MongoDB. À 5 000 membres, plusieurs secondes par lettre : la liste arrive après la fin du mot, et plusieurs personnes qui mentionnent en même temps ralentissent toute la base.

### Correctif

Fichier src/services/mentions/mentionSuggestions.ts : garder 60 s la liste ordonnée des membres PAR CONVERSATION (la lettre suivante filtre en mémoire), et charger les comptes par tranches de 100.
1. Imports et constante :
```ts
import { inBatches } from '../posts/inBatches';
const USERS_PER_READ = 100; // au-delà, un `in` Prisma coûte plus que linéairement sur MongoDB
```
2. AVANT
```ts
  private async rankedMembers(conversationId: string, currentUserId: string): Promise<SuggestedUser[]> {
    const members = await this.prisma.participant.findMany({
      where: { conversationId, ...PARTICIPATION_VIVANTE, userId: { not: currentUserId } },
      include: { user: { select: USER_SELECT } }
    });
    const activity = await this.loadConversationActivity(conversationId);
    return [...members]
      .sort(byConversationActivity(activity))
      .flatMap(member => (member.user ? [member.user] : []));
  }
```
APRÈS
```ts
  private async rankedMembers(conversationId: string, currentUserId: string): Promise<SuggestedUser[]> {
    // Même préfixe que les suggestions : `invalidateConversation` emporte aussi cette clé.
    const key = `${CACHE_PREFIX}:${conversationId}:members`;
    const known = await this.readRoster(key);
    const roster = known ?? (await this.loadRoster(conversationId));
    if (known === null && roster.length > 0) await this.writeRoster(key, roster);
    return roster.filter(user => user.id !== currentUserId);
  }

  private async loadRoster(conversationId: string): Promise<SuggestedUser[]> {
    const [rows, activity] = await Promise.all([
      this.prisma.participant.findMany({ where: { conversationId, ...PARTICIPATION_VIVANTE }, select: { userId: true } }),
      this.loadConversationActivity(conversationId)
    ]);
    const ids = [...new Set(rows.flatMap(row => (row.userId ? [row.userId] : [])))];
    const slices = Array.from({ length: Math.ceil(ids.length / USERS_PER_READ) }, (_, i) =>
      ids.slice(i * USERS_PER_READ, (i + 1) * USERS_PER_READ)
    );
    const users: SuggestedUser[] = [];
    await inBatches(
      slices.map(slice => async () => {
        users.push(...(await this.prisma.user.findMany({ where: { id: { in: slice } }, select: USER_SELECT })));
      }),
      5
    );
    return users
      .map(user => ({ user }))
      .sort(byConversationActivity(activity))
      .map(({ user }) => user);
  }
```
3. Écrire `readRoster` et `writeRoster` sur le modèle exact de `readCache` et `writeCache` (JSON, CACHE_TTL_SECONDS, erreur journalisée), avec le type SuggestedUser[].
4. Ne pas toucher à `resolveScope` : le droit de lire la conversation reste vérifié à chaque appel, avant tout cache.

### Pourquoi cette solution

Chargement des comptes mesuré avec la même `inBatches` : 1 000 comptes 898 ms -> 239 ms ; 2 000 comptes 2 132 ms -> 437 ms ; 5 000 comptes 667 ms. Et ce coût se paie une fois par minute et par conversation, plus une fois par lettre. Alternatives écartées : une commande brute `$in` (encore plus rapide, mais il faut recopier la conversion des types) ; un `take` sur les participants, qui cacherait des membres.

### Témoin à écrire

src/__tests__/unit/services/mention-suggestions-order-14052.test.ts (ou un fichier voisin) : 250 membres, appeler `forConversation` avec « a », « al », « ali ». Asserter que `participant.findMany` n'est appelé qu'une fois, qu'aucun `user.findMany` ne reçoit plus de 100 identifiants, et que l'ordre rendu ne change pas. Rouge avant : trois lectures, et un `include`.

### Risque et compatibilité

Un membre arrivé ou un nom changé peut manquer jusqu'à 60 s, comme aujourd'hui avec le cache par texte. La liste pèse environ 150 octets par membre dans Redis. Les doubles de Prisma qui rendent `include.user` sont à adapter.

---

## social-complet-6 · Supprimer ou modifier un commentaire parcourt toute la collection des notifications, dans la requête de l'utilisateur

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (cfa517b2322) · **Issue** : #26461

**Où** : `src/services/posts/retractCommentNotifications.ts:131-144`, `src/services/PostCommentService.ts:697`, `src/services/posts/reproduceEditedSubjectNotifications.ts:191-207`, `src/services/PostCommentService.ts:361`, `src/services/notifications/retractReactionNotifications.ts:170-195`, `src/services/posts/publicationVoice.ts:29-36`

**Vérifié dans le code** : packages/shared/prisma/migrations/2026-12-26-hot-read-indexes.mongodb.js:64-65 ajoute les deux index creux sur commentId, et le même script celui de PostMedia.filePath (schema.prisma:5452).

**Ce qui reste** : Jouer la migration.

### Preuve

Les filtres portent sur `context.commentId` et `metadata.commentId`. Aucun index ne les couvre : ni dans schema.prisma (Notification : userId+isRead+expiresAt, userId+type+createdAt+id, userId+createdAt+id, createdAt, type, userId+isRead+createdAt), ni dans les migrations, où 2026-11-01-notification-post-link-indexes ne traite que les publications. Plan mesuré sur 15 000 notifications avec tous les index actuels, posés à la main (idx.ts) :
- suppression : COLLSCAN, 15 000 documents lus, 0 rendu
- modification : IXSCAN(_id_) puis lecture de tout, 15 000 lus, 0 rendu
- réaction retirée d'un commentaire : index sur `type`, 5 001 lus, 0 rendu
- après deux index : 0 document lu dans les trois cas
Les deux premiers appels sont attendus (`await`) avant la réponse. Même manque, non mesuré : `PostMedia.filePath` n'a aucun index, et publicationVoice.ts filtre dessus quand on republie une voix copiée.

### Effet

Le temps de suppression et de modification d'un commentaire croît avec le nombre total de notifications de la plateforme. La migration de novembre dit avoir mesuré 287 ms par lecture à 200 001 lignes sur la forme jumelle.

### Correctif

1. Copier packages/shared/prisma/migrations/2026-11-01-notification-post-link-indexes.mongodb.js vers une migration datée du jour, `…-notification-comment-link-indexes.mongodb.js`, et n'y changer que :
```js
const specs = [
  { collection: 'Notification', name: 'Notification_context_commentId_idx', key: { 'context.commentId': 1 } },
  { collection: 'Notification', name: 'Notification_metadata_commentId_idx', key: { 'metadata.commentId': 1 } },
];
```
puis, dans `sampleFilter`, remplacer les trois `postId` par `commentId`, retirer la ligne `type: { $ne: 'content_removed' }`, et ajuster le titre et l'en-tête. Garder `sparse: true` et DRY_RUN.
2. Dans schema.prisma, modèle PostMedia, ajouter `@@index([filePath])`, et la même clé dans une seconde entrée de migration, celle-ci sans `sparse`. Un index sur un chemin Json ne se déclare pas dans Prisma : les deux premiers vivent seulement dans la migration.
3. Aucun changement de code.
4. Jouer sur le staging avec DRY_RUN=1, puis pour de vrai. En production, attendre l'accord du porteur.

### Pourquoi cette solution

De 15 000 documents lus à 0, sans toucher au code ni aux données. Index creux : les notifications de messages n'y entrent pas. Alternative écartée : ajouter une colonne `commentId`, qui demanderait de réécrire toutes les lignes existantes.

### Témoin à écrire

Pas de témoin unitaire pour un index. La migration imprime le plan avant et après : exiger « IXSCAN » et 0 à quelques documents lus dans la sortie jointe à la PR. Si un test compare le schéma aux migrations, le rejouer.

### Risque et compatibilité

Deux index de plus à écrire, creux. Leur création prend du temps sur une grosse collection : la faire hors pointe.

### Correction apportée par la contre-vérification

Garder les deux index creux `commentId` de Notification dans la copie du script de 2026-11-01. Poser `PostMedia_filePath_idx` à part, non creux, dans `specs` de packages/shared/prisma/migrations/2026-12-26-hot-read-indexes.mongodb.js (ou un script daté du même modèle), avec `@@index([filePath])` sur PostMedia au schéma et l'entrée EXPECTED du témoin hot-read-indexes-migration.test.ts. En production, feu vert du porteur.

**À coordonner avec** : PR #26450 modifie schema.prisma (conflit possible pour l'étape 2 seulement)

---

## social-complet-7 · Un sticker de bibliothèque posé dans un commentaire ne s'affiche que chez son propriétaire : la lecture cherche des commentaires qu'elle ne peut jamais trouver

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (faedcc2a8ed) · **Issue** : #26460

**Où** : `src/services/stickers/userStickerReadAccess.ts:108`, `src/routes/stickers.ts:306`, `src/services/messaging/messageStickerRefSend.ts:97`

**Vérifié dans le code** : services/gateway/src/services/stickers/userStickerReadAccess.ts:109 filtre avec NOT_DELETED, soit { isSet: false } (services/posts/softDelete.ts:14) : un commentaire vivant est bien trouvé.

### Preuve

La règle lit `prisma.postComment.findMany({ where: { id: { in: commentIds }, deletedAt: null } … })`. Or un commentaire vivant n'a PAS la clé `deletedAt` (PostCommentService.ts:193 ne l'écrit pas), et `null` ne retient pas une clé absente. Mesuré avec la vraie fonction, un vrai post PUBLIC et un vrai commentaire (stick.ts) :
- champ deletedAt dans le document commentaire : false
- sticker cité dans un POST public, lu par un tiers -> true
- sticker cité dans un COMMENTAIRE du même post, même tiers -> false
C'est le seul lecteur de `PostComment` relevé avec cette égalité nue ; les autres passent par NOT_DELETED. Le test stickers-read.test.ts ne contient aucun cas de commentaire.

### Effet

Quelqu'un commente une publication avec un sticker de « Mes stickers ». Les autres lecteurs reçoivent un 404 et voient une image manquante. L'auteur le voit, donc il ne comprend pas. Le même refus empêche un lecteur de renvoyer ce sticker dans un message.

### Correctif

Fichier src/services/stickers/userStickerReadAccess.ts.
Ajouter : `import { unsetOrNull } from '../../utils/prisma-unset';`
AVANT
```ts
(await prisma.postComment.findMany({ where: { id: { in: commentIds }, deletedAt: null }, select: { id: true, postId: true } }))
```
APRÈS
```ts
(await prisma.postComment.findMany({ where: { id: { in: commentIds }, ...unsetOrNull('deletedAt') }, select: { id: true, postId: true } }))
```
Ne rien changer à la suite : la règle d'accès à la publication reste appliquée.

### Pourquoi cette solution

Une ligne, avec l'outil du dépôt ; un commentaire supprimé (date présente) reste refusé. Alternative écartée : lire sans filtre puis trier en mémoire, plus de code pour le même résultat.

### Témoin à écrire

src/__tests__/unit/routes/stickers-read.test.ts : ajouter un sticker cité par un commentaire SANS clé `deletedAt` sous un post public, et asserter 200 pour un tiers ; puis le même commentaire avec une date, et asserter 404. Le double de `postComment.findMany` doit distinguer clé absente et clé nulle (helpers/mongo-where.ts en porte les règles). Rouge avant : le premier cas rend 404.

### Risque et compatibilité

Le changement ouvre une lecture prévue par l'en-tête du fichier (« ou d'un commentaire de publication »), toujours bornée par `canUserConsumePost`. Aucun contrat client ne change.

---

## social-complet-9 · La Gloire d'un succès est perdue pour toujours si la base échoue une seule fois au moment de la créditer

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (b12ecaddab2) · **Issue** : #26477

**Où** : `src/services/achievements/AchievementAnnounce.ts:98-116`, `src/services/achievements/AchievementAnnounce.ts:176-184`

**Vérifié dans le code** : Le crédit passe d'abord, et le succès n'est enregistré que s'il a réussi (services/achievements/AchievementAnnounce.ts).

**Ce qui reste** : Deux familles de succès (taille d'une conversation ou d'une communauté rejointe) ne se remesurent qu'au prochain geste comparable.

### Preuve

Le code grave d'abord le succès (`engagementMilestone.create`), puis crédite la Gloire dans un `catch` muet qui promet « Rattrapée par un prochain balayage ». Mais le passage suivant saute tout palier déjà gravé (`dejaGraves?.has` ou P2002) avant le crédit. Mesuré avec la vraie fonction, en faisant échouer `gloryLedger.create` une seule fois (gloire.ts) :
1. panne d'un instant : succès gravés 2, lignes de Gloire 0
2. balayage suivant, base rétablie : 2 et 0
3. geste suivant : 2 et 0
- témoin sans panne : succès 2, Gloire 2

### Effet

Un joueur voit son succès mais n'en reçoit jamais la Gloire, ce qui baisse son rang. Rien n'est journalisé, donc personne ne peut le savoir ni le réparer.

### Correctif

Fichier src/services/achievements/AchievementAnnounce.ts : créditer AVANT de graver (le crédit est déjà protégé du double paiement par l'unicité userId + requestId), et seulement si le succès n'est pas déjà gravé.
AVANT (corps de la boucle, après la ligne `dejaGraves?.has`)
```ts
    try {
      await prisma.engagementMilestone.create({
        data: { userId, milestoneType: 'achievement', milestoneKey: achievementKey(family, palier) },
      });
      plusHautNeuf = palier;
      await creditAchievementGlory(prisma, userId, achievementKey(family, palier));
    } catch (err) {
```
APRÈS
```ts
    const jalon = { userId, milestoneType: 'achievement', milestoneKey: achievementKey(family, palier) };
    const dejaLa = await prisma.engagementMilestone.findUnique({
      where: { userId_milestoneType_milestoneKey: jalon },
      select: { id: true },
    });
    if (dejaLa) continue;
    // La Gloire d'abord : si elle échoue, rien n'est gravé et le prochain passage rejoue les deux.
    if (!(await creditAchievementGlory(prisma, userId, jalon.milestoneKey))) continue;
    try {
      await prisma.engagementMilestone.create({ data: jalon });
      plusHautNeuf = palier;
    } catch (err) {
```
(le reste du `catch` ne change pas)
Et `creditAchievementGlory` rend un booléen et parle :
```ts
async function creditAchievementGlory(prisma: PrismaClient, userId: string, milestoneKey: string): Promise<boolean> {
  try {
    await new GloryService(prisma).creditAchievement(userId, milestoneKey);
    return true;
  } catch (err) {
    log.warn('gloire du succès non créditée : succès rejoué au prochain passage', { userId, milestoneKey, error: err instanceof Error ? err.message : String(err) });
    return false;
  }
}
```
Même défaut, hors de cette zone, à traiter dans le même esprit : EngagementService.ts:822-840 (`tryAwardAchievement` grave, puis `game.onAchievement` avale l'erreur).

### Pourquoi cette solution

L'échec devient rejouable et visible, sans tâche de réparation. Un palier déjà gravé coûte une lecture indexée au lieu d'une écriture refusée. Les succès gravés avant la Gloire (#9390) ne sont pas payés rétroactivement. Alternative écartée : effacer le succès gravé quand le crédit échoue, car l'effacement échouerait dans la même panne.

### Témoin à écrire

Nouveau src/__tests__/unit/services/achievements/AchievementAnnounce.glory-replay.test.ts : double en mémoire où `gloryLedger.create` lève une fois ; deux appels de `graveEtAnnonce` ; asserter une ligne de Gloire par palier franchi. Rouge avant : zéro.

### Risque et compatibilité

Un crédit qui échoue durablement retarde aussi le succès ; le journal le dit. Les doubles de Prisma des tests de succès doivent offrir `engagementMilestone.findUnique`.

---

## social-complet-10 · Le tirage « au hasard » des suggestions d'amis ne pioche que dans les 300 mêmes comptes

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (cad7d7e699a) · **Issue** : #26473

**Où** : `src/services/friendSuggestions/FriendSuggestionService.ts:370-395`, `src/services/friendSuggestions/FriendSuggestionService.ts:260`

**Vérifié dans le code** : La fenêtre de tirage des suggestions se décale chaque jour et reboucle sur tout l'annuaire (services/friendSuggestions/dailySelection.ts).

### Preuve

`user.findMany({ where: …, select: { id: true }, take: RANDOM_POOL_SCAN })`, avec RANDOM_POOL_SCAN = 300, sans tri ni point de départ : la base rend toujours les mêmes premiers comptes, et le hachage du jour ne mélange que ceux-là. Mesuré avec la vraie méthode sur 2 000 comptes éligibles, 120 lecteurs et 120 jours différents (hasard.ts) : 300 comptes distincts tirés, 1 700 jamais tirés.

### Effet

Au-delà de 300 comptes parlant la langue du lecteur, les autres ne sont jamais proposés par ce tirage, et les 300 élus sont proposés à tout le monde.

### Correctif

Fichier src/services/friendSuggestions/FriendSuggestionService.ts.
1. Ajouter `platformUserCount: number` au type ViewerContext, et `platformUserCount,` dans l'objet que rend `viewerContext` (la valeur est déjà comptée ligne 260).
2. Dans `randomPool`, AVANT
```ts
    const rows = await this.prisma.user.findMany({
      where: {
        ...contactLookupScope({ blockedRelatedIds: [] }),
        OR: [ … ],
      },
      select: { id: true },
      take: RANDOM_POOL_SCAN,
    });
```
APRÈS
```ts
    const where = {
      ...contactLookupScope({ blockedRelatedIds: [] }),
      OR: [ … ], // inchangé
    };
    const window = (skip: number) =>
      this.prisma.user.findMany({ where, select: { id: true }, orderBy: { id: 'asc' }, skip, take: RANDOM_POOL_SCAN });
    const start =
      Number.parseInt(tieBreakKey(viewer.id, 'random-window', params.day).slice(0, 8), 16) % Math.max(1, context.platformUserCount);
    const first = await window(start);
    const rows = first.length < RANDOM_POOL_SCAN && start > 0 ? [...first, ...(await window(0))] : first;
```
La suite (Set, filtre, tri, slice) ne change pas, mais dédoublonner avant le tri : `[...new Set(rows.map((row) => row.id))]`.

### Pourquoi cette solution

Tous les comptes deviennent atteignables, avec une à deux lectures bornées à 300 lignes. Alternative écartée : `$sample`, qui change à chaque appel alors que la suggestion du jour doit rester stable.

### Témoin à écrire

src/__tests__/unit/services/friendSuggestions/FriendSuggestionService.test.ts : 1 000 comptes éligibles, 60 jours simulés, asserter plus de 300 comptes distincts proposés, et la même liste deux fois le même jour. Rouge avant : au plus 300. Le double de Prisma doit appliquer `skip` et `orderBy`.

### Risque et compatibilité

`skip` parcourt les lignes sautées : acceptable à quelques milliers de comptes, à remplacer par un curseur d'identifiant au-delà de 100 000. La liste du jour changera une fois au déploiement.

### Correction apportée par la contre-vérification

Compter avec le MÊME `where` que la requête (`user.count({ where })`), tirer le décalage du jour modulo ce compte, trier par `id`, lire la fenêtre, compléter par le début si elle est courte, puis dédoublonner. `tieBreakKey` rend de l'hexadécimal sha256 : en convertir un préfixe en entier convient. Témoin : une langue parlée par peu de comptes parmi beaucoup, deux jours différents, deux tirages différents.

**À coordonner avec** : issue #26118 (accumulation des suggestions) : même service, à coordonner
