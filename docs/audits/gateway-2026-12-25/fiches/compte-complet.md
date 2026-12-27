# Compte et contacts, second passage

6 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## compte-complet-2 · La langue et le pays de l'appareil sont réécrits en base même quand ils n'ont pas changé, et les requêtes parallèles d'un même compte se bloquent entre elles

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (3a4cc09e225) · **Issue** : #26459

**Où** : `src/middleware/deviceLocale.ts:157-201`, `src/middleware/deviceCountry.ts:140-184`, `src/server.ts:764`, `src/server.ts:771`, `src/middleware/auth.ts:726-736`

**Vérifié dans le code** : services/gateway/src/middleware/deviceHintWriter.ts:71-78 : la place est prise avant l'écriture, et l'écriture ne vise que les comptes dont la valeur diffère ; deviceLocale.ts:33 et deviceCountry.ts:21 s'en servent.

### Preuve

Les deux crochets sont des `preHandler` globaux, attendus par chaque requête authentifiée.

Trois défauts se cumulent :
- Le garde « valeur déjà en base » lit `req.user.deviceLocale`, un champ que `auth.ts:728-733` ne pose jamais (seulement `userId`, `username`, `isAnonymous`). Le commentaire du fichier le reconnaît (« mainly exercised by tests »).
- `lastUpdateByUserId.set(userId, now)` vient APRÈS `await prisma.user.update(...)`. Toutes les requêtes parties ensemble passent donc le délai de 5 minutes et écrivent toutes.
- Elles écrivent le même document `User` : Mongo rend des conflits d'écriture que le moteur Prisma rejoue.

Mesure sur le banc (vrais middlewares, base déjà à `fr`/`FR`, en-têtes `fr-FR`/`FR`, donc rien à écrire) :
- 1 requête : 6 opérations Mongo, dont 2 écritures.
- 10 requêtes simultanées : 127 à 156 opérations, médiane 413 à 514 ms.
- 20 requêtes simultanées : 476 à 698 opérations, médiane 1 095 à 1 996 ms.

`updatedAt` du compte bouge à chaque fois.

Avec le correctif ci-dessous, 20 requêtes : 2 opérations, médiane 0,3 ms, `updatedAt` inchangé. Valeur changée ou absente : 6 opérations, valeur bien écrite.

Machine chargée (charge moyenne 14) : les durées sont indicatives, les nombres d'opérations sont exacts.

### Effet

À l'ouverture de l'application, le client lance une rafale de requêtes parallèles. `X-Device-Locale` part sur chaque appel web (`apps/web/src/lib/api/http.ts:498`) et iOS envoie les deux en-têtes. Chaque requête de la rafale attend des écritures inutiles qui se gênent entre elles, juste au moment où l'utilisateur attend son premier écran. Cela recommence toutes les 5 minutes par compte et par processus, et pour tout le monde après un redémarrage.

### Correctif

Même modification dans les deux fichiers. `deviceLocale.ts`, l.181-201.
Avant :
```ts
try {
  await prisma.user.update({
    where: { id: userId },
    data: { deviceLocale: normalized },
  });
  if (!lastUpdateByUserId.has(userId) && lastUpdateByUserId.size >= MAX_TRACKED_USERS) {
    pruneStaleDebounceEntries(now);
  }
  lastUpdateByUserId.set(userId, now);
} catch (err) {
```
Après :
```ts
if (!lastUpdateByUserId.has(userId) && lastUpdateByUserId.size >= MAX_TRACKED_USERS) {
  pruneStaleDebounceEntries(now);
}
// Pris AVANT l'écriture : une rafale de requêtes n'écrit qu'une fois.
lastUpdateByUserId.set(userId, now);
try {
  await prisma.user.updateMany({
    where: {
      id: userId,
      OR: [
        { deviceLocale: { not: normalized } },
        { deviceLocale: null },
        { deviceLocale: { isSet: false } },
      ],
    },
    data: { deviceLocale: normalized },
  });
} catch (err) {
  // L'écriture n'a pas eu lieu : la requête suivante réessaie.
  lastUpdateByUserId.delete(userId);
```
Le reste du `catch` (journal `warn`) ne change pas.

Dans `deviceCountry.ts` (l.164-184), faire la même chose avec `deviceCountry`.

Garder les TROIS branches du `OR` : avec Prisma et MongoDB, `{ not: valeur }` seul ne retient ni un champ à `null` ni un champ absent.

