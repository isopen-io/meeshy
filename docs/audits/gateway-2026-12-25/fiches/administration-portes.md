# Administration

7 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## administration-portes-4 · Une diffusion peut partir deux fois à tous les membres, et une diffusion interrompue par un redéploiement reste bloquée pour toujours

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (d7e4849eac0) · **Issue** : #26478

**Où** : `src/routes/admin/broadcasts.ts:503`, `src/routes/admin/broadcasts.ts:568`, `src/jobs/broadcast-sender.ts:24`, `src/jobs/broadcast-inapp-sender.ts:109`

**Vérifié dans le code** : L'envoi se réserve par une écriture conditionnelle : 25 demandes triples, 25 départs multiples avant, 0 après. Un envoi arrêté est clos après 10 minutes en disant combien d'e-mails sont partis.

**Ce qui reste** : Reprendre une diffusion là où elle s'est arrêtée (deux champs à ajouter au schéma).

### Preuve

E-mail : `findUnique`, puis `if (broadcast.status !== 'READY')`, puis `update({ where: { id }, data: { status: 'SENDING' } })` sans condition, puis lancement de la tâche. La tâche ne vérifie que `status === 'SENDING'`, vrai pour les deux, et ne note pas les destinataires déjà servis. In-app : la route accepte READY ou SENT, sans regarder si un envoi est déjà en cours.

Mesuré, deux clients Prisma sur le banc :
- e-mail, code actuel : 25 doubles départs sur 25 essais ; avec `updateMany({ where: { id, status: 'READY' } })` : 0 sur 25.
- in-app, code actuel : 15 sur 15 ; avec le correctif ci-dessous : exactement un départ dans les 15 essais.

Blocage : la tâche tourne dans le processus. Après un redéploiement le statut reste `SENDING`, l'envoi exige `READY`, la suppression n'accepte que DRAFT ou READY, et aucun balayage de `SENDING` n'existe dans `src` (grep).

### Effet

Un double-clic, ou un réessai après une réponse lente, envoie deux e-mails ou deux notifications poussées à toute la base. Un redéploiement pendant l'envoi laisse une diffusion à moitié partie, sans geste possible dans la console.

### Correctif

`src/routes/admin/broadcasts.ts`. Ajouter `sendError` à l'import de `../../utils/response` (il n'y est pas).

E-MAIL, remplacer `adminBroadcast.update({ where: { id }, data: { status: 'SENDING', ... } })` par :
```ts
const reserve = await fastify.prisma.adminBroadcast.updateMany({
  where: { id, status: 'READY' },
  data: { status: 'SENDING', sentById: adminId, sentAt: new Date() },
});
if (reserve.count !== 1) {
  return sendError(reply, 409, 'Cette diffusion est déjà partie', { code: 'BROADCAST_ALREADY_SENT' });
}
```

IN-APP, remplacer l'`update` de la ligne 576 par :
```ts
const UNE_HEURE_MS = 60 * 60 * 1000;
const enCours = broadcast.inAppSentAt && !broadcast.inAppCompletedAt
  && Date.now() - broadcast.inAppSentAt.getTime() < UNE_HEURE_MS;
const reserve = enCours ? { count: 0 } : await fastify.prisma.adminBroadcast.updateMany({
  where: { id, updatedAt: broadcast.updatedAt },
  data: { inAppSentById: adminId, inAppSentAt: new Date(), inAppCompletedAt: null, inAppSentCount: 0, inAppFailedCount: 0 },
});
if (reserve.count !== 1) {
  return sendError(reply, 409, 'Un envoi est déjà en cours', { code: 'BROADCAST_ALREADY_SENT' });
}
```
La trace d'audit et le lancement de la tâche restent APRÈS la réservation.

REPRISE, dans un second lot : au démarrage, passer en `FAILED` les diffusions `SENDING` dont `updatedAt` a plus d'une heure, avec un `errorMessage` clair. Ne pas les relancer toutes seules : la tâche ne sait pas qui a déjà reçu.

### Pourquoi cette solution

La base décide du gagnant en une seule opération, même avec plusieurs passerelles. Une requête, comme avant. Écarté : un drapeau en mémoire (perdu au redémarrage), ou désactiver le bouton côté client (ne couvre pas le réessai).