### Pourquoi cette solution

20 requêtes parallèles passent d'environ 500 à 700 opérations Mongo à 2, et une valeur inchangée n'écrit plus rien. Écarté : lire `authContext.registeredUser.deviceLocale`, car cette ligne vient d'un cache Redis et `deviceCountry` n'y est pas. Écarté : ne plus attendre l'écriture, car les écritures inutiles et les conflits resteraient.

### Témoin à écrire

Dans `src/__tests__/unit/middleware/deviceLocale.test.ts` et `deviceCountry.test.ts` : lancer 10 appels en `Promise.all` pour le même compte et asserter UN seul appel d'écriture. Rouge aujourd'hui : 10 appels. Ajouter un témoin sur la clause `where` (les trois branches du `OR`) et garder celui de la panne : un second appel après un échec réessaie. Les attentes existantes sur `user.update` deviennent `user.updateMany`.

### Risque et compatibilité

Faible. Un changement de langue dans les 5 minutes qui suivent une écriture reste ignoré, comme aujourd'hui. Les doubles Prisma des suites qui montent ces crochets doivent offrir `user.updateMany`. Une requête parallèle peut continuer avant que l'écriture soit finie : sans conséquence, la requête en cours ne relit pas cette valeur.

---

## compte-complet-3 · Une fiche affiche « Demande envoyée » sur une personne qui est déjà une amie

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (af922e52277) · **Issue** : #26473

**Où** : `src/routes/directory/person.ts:176-184`, `src/routes/directory/person.ts:188-198`

**Vérifié dans le code** : services/gateway/src/routes/directory/person.ts:175-188 : la recherche écarte les refus du lecteur et trie les demandes, l'acceptée d'abord.

### Preuve

`relationAvec` lit `friendRequest.findFirst({ where: { OR: [lecteur vers cible, cible vers lecteur] } })` sans `orderBy`. `FriendRequest` n'a aucune contrainte d'unicité, seulement deux index : `[receiverId,status,createdAt]` et `[senderId,status,createdAt]`.

Deux lignes pour une même paire sont normales :
- La demande acceptée reste en base quand on demande ensuite le cran « Proche ». `friend-requests-core.ts` l'écrit : « Une demande acceptée est l'histoire d'un cran déjà franchi ».
- Un refus dans un sens reste quand l'autre personne demande ensuite.

Mesure sur le banc, avec la requête exacte et les index du schéma :
- A et B amis par la demande de B, puis A demande « Proche » : A lit la ligne `pending` de A, donc `relation: 'pending_sent'` au lieu de `friend`.
- B refusé par A, puis A demande et B accepte : B lit sa ligne `rejected`, donc `pending_sent` alors qu'ils sont amis.

Avec le correctif, les cinq cas joués (dont les deux ordres d'insertion et deux refus croisés) rendent la bonne ligne des deux côtés.

### Effet

Dès qu'une personne propose à un ami de passer « Proche », la fiche de cet ami (`GET /directory/people/:handle?expand=relation`) lui dit qu'ils ne sont pas amis. Le web en fait l'état `pendingSent` (`apps/web/src/lib/profile/relation.ts:80`), et iOS décode le même champ. `relationRequestId` désigne alors la demande de cran, pas la relation : le bouton d'annulation agit sur elle.

### Correctif

`src/routes/directory/person.ts`, l.176-184.
Avant :
```ts
fastify.prisma.friendRequest.findFirst({
  where: {
    OR: [
      { senderId: viewerId, receiverId: cibleId },
      { senderId: cibleId, receiverId: viewerId },
    ],
  },
  select: { id: true, status: true, senderId: true },
}),
```
Après :
```ts
fastify.prisma.friendRequest.findFirst({
  where: {
    OR: [
      { senderId: viewerId, receiverId: cibleId },
      // Un refus du LECTEUR ne compte pas : il cacherait sa propre demande en suspens.
      { senderId: cibleId, receiverId: viewerId, status: { in: ['accepted', 'pending'] } },
    ],
  },
  // Une paire peut avoir plusieurs lignes. Les trois statuts se suivent dans l'ordre voulu :
  // accepted, pending, rejected.
  orderBy: [{ status: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
  select: { id: true, status: true, senderId: true },
}),
```
Le reste de la fonction ne change pas.

### Pourquoi cette solution

Toujours une seule requête, sur les mêmes index, avec un tri limité aux quelques lignes de la paire. La réponse ne dépend plus de l'ordre où Mongo rend les documents. Écarté : `findMany` puis choix en mémoire, car il faudrait changer les doubles de neuf suites. Écarté : déduire la relation du seul niveau de cercle, car on perdrait `relationRequestId` et les demandes en attente.

### Témoin à écrire

Dans `src/__tests__/unit/routes/directory/person.test.ts` : une paire avec deux lignes, `accepted` de CIBLE et `pending` de TIERS, dans les DEUX ordres d'insertion. Attendre `relation: 'friend'` et `relationRequestId: null`. Ajouter deux refus croisés et attendre `pending_sent` (la règle RG-07 tient). Rouge aujourd'hui dans l'ordre où la ligne `pending` ou `rejected` sort en premier. Le double `repondALaBorne` ignore `status` et `orderBy` : lui apprendre `status.in` et le tri, sinon le témoin ne prouve rien. Le témoin « la borne NOMME les deux parties » (l.588-608) compare le `OR` exact et doit être mis à jour.

### Risque et compatibilité

Faible. Forme de réponse inchangée. L'ordre repose sur l'alphabet des trois statuts existants (`accepted`, `pending`, `rejected`, seuls écrits par le code) : un quatrième statut obligerait à revoir ce tri, d'où le commentaire.

---

## compte-complet-4 · Deux envois simultanés créent deux demandes d'amitié pour la même paire

**Gravité** : mineur · **Effort** : M · **État au 2026-12-25** : corrigé (febbc9a2c9f) · **Issue** : #26473

**Où** : `src/routes/directory/friend-requests-core.ts:119-123`, `src/routes/directory/friend-requests-core.ts:156-170`, `src/services/relations/relationRequestGate.ts:76-94`

**Vérifié dans le code** : Deux demandes simultanées, du même côté ou croisées, n'en laissent qu'une. MongoDB réel, 20 paires et deux envois ensemble : 40 demandes avant, 20 après, sans erreur. Un envoi seul passe de 4,4 à 7,9 ms.

**Ce qui reste** : Poser un index unique sur la paire après avoir compté les doublons déjà en base.

### Preuve

`hasStandingRequest` lit, puis plus loin `friendRequest.create` écrit. Rien ne les lie et le modèle n'a pas de `@@unique`.

Mesure sur le banc avec le vrai `envoyerDemande` : double envoi de A vers B, 20 paires sur 20 finissent avec deux demandes en attente. Envois croisés (A vers B et B vers A) : 20 sur 20.

Avec le verrou ci-dessous : 0 sur 20 et 0 sur 20, et une demande est créée dans les 40 cas.

Un renvoi portant le même `clientMutationId` n'est pas concerné : le journal des mutations s'en charge.

### Effet

Deux personnes qui s'ajoutent au même moment (deux téléphones côte à côte, c'est l'usage normal) obtiennent chacune une demande envoyée ET une reçue, avec deux notifications. Accepter l'une laisse l'autre « en attente » pour toujours : rien dans `friend-request-answer.ts` ne nettoie la seconde.

### Correctif

Un verrou court par paire autour de la vérification et de la création, dans `friend-requests-core.ts`.

1) Importer :
```ts
import { getCacheStore } from '../../services/CacheStore';
```

2) Déplacer sans le modifier le bloc qui va de `const existante = await hasStandingRequest(...)` jusqu'à la fin de l'appel `withMutationVerdict(...)` dans une fonction locale `jugerEtCreer()`. Elle rend soit `{ refus }` (les retours actuels), soit `{ demande, replayed, mot, langueDuMot }`.

3) L'appeler sous verrou :
```ts
const cle = `relation:request:${[emetteurId, receveurId].sort().join(':')}`;
const cache = getCacheStore();
if (!(await cache.setnx(cle, '1', 10))) {
  return { refus: { code: 409, message: 'Une demande d\'ami existe deja entre vous' } };
}
const issue = await jugerEtCreer().finally(() => cache.del(cle));
if ('refus' in issue) return issue;
const { demande, replayed, mot, langueDuMot } = issue;
```
Les notifications et la traduction restent APRÈS, hors du verrou.

La clé trie les deux identifiants : les envois croisés prennent donc le même verrou.

### Pourquoi cette solution