### Témoin à écrire

Dans `src/__tests__/unit/routes/admin/admin-broadcasts-lifecycle.test.ts` : doubler `updateMany` pour rendre `{ count: 0 }`, asserter 409 et que `BroadcastSenderJob` n'est pas construit. Rouge avant : la route répond 200 et lance la tâche. Adapter `admin-routes-group3.test.ts:828-846` et 902, qui attendent `adminBroadcast.update`.

### Risque et compatibilité

La console doit afficher le 409 au lieu d'une erreur générique ; un client ancien verra un échec, ce qui est exact. Le renvoi in-app voulu après un envoi terminé reste possible.

### Correction apportée par la contre-vérification

Garder les deux réservations et le 409. Dans la reprise, passer en FAILED les SENDING dont updatedAt a plus d'une heure (la tâche écrit à chaque lot de 50) ET accepter FAILED dans la suppression, avec un message qui dit que des personnes ont peut-être déjà reçu l'envoi. Ne pas rouvrir l'envoi depuis FAILED tant que les destinataires servis ne sont pas notés.

---

## administration-portes-6 · Dans la liste des membres, les filtres « sans double authentification » et « e-mail non vérifié » oublient presque tous les comptes concernés

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (7608bcf4ec4) · **Issue** : #26481

**Où** : `src/services/admin/user-management.service.ts:185`, `src/routes/admin/user-list-filters.ts:93`, `src/services/auth/registration.service.ts:471`

**Vérifié dans le code** : services/admin/user-management.service.ts : « non » se lit null ou absent (unsetOrNull) sous AND ; témoins joués sur des documents sans la colonne.

### Preuve

Le filtre écrit `where.twoFactorEnabledAt = filters.twoFactorEnabled ? { not: null } : null`, et de même pour `emailVerifiedAt` et `phoneVerifiedAt`. Sur MongoDB, `null` dans Prisma ne correspond pas à une colonne ABSENTE. Or l'inscription (registration.service.ts:471) n'écrit ni `twoFactorEnabledAt` ni `emailVerifiedAt`.

Mesuré avec le VRAI `UserManagementService` sur le banc, 5 comptes : 3 créés sans ces champs, 1 vérifié, 1 avec `null` explicite :
`{"tous":5,"sans2FA":1,"emailNonVerifie":1,"telNonVerifie":1,"avec2FA":1}`
La réponse juste est 4 pour les trois filtres « non ».

La console envoie bien ces filtres : `apps/web/src/lib/admin/user-list.ts:36-38` (`OUI_NON`). Trois témoins gèlent le défaut avec `toBeNull()` (user-management.service.test.ts:152, 174, 196).

### Effet

Un administrateur cherche les comptes sans double authentification et n'en voit que ceux qui l'ont eue puis perdue. Il conclut que tout le monde est protégé. Même erreur pour les e-mails jamais vérifiés, la liste la plus utile contre les faux comptes.

### Correctif

`src/services/admin/user-management.service.ts`, importer `import { unsetOrNull } from '../../utils/prisma-unset';`.

AVANT
```ts
if (filters.emailVerified !== undefined) {
  where.emailVerifiedAt = filters.emailVerified ? { not: null } : null;
}
if (filters.phoneVerified !== undefined) {
  where.phoneVerifiedAt = filters.phoneVerified ? { not: null } : null;
}
if (filters.twoFactorEnabled !== undefined) {
  where.twoFactorEnabledAt = filters.twoFactorEnabled ? { not: null } : null;
}
```
APRÈS
```ts
const datees = [
  ['emailVerifiedAt', filters.emailVerified],
  ['phoneVerifiedAt', filters.phoneVerified],
  ['twoFactorEnabledAt', filters.twoFactorEnabled],
] as const;
const conditions = datees.flatMap(([colonne, voulu]) =>
  voulu === undefined ? [] : [voulu ? { [colonne]: { not: null } } : unsetOrNull(colonne)]
);
if (conditions.length > 0) where.AND = conditions;
```
Passer par `AND` est obligatoire : `unsetOrNull` rend un `OR`, et `where.OR` est déjà pris par la recherche.

### Pourquoi cette solution

`unsetOrNull` est l'outil du dépôt pour ce cas précis. Écarté : une migration qui écrirait `null` partout, plus risquée, et que le prochain compte créé rendrait fausse.

### Témoin à écrire

Réécrire les trois témoins `user-management.service.test.ts:144`, 166 et 188 : attendre `where.AND` contenant `unsetOrNull('twoFactorEnabledAt')`, etc. Ajouter un témoin qui combine `search` et `twoFactorEnabled: false` et vérifie que `where.OR` (recherche) et `where.AND` (filtre) sont tous les deux présents. Rouges avant.

### Risque et compatibilité

Les listes et leurs totaux vont grandir d'un coup dans la console : c'est la valeur juste, à annoncer. Les trois témoins actuels doivent changer, ils attestaient l'erreur.

---

## administration-portes-7 · Ouvrir la fiche d'un membre parcourt en entier les collections des messages, des réactions et des médias

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (db9a6ae09cd) · **Issue** : #26474

**Où** : `src/routes/admin/user-member-stats.ts:181`, `src/routes/admin/user-member-stats.ts:187`, `src/routes/admin/user-member-stats.ts:191`, `src/routes/admin/user-profile-images.ts:74`, `src/routes/admin/users.ts:862`

**Vérifié dans le code** : La fiche d'un membre se compte depuis ce qu'il a produit : plus aucun document lu chez les autres comptes.

### Preuve

`GET /admin/users/:userId/stats`, sans cache, compte à travers une relation : `message.count({ where: { sender: { userId } } })`, `reaction.count({ where: { participant: { userId } } })`, `postMedia.count({ where: { post: { authorId: userId } } })`. Prisma traduit cela en jointure sur toute la collection.

Mesuré au profileur, base de 8 000 messages, 5 000 réactions, 2 000 médias, mêmes index que le schéma, valeurs identiques avant et après :
- messages : 16 000 documents examinés, balayage complet ; après : 40 documents par l'index `senderId`.
- réactions : 10 000 ; après : 25.
- médias : 4 000 ; après : 10.
- préparation : 2 documents pour les participations, 5 pour les publications.
La machine était chargée ; seuls les documents examinés sont une mesure fiable. Index vérifiés dans `schema.prisma` : `Message @@index([senderId])`, `Reaction @@index([participantId])`, `Participant @@index([userId])`, `Post @@index([authorId, type, createdAt])`, `PostMedia @@index([postId, order])`.

### Effet

Le coût suit la taille de la PLATEFORME et non l'activité du membre. À un million de messages, chaque ouverture de fiche examine environ deux millions de documents pour le seul premier compteur, pendant que les utilisateurs se servent de la même base.

### Correctif

`src/routes/admin/user-member-stats.ts`, avant le `Promise.all` (vers la ligne 178) :
```ts
const [participations, publications] = await Promise.all([
  prisma.participant.findMany({ where: { userId }, select: { id: true } }),
  prisma.post.findMany({ where: { authorId: userId }, select: { id: true } }),
]);
const participantIds = participations.map((p) => p.id);
const postIds = publications.map((p) => p.id);
```
Puis remplacer :
```ts
// l.181
prisma.message.count({ where: { senderId: { in: participantIds }, deletedAt: null } }),
// l.187
prisma.reaction.count({ where: { participantId: { in: participantIds } } }),
// l.191
prisma.postMedia.count({ where: { postId: { in: postIds } } }),
```
Même remplacement pour `postWhere = { post: { authorId: userId } }` dans la galerie (`users.ts:862`), employé par `findMany` ET par `count`, et pour `profileImageCandidateWhere` (`user-profile-images.ts:74-86`).

### Pourquoi cette solution

Deux lectures courtes par index remplacent trois jointures complètes, avec des réponses identiques. Écarté : un cache, qui ne ferait que cacher le coût de la première ouverture de chaque fiche.

### Témoin à écrire

Dans la suite de `user-member-stats` : asserter que `message.count` reçoit `where.senderId.in` égal aux participations rendues par le double, et que ni `sender`, ni `participant`, ni `post` n'apparaît dans un `where` de comptage. Rouge avant.