Deux appels Redis par envoi, un geste rare et déjà limité à 20 par minute. Le 409 rendu est celui que la personne recevrait une seconde plus tard. Écarté : créer puis vérifier (l'ordre des ObjectId n'est pas garanti entre deux processus, les deux peuvent se retirer). Un index unique partiel sur une clé de paire serait plus fort, mais demande une colonne et une migration de données : à garder pour plus tard.

### Témoin à écrire

Nouveau cas dans `src/__tests__/unit/routes/directory/friend-requests.test.ts` : un double dont `friendRequest.findFirst` attend une promesse commune, pour que les deux envois lisent avant toute écriture. Lancer A vers B et B vers A en `Promise.all`. Asserter un seul `create` et un seul 409. Rouge aujourd'hui : deux `create`.

### Risque et compatibilité

Faible. `envoyerDemande` est aussi appelé par `routes/friends.ts` et `routes/contact-exchange.ts` : rejouer leurs suites. Si Redis tombe, `CacheStore` se replie sur la mémoire du processus, donc la protection ne vaut plus entre deux passerelles, mais l'envoi marche toujours. Si le premier envoi est refusé, le second, arrivé pendant ce court instant, reçoit un 409 et doit réessayer.

---

## compte-complet-5 · Une seule coupure de Redis au mauvais moment bloque un compte pour toujours sur l'envoi de demandes et la recherche de personnes

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (a269f2309f6) · **Issue** : #26473

**Où** : `src/routes/directory/friend-requests.ts:296-306`, `src/routes/directory/people.ts:231-245`

**Vérifié dans le code** : L'expiration se pose à chaque passage si elle manque, et n'est jamais repoussée (utils/redis-budget.ts, partagé par quatre budgets).

### Preuve

Les deux budgets quotidiens posent l'expiration dans une seconde commande, et seulement au premier passage.
- friend-requests.ts:303-304 : `const total = await redis.incrby(cle, 1); if (total === 1) await redis.expire(cle, FENETRE_BUDGET_SECONDES);`
- people.ts:242-243 : `if (total === lignesDemandees) await redis.expire(...)`.

Si `expire` échoue ou si le processus s'arrête entre les deux, la condition n'est plus jamais vraie.

Preuve jouée avec la vraie fonction `budgetEpuise` et un Redis dont le premier `expire` lève « Connection is closed » : aucune expiration n'est jamais posée, le compteur monte sans fin, et tous les appels sont refusés à partir du 101e.

### Effet

Après un redémarrage de Redis ou de la passerelle au mauvais moment, un compte garde un compteur sans fin. Au 101e envoi cumulé, même des mois plus tard, il reçoit « Budget quotidien atteint. Il se réinitialise dans les prochaines heures », et rien ne se réinitialise. Seule une suppression manuelle de la clé le débloque. La recherche de personnes a le même défaut avec son propre plafond de lignes.

### Correctif

Utiliser la forme déjà présente dans le dépôt (`src/services/bloodLocation/bloodLocationDeps.ts:40`, `src/services/auth/reset-second-factor-attempts.ts:45`). Créer `src/utils/redis-daily-budget.ts` :
```ts
import type { Redis } from 'ioredis';

/** Incrément et expiration dans le même envoi ; `NX` ne repousse pas une fenêtre déjà ouverte. */
export async function consumeBudget(redis: Pick<Redis, 'multi'>, key: string, by: number, ttlSeconds: number): Promise<number> {
  const replies = await redis.multi().incrby(key, by).expire(key, ttlSeconds, 'NX').exec();
  const [error, total] = replies?.[0] ?? [new Error('budget counter: no reply'), null];
  if (error || typeof total !== 'number') throw error ?? new Error('budget counter: unexpected reply');
  return total;
}
```
friend-requests.ts, remplacer les l.303-304 par :
```ts
const total = await consumeBudget(redis, cle, 1, FENETRE_BUDGET_SECONDES);
```
people.ts, remplacer les l.242-243 par :
```ts
const total = await consumeBudget(redis, cle, lignesDemandees, FENETRE_BUDGET_SECONDES);
```
`NX` répare aussi les clés déjà bloquées : la première requête suivante leur donne une expiration.

### Pourquoi cette solution

Un aller-retour au lieu de deux au premier appel, et les comptes déjà coincés se débloquent seuls en 24 heures. Écarté : `expire` à chaque appel sans `NX`, qui repousserait la fenêtre et ne libérerait jamais un compte actif.

### Témoin à écrire