### Risque et compatibilité

Un membre à des dizaines de milliers de publications produirait un `in` très long ; le cas n'existe pas à la taille actuelle. Rien ne change dans la réponse.

### Correction apportée par la contre-vérification

Ajouter un `take` littéral aux deux lectures. Compter les médias par lots d'environ 200 identifiants, ou par aggregateRaw avec un `$in` natif. Pour profileImageCandidateWhere, garder la forme par relation à la ligne 136 (une seule ligne visée par id) et, pour la liste, lire d'abord les posts AVEC leurs filtres (visibility, type, deletedAt). Appliquer le même remplacement à users.ts:862 dans ce lot.

---

## administration-portes-8 · Les classements de l'administration chargent des collections entières en mémoire, et trois d'entre eux donnent un ordre faux

**Gravité** : majeur · **Effort** : L · **État au 2026-12-25** : corrigé (bc7fb44d4a7) · **Issue** : #26481

**Où** : `src/routes/admin/system-rankings.ts:159`, `src/routes/admin/system-rankings.ts:184`, `src/routes/admin/system-rankings.ts:269`, `src/routes/admin/system-rankings.ts:416`, `src/routes/admin/system-rankings.ts:566`, `src/routes/admin/messages.ts:232`

**Vérifié dans le code** : MongoDB compte, ramène à la personne, trie puis coupe (routes/admin/ranking-pipelines.ts). Sur 10 000 messages et 10 000 réactions : « réactions reçues » 17 000 ms avant, 550 après ; « messages envoyés » 620 avant, 80 après. Trois ordres faux corrigés (réponses reçues, appels rejoints, communautés créées).

### Preuve

Sans borne ni cache, `period=all` accepté : `reactions_received` fait `reaction.groupBy({ by: ['messageId'] })` sans `take`, puis `message.findMany({ id: { in: <tous> } })`. Même forme pour `mentions_sent` (:232), `communities_created` (:269), `most_contacts` (:467), `most_referrals_via_sharelinks` (:451), `most_tracking_link_clicks` (:499) et `reaction_count` (:566). `GET /admin/messages/stats` (messages.ts:232) charge tous les expéditeurs de la période pour un top 10.

Ordres faux :
- `call_participations` (:416) coupe à `limit` par PARTICIPATION avant de regrouper par personne. Rejoué sur le banc, limite 2, A avec 4 appels dans 4 conversations, B et C avec 2 : code actuel `[["C",2],["B",2]]`, réponse juste `[["A",4],["B",2]]`.
- `replies_received` (:184) coupe à `limit * 5` messages avant le regroupement.
- `communities_created` (:275) cherche `role: 'admin'`, alors que la création d'une conversation pose `role: 'creator'` (`routes/conversations/core-lifecycle.ts:414`) : il compte le premier administrateur nommé, jamais le créateur.

### Effet

« Depuis toujours » sur les réactions fait voyager un compteur par message ayant reçu une réaction, puis chaque message, dans la mémoire du processus qui sert aussi le temps réel. Le classement des appels écarte la personne la plus active dès que ses appels sont répartis.

### Correctif

1) Ajouter dans un nouveau fichier `src/routes/admin/ranking-pipelines.ts` :
```ts
import type { Prisma } from '@meeshy/shared/prisma/client';

const depuis = (colonne: string, since: Date | null) =>
  since ? [{ $match: { [colonne]: { $gte: { $date: since.toISOString() } } } }] : [];

/** Entrée : lignes { _id: participantId, n }. Sortie : { _id: userId, n }, triée et bornée. */
const plierParCompte = (limit: number) => [
  { $lookup: { from: 'Participant', localField: '_id', foreignField: '_id', pipeline: [{ $project: { userId: 1 } }], as: 'p' } },
  { $unwind: '$p' },
  { $match: { 'p.userId': { $ne: null } } },
  { $group: { _id: '$p.userId', n: { $sum: '$n' } } },
  { $sort: { n: -1, _id: 1 } },
  { $limit: limit },
];

export const callParticipationsPipeline = (since: Date | null, limit: number) => [
  ...depuis('joinedAt', since),
  { $group: { _id: '$participantId', n: { $sum: 1 } } },
  ...plierParCompte(limit),
] as unknown as Prisma.InputJsonValue[];

export const reactionsReceivedPipeline = (since: Date | null, limit: number) => [
  ...depuis('createdAt', since),
  { $group: { _id: '$messageId', n: { $sum: 1 } } },
  { $lookup: { from: 'Message', localField: '_id', foreignField: '_id', pipeline: [{ $project: { senderId: 1 } }], as: 'm' } },
  { $unwind: '$m' },
  { $group: { _id: '$m.senderId', n: { $sum: '$n' } } },
  ...plierParCompte(limit),
] as unknown as Prisma.InputJsonValue[];
```
Ces étapes ont tourné sur le banc et rendent `[["A",4],["B",2]]` pour les deux.

2) Dans `case 'call_participations'` :
```ts
const lignes = await fastify.prisma.callParticipant.aggregateRaw({ pipeline: callParticipationsPipeline(startDate, limit) }) as unknown as { _id: { $oid: string }; n: number }[];
const sorted = lignes.map((l) => [l._id.$oid, l.n] as [string, number]);
const userMap = await fetchUserDetails(fastify, sorted.map(([id]) => id));
return buildUserRankings(sorted, userMap, canSeePresence);
```
Même forme pour `reactions_received` (sur `reaction`), `replies_received` et le top 10 de `messages.ts`.

3) `communities_created` : remplacer `role: 'admin'` par `role: { in: ['creator', 'CREATOR'] }`.

4) Mettre la réponse en cache 5 minutes par `entityType:criterion:period:limit`, comme `analytics.ts`, en ajoutant le droit `canSeePresence` à la clé : la présence servie en dépend.

### Pourquoi cette solution

La base regroupe et trie, la passerelle ne reçoit plus que `limit` lignes au lieu de toute la période. L'ordre devient juste parce que la coupe se fait après le regroupement. Écarté : poser un `take` sur les lectures actuelles, qui bornerait la mémoire en rendant les autres classements faux à leur tour.

### Témoin à écrire

Nouveau `src/__tests__/unit/routes/admin/ranking-pipelines.test.ts` : asserter que `$limit` arrive après le dernier `$group` et que la clé finale est le compte. Pour la route, asserter que `callParticipant.groupBy` n'est plus appelé et que `aggregateRaw` l'est une fois. Rouge avant. Un témoin sur `communities_created` qui attend le rang de créateur dans le `where`.

### Risque et compatibilité

`aggregateRaw` rend les identifiants sous la forme `{ $oid }` : les convertir. Les chiffres affichés vont changer, dans le bon sens. Les colonnes de date ne sont pas indexées seules sur `Reaction` ni `CallParticipant` : une période courte balaie encore la collection, mais une seule fois et dans la base. Procéder critère par critère.

### Correction apportée par la contre-vérification

Dans plierParCompte : `$unwind` avec preserveNullAndEmptyArrays et regroupement sur `{ $ifNull: ['$p.userId', '$_id'] }`, sans exclure les invités ; pour messages.ts, garder nom et drapeau guest. Mettre canSeeMembers ET canSeePresence dans la clé de cache. communities_created : 'creator' et 'CREATOR', et dire que les conversations sans créateur enregistré ne comptent pas. Adapter system-rankings.test.ts:556.

---

## administration-portes-9 · Deux routes d'administration lisent un rôle que la requête ne porte jamais : elles refusent tout le monde, et l'une effacerait toutes les notifications si on réparait ce champ

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (8515501addd) · **Issue** : #26481

**Où** : `src/routes/notifications.ts:776`, `src/routes/notifications.ts:811`, `src/routes/voice/types.ts:377`, `src/routes/voice/analysis.ts:434`, `src/middleware/auth.ts:726`

**Vérifié dans le code** : Les mesures du service vocal répondent à ADMIN et BIGBOSS ; elles refusaient tout le monde. L'effacement de toutes les notifications n'existe plus derrière sa route, qui répond toujours 403 (756bea0c3e3) et reste donc au manifeste.