Témoin sur `creerGardesFriendRequests` : un double Redis où une clé sans expiration vaut déjà 5. Après un appel à `budgetEpuise`, asserter qu'une expiration existe. Rouge aujourd'hui : `total` vaut 6, donc `expire` n'est pas appelé. Même témoin sur `GET /directory/people`.

### Risque et compatibilité

`EXPIRE ... NX` demande Redis 7 ou plus ; le dépôt l'utilise déjà. Les doubles Redis des suites `friend-requests` et `people` doivent offrir `multi()`.

**À coordonner avec** : Même famille que le constat connu sur `social/anonymousReader.ts:142-181`, mais deux autres fichiers. À corriger ensemble avec le même outil. Vérifié sain : `upload-quota.ts` et `addressActivity.ts` reposent l'expiration à chaque appel.

---

## compte-complet-6 · Un identifiant d'appel mal formé rend une erreur illisible : « [object Object] »

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (321e1344b83) · **Issue** : #26465

**Où** : `src/middleware/validation.ts:55-62`, `src/routes/calls-lifecycle.ts:85`, `src/routes/calls-lifecycle.ts:221`, `src/routes/calls-lifecycle.ts:419`, `src/routes/calls-lifecycle.ts:548`, `src/routes/calls-consultation.ts:53`, `src/routes/calls-consultation.ts:144`, `src/routes/calls-consultation.ts:293`, `src/routes/calls-recording.ts:46`

**Vérifié dans le code** : Une demande mal formée rend un message en texte, un code et la liste des champs fautifs, au format commun.

### Preuve

`createValidationMiddleware` envoie `error: { code, message, details }`, un objet. `errorResponseSchema` déclare `error` comme une chaîne, et c'est la règle du dépôt (« `error` est une CHAÎNE PLATE »).

Ce contrôle tourne en `preValidation`, donc avant la validation de Fastify : c'est lui qui répond.

Reproduit avec le vrai middleware, `getCallSchema` et `errorResponseSchema` : `GET /calls/pas-un-id` rend 400 et `{"success":false,"error":"[object Object]"}`. Le code, le message et les détails sont perdus.

### Effet

Un client qui envoie une requête d'appel invalide reçoit un texte sans sens, sans `code` ni `message`. Il ne peut ni l'expliquer à l'utilisateur, ni choisir de réessayer ou non. Le diagnostic côté client est impossible.

### Correctif

`src/middleware/validation.ts`.

1) Ajouter l'import :
```ts
import { sendError } from '../utils/response.js';
```
2) L.55-62. Avant :
```ts
return reply.status(400).send({
  success: false,
  error: {
    code: 'VALIDATION_ERROR',
    message: 'Request validation failed',
    details: errors
  }
});
```
Après :
```ts
sendError(reply, 400, 'Request validation failed', {
  code: 'VALIDATION_ERROR',
  message: errors[0] ? `${errors[0].field}: ${errors[0].message}` : 'Request validation failed',
  details: { errors },
});
return reply;
```
Le `return reply` est obligatoire : dans un crochet `async`, il dit à Fastify que la réponse est partie.

### Pourquoi cette solution

Un seul producteur d'erreurs pour toute la passerelle, et un message que les clients savent déjà lire. Écarté : élargir le schéma pour accepter un objet, car cela casserait le contrat lu par les trois clients.

### Témoin à écrire

Dans `src/__tests__/unit/middleware/validation.test.ts`, monter une vraie instance Fastify avec `errorResponseSchema` en 400 et appeler `/calls/pas-un-id`. Asserter que `error` vaut `Request validation failed`, `code` vaut `VALIDATION_ERROR` et que `message` nomme `callId`. Rouge aujourd'hui : `error` vaut `[object Object]`. Le témoin l.80-91 lit `sent.error.details` : le réécrire sur `sent.errors`. Il était vert parce que son double de `reply` ne passe pas par le schéma.

### Risque et compatibilité

Très faible : aucun client ne peut dépendre de `[object Object]`. Vérifier que `utils/response` n'importe pas ce middleware, et que le double `reply` des suites `calls-*` accepte les appels de `sendError`.

### Correction apportée par la contre-vérification

sendError(reply, 400, 'Request validation failed', { code: 'VALIDATION_ERROR', message: errors[0] ? `${errors[0].field}: ${errors[0].message}` : 'Request validation failed', violations: errors.map(({ field, message }) => ({ path: field, message })) }); return reply; — `violations[{path,message}]` est le champ déjà déclaré par le schéma. Réécrire les deux témoins de src/__tests__/unit/middleware/validation.test.ts (l.63-78 et 80-91), qui figent l'ancienne forme objet.