### Preuve

Le middleware ne pose sur `request.user` que `userId`, `username` et `isAnonymous` (auth.ts:726-736) ; aucun autre site n'y écrit de rôle, et `jwtVerify` n'est appelé nulle part (grep).

- `DELETE /notifications/admin/clear-all` teste `user.role !== 'ADMIN' && user.role !== 'BIGBOSS'`, donc rend 403 à tous. Derrière : `notification.deleteMany({})`, sans borne, sans motif, sans trace d'audit. Son schéma dit « for testing ».
- `GET /voice/admin/metrics` passe par `isAdmin`, qui compare `user?.role === 'admin'` : le champ est absent, et la valeur en minuscules n'existe pas dans les rôles.

Les témoins de `notifications-routes.test.ts:916-972` sont verts parce qu'ils fabriquent `request.user.role` à la main. `docs/product/api-simplification/signals.md:35` recommandait déjà le retrait.

### Effet

Aujourd'hui, les métriques vocales sont inaccessibles, même au rang le plus élevé. Demain, quelqu'un qui ajoute `role` à `request.user` pour réparer une autre route arme l'effacement des notifications de TOUS les comptes, en une requête et sans trace.

### Correctif

1) `src/routes/notifications.ts` : supprimer la route `DELETE /notifications/admin/clear-all` (l.771 à la fin du bloc) et ses cinq témoins ; les remplacer par un témoin qui vérifie son absence, comme celui de `test/clear-all` à la ligne 870. Lancer `npm run route-manifest:generate`, puis `api-endpoints:generate`, `ios-endpoints:generate` et `android-endpoints:generate` : les trois catalogues la citent.

2) `src/routes/voice/analysis.ts:434`
AVANT : `preHandler: [(req, reply) => fastify.authenticate(req, reply)],`
APRÈS : `preHandler: [(req, reply) => fastify.authenticate(req, reply), requireAdminRank()],`
avec `import { requireAdminRank } from '../../middleware/authorize';`. Retirer le bloc `if (!isAdmin(request))`, puis la fonction `isAdmin` de `voice/types.ts` si `grep -rn "isAdmin(" src/routes/voice` ne rend plus d'appelant.

### Pourquoi cette solution

Une route qui refuse tout le monde se retire sans gêner personne, et le piège part avec elle. Écarté : poser `role` sur `request.user`, qui ouvrirait précisément l'effacement global.

### Témoin à écrire

`notifications-routes.test.ts` : `expect(() => getRoute(fastify, 'DELETE', 'admin/clear-all')).toThrow()`. Pour la voix, par `app.inject` avec le vrai middleware et `authContext.registeredUser.role = 'ADMIN'` : 200 attendu, et 403 pour MODERATOR. Rouges avant.

### Risque et compatibilité

Aucun appelant trouvé dans apps/web, apps/ios et apps/android, seulement les constantes des catalogues. La PR #26450 modifie aussi `route-manifest.json` : régénérer après fusion plutôt que résoudre à la main.

**À coordonner avec** : PR #26450 pour route-manifest.json seulement

---

## administration-portes-10 · L'ancienne émission du lien de connexion par e-mail n'est plus appelée par personne

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (52df8460f53) · **Issue** : #26481

**Où** : `src/services/MagicLinkService.ts:147`, `src/services/MagicLinkService.ts:632`, `src/services/MagicLinkService.ts:667`, `src/services/EmailService.ts:608`

**Vérifié dans le code** : L'ancienne émission est retirée ; un seul chemin envoie le lien de connexion.

### Preuve

`grep -rn "requestMagicLink(" src` hors tests ne rend que sa définition. `POST /auth/magic-link/request` appelle désormais `startAccountFromEmail` (routes/magic-link.ts). `checkRateLimit` (:632) et l'envoi privé `sendMagicLinkEmail` (:667) ne servent qu'à elle, et `EmailService.sendMagicLinkEmail` (:608) n'a que ce seul appelant. Restent vivantes : `validateMagicLink` (routes/magic-link.ts:313) et `issueLoginTokenForUser` (jobs/notification-digest.ts:226).

### Effet

Environ 190 lignes d'authentification et deux suites de tests entretiennent un chemin qui ne sert plus.

### Correctif

Dans `MagicLinkService.ts`, supprimer `requestMagicLink`, `checkRateLimit`, la méthode privée `sendMagicLinkEmail`, puis les constantes `MAX_REQUESTS_PER_HOUR` et `MAX_IP_REQUESTS_PER_HOUR`. Dans `EmailService.ts`, supprimer `sendMagicLinkEmail` et le type `MagicLinkEmailData` s'il n'est plus importé. Lancer `tsc --noEmit` et retirer ce que le compilateur ou la recherche signale sans usage (import, paramètre de constructeur). Garder `validateMagicLink`, `issueLoginTokenForUser` et tout ce qu'elles emploient. Corriger les deux commentaires de `account-from-email.ts` (l.41 et l.154) qui renvoient à `MagicLinkService.checkRateLimit`.

### Pourquoi cette solution

Un seul chemin d'émission à relire et à protéger. Écarté : garder les deux chemins, ce qui ferait relire et tester du code que rien n'appelle.

### Témoin à écrire

Retirer `MagicLinkService.rateLimit.test.ts` et les cas `requestMagicLink` de `MagicLinkService.test.ts` et `magic-link-identity.test.ts`. Garder les cas de validation. `identity-twins-retired.test.ts` double la méthode : retirer la ligne du double. Aucun témoin neuf nécessaire, les routes sont déjà couvertes par `magic-link-routes.test.ts`.

### Risque et compatibilité

La PR #26450 modifie `EmailService.ts` : faire ce lot après sa fusion. Les liens déjà envoyés restent valides, la validation ne change pas.

**À coordonner avec** : PR #26450 touche EmailService.ts

---

## administration-portes-12 · Les statistiques des signalements relisent tous les signalements traités depuis l'origine pour calculer une moyenne

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (9d9f1117927) · **Issue** : #26481

**Où** : `src/services/admin/report.service.ts:233`, `src/routes/admin/reports.ts:204`

**Vérifié dans le code** : La base calcule la moyenne. 20 000 signalements : 18 006 lignes et 1 215 065 octets avant, 7 lignes et 2 295 octets après ; réponse identique.

### Preuve

`getReportStats` appelle `report.findMany({ where: { status: { in: ['resolved', 'rejected'] }, resolvedAt: { not: null } }, select: { createdAt, resolvedAt } })` sans `take`, puis fait la moyenne en JavaScript avec `reduce`. `routes/admin/reports.ts:204` l'appelle à chaque ouverture, sans cache.

### Effet

Le coût grandit pour toujours avec l'historique de modération. Faible aujourd'hui, inutile à toute taille.

### Correctif

Remplacer le `findMany` du `Promise.all` par :
```ts
this.prisma.report.aggregateRaw({
  pipeline: [
    { $match: { status: { $in: ['resolved', 'rejected'] }, resolvedAt: { $ne: null } } },
    { $group: { _id: null, moyenneMs: { $avg: { $subtract: ['$resolvedAt', '$createdAt'] } } } },
  ],
})
```
Puis remplacer tout le bloc `if (resolvedWithTime.length > 0) { … }` par :
```ts
const [moyenne] = resolvedWithTime as unknown as { moyenneMs: number | null }[];
const averageResolutionTimeHours = (moyenne?.moyenneMs ?? 0) / (1000 * 60 * 60);
```
Je n'ai pas exécuté ce pipeline sur le banc : vérifier sur une base d'essai que la valeur sort en nombre simple.

### Pourquoi cette solution

Une ligne transférée au lieu d'une par signalement traité. L'index `status` existe (`Report @@index([status])`). Écarté : borner à N signalements, qui changerait le sens du chiffre.

### Témoin à écrire

Suite de `report.service` : `aggregateRaw` rend `[{ moyenneMs: 7200000 }]`, la moyenne vaut 2, et `report.findMany` n'est pas appelé. Second cas : tableau vide, moyenne 0. Rouge avant.

### Risque et compatibilité

Les doubles existants qui fournissent `report.findMany` pour cette statistique sont à adapter. Réponse inchangée.