**À coordonner avec** : Les fichiers d'appels sont en cours de correction sous #26465 ; ce correctif ne touche que `middleware/validation.ts`. La PR #26450 modifie `utils/response.ts` : garder la signature de `sendError` telle qu'elle sera après fusion.

---

## compte-complet-7 · Une catégorie de conversation demandée avec un identifiant invalide, ou renommée à vide, rend une erreur 500

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (a17f4359ab0) · **Issue** : #26474

**Où** : `src/routes/me/preferences/categories.ts:172`, `src/routes/me/preferences/categories.ts:506-515`, `src/routes/me/preferences/categories.ts:560`, `src/routes/me/preferences/categories.ts:596-602`, `src/routes/me/preferences/categories.ts:192`

**Vérifié dans le code** : Un identifiant invalide ou un nom vide rend 400 ; un null sur le nom, l'ordre ou le dépliage est ignoré.

### Preuve

Le schéma déclare `name: { type: 'string', nullable: true }`, puis le code fait `request.body.name.trim()` dès que `name !== undefined`. `categoryId` est un simple `string`, passé tel quel à Prisma.

Reproduit avec les vrais gestionnaires et les vrais schémas de route :
- `PATCH` avec `{"name":null}` : 500 `UPDATE_ERROR`.
- `PATCH /abc` : 500 (Prisma P2023, « Malformed ObjectID »).
- `DELETE /abc` : 500 `DELETE_ERROR`.

### Effet

Une erreur du client est comptée comme une panne du serveur. Une file hors ligne qui réessaie sur 500 la rejoue en boucle, alors qu'un 400 l'arrêterait. Dans la réorganisation par lot, un seul identifiant invalide fait répondre 500 alors que les autres écritures du `Promise.all` sont déjà parties et ne sont pas annoncées aux autres appareils.

### Correctif

`src/routes/me/preferences/categories.ts`.

1) Importer le motif partagé :
```ts
import { OBJECT_ID_PATTERN } from '@meeshy/shared/utils/object-id';
```
2) Dans les `params` des trois routes à `:categoryId` (lecture, mise à jour, suppression) et dans `updates.items.properties` (l.192). Avant :
```ts
categoryId: { type: 'string', description: 'ID de la catégorie' }
```
Après :
```ts
categoryId: { type: 'string', pattern: OBJECT_ID_PATTERN, description: 'ID de la catégorie' }
```
3) L.560. Avant :
```ts
if (request.body.name !== undefined) updateData.name = request.body.name.trim();
```
Après :
```ts
if (typeof request.body.name === 'string') updateData.name = request.body.name.trim();
```
Un `name: null` est alors ignoré, comme un champ absent.

4) Ajouter `400: errorResponseSchema` aux réponses déclarées de ces routes.

### Pourquoi cette solution

L'entrée est refusée avant tout aller-retour vers la base, avec le motif que les routes d'appel utilisent déjà. Écarté : attraper P2023 dans chaque `catch`, car cela laisse la lecture partir et se répète à chaque route.

### Témoin à écrire

Dans la suite des catégories, monter la route avec `updateCategoryRouteSharedOptions` : `PATCH /abc` attend 400, `PATCH` avec `name: null` attend 200 et un nom inchangé, `reorder` avec un identifiant invalide attend 400 et zéro écriture. Rouge aujourd'hui : 500 dans les trois cas.

### Risque et compatibilité

Un client qui utiliserait un identifiant local provisoire passerait de 500 à 400 : dans les deux cas l'écriture échoue. Le manifeste des routes et les catalogues d'API sont peut-être à régénérer. Les suites qui utilisent des identifiants comme `cat-1` devront prendre de vrais identifiants de 24 caractères.

### Correction apportée par la contre-vérification

Poser OBJECT_ID_PATTERN (@meeshy/shared/utils/object-id) sur les trois params et sur les identifiants de `reorder`. N'écrire un champ que si son type est bon (typeof name === 'string', typeof order === 'number', typeof isExpanded === 'boolean'), donc ignorer null au lieu de le remettre à Prisma. Nom vide après trim => 400 « Category name is required », comme à la création. Déclarer 400: errorResponseSchema. Témoins : order null, isExpanded null, name '  '.
