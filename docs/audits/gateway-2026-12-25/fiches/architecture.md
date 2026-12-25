# Architecture et simplification

10 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## architecture-1 · Le service de push existe en deux exemplaires dans le même processus, et son initialisation n'est pas protégée contre les appels simultanés : des clients APNs orphelins fuient, et le disjoncteur affiché n'est pas celui des messages.

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26468

**Où** : `src/socketio/MeeshySocketIOManager.ts:1720`, `src/services/PushNotificationService.ts:196`, `src/services/PushNotificationService.ts:227`, `src/services/PushNotificationService.ts:253`, `src/services/PushNotificationService.ts:980`, `src/utils/circuitBreaker.ts:415`, `src/services/admin/platform-probes.ts:92`

**Vérifié dans le code** : Un second exemplaire est toujours construit (src/socketio/MeeshySocketIOManager.ts:1291 et src/services/PushNotificationService.ts:985), et initialize() ne pose initialized = true qu'à la fin (PushNotificationService.ts:249-320), sans garde contre les appels simultanés.

### Preuve

Deux exemplaires : `const pushService = new PushNotificationService(this.prisma);` (MeeshySocketIOManager.ts:1720) sert les messages et les appels ; `getPushNotificationService(prisma)` sert talkie, SOS, chute, position partagée, injoignabilité, dispo d'appel, batterie, malaise, réveil E2EE, device-trust et routes/bring.

Initialisation : `if (this.initialized) return;` puis plusieurs `await import(...)`, puis `new apn.Provider` x2, et `this.initialized = true` seulement à la dernière ligne. Tout appel arrivé pendant ces await recommence.

Preuve exécutée (bun test, apn doublé, script <banc>/archi/proof/push.test.ts) :
« 10 initialize() simultanes => providers APNs construits: 20 » (attendu 2)
« disjoncteur du registre = celui de A ? false = celui de B ? true »
« A (messages) : OPEN | registre servi par /health/circuit-breakers : CLOSED ».

Le constructeur enregistre ses disjoncteurs sous les noms fixes 'fcm' et 'apns', et `register` fait `this.breakers.set(name, breaker)` : le dernier construit écrase le premier. Chaque Provider node-apn 8.2.0 garde 2 setInterval de battement (lib/client.js) ; les 18 orphelins ne sont plus référencés, donc jamais fermés.

### Effet

(1) Après un redémarrage, une rafale de messages vers N personnes appelle initialize() N fois avant la fin du premier : 2 x N clients APNs, dont 2 seulement servent ; les autres gardent leurs minuteries (et leur session HTTP/2 s'ils ont servi un envoi) jusqu'au redémarrage suivant. (2) Quand APNs tombe pour les messages, l'écran d'administration et /api/v1/health/circuit-breakers affichent CLOSED dès que le premier SOS ou talkie a construit l'autre exemplaire : l'exploitant cherche la panne ailleurs. (3) `fcmLastDeliveryAt`, qui décide si un refus d'identifiants accuse le jeton (#18910), est lui aussi coupé en deux.

### Correctif

1. src/services/PushNotificationService.ts, à côté de `private initialized = false;` :
```ts
private initializing: Promise<void> | null = null;
```
2. Renommer la méthode actuelle `async initialize()` en `private async initializeOnce()` (corps inchangé) et ajouter :
```ts
initialize(): Promise<void> {
  if (this.initialized) return Promise.resolve();
  this.initializing ??= this.initializeOnce().finally(() => { this.initializing = null; });
  return this.initializing;
}
```
3. src/socketio/MeeshySocketIOManager.ts:1720
```ts
// avant
const pushService = new PushNotificationService(this.prisma);
// après
const pushService = getPushNotificationService(this.prisma);
```
et remplacer l'import de la classe par celui de `getPushNotificationService` (garder `PushNotificationService` en `import type` si le fichier s'en sert comme type).
4. src/socketio/__tests__/MeeshySocketIOManager.test.ts:367 : ajouter `getPushNotificationService: jest.fn(() => mockPushInstance)` au `jest.mock('../../services/PushNotificationService', ...)`.
5. Vérifier par `grep -rn "new PushNotificationService(" src --include=*.ts | grep -v __tests__` : il ne doit rester qu'une ligne, dans getPushNotificationService.

### Pourquoi cette solution

Avant : 2 clients par appel concurrent, 2 disjoncteurs par fournisseur dont un seul visible. Après : 2 clients et 1 disjoncteur par fournisseur, quel que soit le nombre d'appels. Écarté : poser `initialized = true` en tête de méthode, qui laisserait les appels suivants envoyer avec un client encore `null` (push perdus sans erreur). Écarté : nommer les disjoncteurs par exemplaire, qui montre deux états au lieu de supprimer le doublon.

### Témoin à écrire

Nouveau fichier src/__tests__/unit/services/PushNotificationService.singleInitialization.test.ts : doubler `@parse/node-apn` avec un Provider qui compte ses constructions, activer l'APNs par l'environnement avant l'import du module, puis `await Promise.all(Array.from({length: 10}, () => service.initialize()))` et attendre 2 constructions. Rouge aujourd'hui : 20. Second témoin : le disjoncteur 'apns' du registre est celui qui sert les messages après un appel à getPushNotificationService ; rouge aujourd'hui.

### Risque et compatibilité

Faible. Une erreur dans initializeOnce est déjà attrapée fournisseur par fournisseur ; `finally` libère la promesse, donc un nouvel essai reste possible. Aucun effet sur les clients.

---

## architecture-3 · Ajouter un état de téléphone (batterie, sommeil, malaise...) oblige à modifier à la main quatre listes de douze relais ; un oubli compile, et chaque geste sur un lien rejoue 52 requêtes MongoDB même quand personne ne partage rien.

**Gravité** : majeur · **Effort** : L · **État au 2026-12-25** : en partie corrigé (c0dc8c46aea) · **Issue** : #26482

**Où** : `src/services/battery/batteryDeps.ts:214`, `src/services/battery/batteryDeps.ts:244`, `src/services/relations/teamShareGrant.ts:99`, `src/services/relations/teamShareGrant.ts:107`, `src/services/relations/accountExitLive.ts:42`, `src/services/relations/accountExitLive.ts:98`, `src/services/relations/accountExitLive.ts:146`, `src/routes/directory/friend-request-answer.ts:287`, `src/services/phoneReachability/phoneReachabilityRelay.ts:358`, `src/services/inactivityCheck/inactivityRelay.ts:373`, `src/services/localTime/localTimeRelay.ts:182`

**Vérifié dans le code** : Les douze blocs try/catch sont devenus une liste et une seule boucle (src/services/deviceState/deviceStateRelays.ts:66 et 98), et la boucle d'imports de batteryDeps est défaite ; mais les listes écrites à la main restent dans src/services/relations/teamShareGrant.ts:106-119 et accountExitLive.ts:98-117.

**Ce qui reste** : Un état oublié compile toujours (REFRESHES est un simple tableau, les champs restent optionnels), et l'acceptation d'une demande d'ami attend encore les douze relais sans lecture partagée (src/routes/directory/friend-request-answer.ts:287).

### Preuve

Les quatre listes : (a) `deviceStateRelaysOf`, 12 clés ; (b) `refreshBatteryAfter`, 12 blocs `try { await refreshXBetween(...) } catch (error) { params.report(error); }` recopiés (l.253-315) ; (c) `revokeTeamSharesOf`, 12 paramètres optionnels et 12 lignes `params.x ? reconcileX(...) : Promise.resolve()` ; (d) `accountExitLive`, 12 champs de type (7 optionnels) et 12 étapes. Tout y est optionnel : une famille oubliée ne produit aucune erreur de compilation, et les commentaires de (c) et (d) parlent encore de « cinq réconciliations ».

Coût mesuré sur le MongoDB local, base jetable, paire Sang neuve sans AUCUN état rangé (proof/pair.cjs, pair2.cjs, pair3.cjs) :
« refreshBatteryAfter (paire Sang, AUCUN etat range): 52 requetes Mongo » {User 34, RelationFeatureSetting 8, UserRelation 8, BloodLocationPoint 2}, 98 à 376 ms selon la charge de la machine. Par famille : battery 14, phoneReachability 12, inactivity 12, localTime 12, bloodDistance 2, les sept autres 0.

batteryDeps importe ses 11 voisins et chacun importe `batteryRelayDepsOf(...).cache` : c'est le cycle d'exécution de 12 fichiers.

Duplication mesurée par AST après neutralisation des noms (fam.cjs) : 17 familles, 1 105 fonctions, 8 138 lignes ; 293 fonctions identiques à celle d'une autre famille, 686 lignes supprimables (`safely` x15, `isRecord` x12, `contextOf` x11, `withXLock` x9, lecture et écriture scellées x7). sleep 46 % de lignes communes, activity 47 %, motion 42 %, unwell 38 %.

### Effet

La prochaine famille ajoutée dans (a) et (b) mais oubliée dans (c) laisse un ex-collègue voir l'état d'une personne après la perte de son rôle ; oubliée dans (d), l'état d'un compte supprimé reste affiché chez les autres. L'acceptation d'une demande d'ami (friend-request-answer.ts:287) ATTEND ces 52 requêtes avant de répondre : environ 100 ms de plus avec une base locale, davantage avec une base distante.

### Correctif

Lot 1 (S), le registre typé, sans changer les signatures publiques. Créer src/services/device-state/registry.ts :
```ts
export type DeviceStateRelays = ReturnType<typeof deviceStateRelaysOf>;
export type DeviceStateName = keyof DeviceStateRelays;
type Shared = { readonly formerEmitters: FormerEmitters };
type Reconcilers = { readonly [K in DeviceStateName]: (relay: DeviceStateRelays[K], userId: string, shared: Shared) => Promise<void> };
const RECONCILE: Reconcilers = {
  battery: reconcileBatteryOfAccount, phoneReachability: reconcilePhoneReachabilityOfAccount,
  inactivity: reconcileInactivityOfAccount, phoneCall: reconcilePhoneCallOfAccount, fall: reconcileFallOfAccount,
  localTime: reconcileLocalTimeOfAccount, sleep: reconcileSleepOfAccount, motion: reconcileMotionOfAccount,
  bloodDistance: reconcileBloodDistancesOfAccount, unwell: reconcileUnwellOfAccount,
  activity: reconcileActivityOfAccount, callAvailability: reconcileCallAvailabilityOfAccount,
};
export const DEVICE_STATES = Object.keys(RECONCILE) as readonly DeviceStateName[];
export function reconcileDeviceState<K extends DeviceStateName>(name: K, relay: DeviceStateRelays[K] | undefined, userId: string, shared: Shared): Promise<void> {
  return relay ? RECONCILE[name](relay, userId, shared) : Promise.resolve();
}
export const reconcileDeviceStates = (relays: Partial<DeviceStateRelays>, userId: string, shared: Shared) =>
  Promise.allSettled(DEVICE_STATES.map((name) => reconcileDeviceState(name, relays[name], userId, shared)));
```
TeamShareGrant : `const reconciled = await reconcileDeviceStates(params, params.userId, shared);`, et les 12 paramètres deviennent `Partial<DeviceStateRelays> &`. accountExitLive : boucle séquentielle `for (const name of DEVICE_STATES) settled[name] = await attempt(deps, () => reconcileDeviceState(name, deps[name], userId, shared));`, puis `if (settled.phoneReachability) forget...` : l'ordre et l'isolement actuels sont gardés.
Même forme pour `refreshBatteryAfter` : table `REFRESH` typée `{ [K in DeviceStateName]: ... }` et UNE boucle `for ... try/catch`, le préfixe `phone:` restant géré pour battery et phoneReachability.

Lot 2 (S), casser le cycle : déplacer `lazyCache` et les fonctions `trackedBatterySession` / `isTrackedBatteryDeviceConnected` de batteryDeps.ts vers src/services/device-state/cache.ts et trackedDevice.ts ; les 11 voisins importent de là. batteryDeps les ré-exporte le temps que les branches ouvertes se rebasent.

Lot 3 (M), la requête : `pairAccessAmong` relit niveau, blocages et personnes (4 requêtes) à chacun des 8 jugements d'une même paire. Ajouter un paramètre optionnel `facts?: PairFacts` (lu une fois par refreshBatteryAfter, APRÈS l'écriture du lien) transmis par emitterFeatureAllowedAmong ; absent, le comportement actuel.

Lot 4 (M), src/services/device-state/sealedStore.ts et relayKit.ts (`safely`, `nowDate`, lecture et écriture scellées) : migrer sleep, motion, activity, puis unwell ; une famille par PR.

### Pourquoi cette solution

4 listes deviennent 1. L'oubli devient une erreur de compilation, vérifié sous TypeScript 6.0.3 en strict et en non strict : en retirant `sleep` de la table, `error TS2741: Property 'sleep' is missing`. Lot 3 : 8 jugements x 4 lectures communes = 32 requêtes ramenées à 4, soit 52 -> 24 (compte de requêtes à confirmer par le même script après le correctif). Écarté : lancer les 12 en parallèle ; mesuré, 78 à 104 ms contre 98 à 130 ms et toujours 52 requêtes : le gain ne paie pas. Écarté : une classe de base commune aux 17 familles ; sharedLocation, bloodLocation, bloodDistance, sos et battery n'ont que 3 à 7 % de code commun.

### Témoin à écrire

src/services/device-state/__tests__/registry.test.ts : (1) les clés de `deviceStateRelaysOf(...)` sont exactement `DEVICE_STATES` ; (2) une réconciliation qui lève n'empêche pas les onze autres. Rouges avant : le module n'existe pas. Lot 3 : compter les appels Prisma d'un `refreshBatteryAfter` sur une paire sans état et refuser plus de 30 ; rouge avant : 52.

### Risque et compatibilité

28 fichiers de test nomment ces fonctions ; leurs signatures sont gardées au lot 1. Au lot 3, ne jamais partager `facts` entre la capture AVANT et le rafraîchissement APRÈS : la loi doit être relue après l'écriture. Ne pas changer l'ordre des lectures dans `phoneReachabilityStateFor` : il est voulu. Aucun effet sur les clients : mêmes événements.

---

## architecture-4 · La loi d'accès à une conversation vit dans routes/ alors que services/ et socketio/ en dépendent : un seul fichier porte la moitié des imports à l'envers, et cinq cycles s'exécutent réellement.

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : en partie corrigé (c0dc8c46aea) · **Issue** : #26482

**Où** : `src/routes/conversations/utils/access-control.ts:63`, `src/routes/conversations/utils/access-control.ts:177`, `src/routes/conversations/utils/access-control.ts:279`, `src/routes/conversations/utils/access-control.ts:323`, `src/services/battery/batteryDeps.ts:214`

**Vérifié dans le code** : Trois boucles d'imports sur cinq sont défaites et un cliquet refuse les nouvelles (src/__tests__/import-cycles-ratchet.test.ts:16) ; mais src/routes/conversations/utils/access-control.ts (343 lignes) est toujours dans routes/, importé par 18 fichiers de services/ et 18 de socketio/.

**Ce qui reste** : Déplacer la règle d'accès hors de routes/, poser le cliquet de direction des imports, et défaire les deux boucles restantes (ConversationMessageStatsService et profile-bio).

### Preuve

Directions mesurées par AST, imports d'exécution seuls (dirs.cjs) : services -> routes 46, services -> socketio 68, socketio -> routes 27, middleware -> services 17, utils -> services 5, middleware -> routes 1.
`routes/conversations/utils/access-control.ts` (343 lignes) est importé par 19 fichiers de services/ et 18 de socketio/ : 37 des 73 imports vers routes/, soit 51 %. Il ne contient qu'une petite partie HTTP (`refuserCommeIntrouvable`, `refuserAccesConversation`, l.323-343) ; le reste est une règle métier sur Prisma.

Cycles (cyc.cjs) : 51 cycles listés, mais 14 des 19 groupes ne tiennent qu'à des `import type`, effacés à la compilation. À l'exécution il en reste 5, sur 41 fichiers : 13 (engagement, game, meesh, MessageMediaConsumption), 12 (batteryDeps et ses voisins), 7 (quoteCascade, messageReadAccess, ephemeralReaderDeadlines), 5 (profil : profile-fiche-push, public-profile, BioTranslationService), 4 (messageRemovalEffects, ConversationMessageStatsService).

### Effet

Pas de panne visible aujourd'hui. Le coût est double : un service ne peut pas être testé ou réutilisé sans charger des modules de route, et un import ajouté dans l'un des 5 groupes peut rendre une fonction `undefined` au chargement, selon l'ordre d'import (CommonJS). Le chiffre « 51 cycles » pousse à corriger des imports de type qui n'ont aucun effet.

### Correctif

1. `git mv src/routes/conversations/utils/access-control.ts src/services/access/conversationAccess.ts`.
2. Laisser dans src/routes/conversations/utils/access-control.ts les deux fonctions HTTP (`refuserCommeIntrouvable`, `refuserAccesConversation`, `MessagesDeRefusDAcces`) et `export * from '../../../services/access/conversationAccess';` pour que les PR ouvertes compilent.
3. Dans le MÊME commit, réécrire l'import des 37 fichiers de services/ et socketio/ ET les `jest.mock('.../access-control')` des tests qui les visent (80 références). Commande de contrôle : `grep -rn "routes/conversations/utils/access-control" src/services src/socketio` doit être vide.
4. Corriger les cliquets qui nomment l'ancien chemin (`grep -rn "access-control" src/**/__tests__`), dont src/socketio/__tests__/conversation-audience-living-participation.ts.
5. Ajouter le cliquet src/__tests__/layer-direction-ratchet.test.ts : nombre d'imports d'exécution services -> routes, socketio -> routes et utils -> services, qui ne peut que baisser (référence du jour : 46, 27, 5, puis 27, 9, 5 après ce lot), et 5 groupes de cycles d'exécution au plus.
6. Ensuite, un fichier par PR, dans l'ordre du nombre d'importateurs : ephemeralReaderDeadlines (4), posts/types (3), anonymousPostGate (3), postConsumptionGate (3).

### Pourquoi cette solution

Un seul déplacement retire 37 imports à l'envers sur 73. Aucun changement de comportement, aucun fichier au contenu réécrit. Écarté : corriger les 51 cycles ; 14 groupes sur 19 n'existent pas à l'exécution. Écarté : un déménagement général de services/ ; avec des dizaines de PR par jour il met tout le monde en conflit.

### Témoin à écrire

src/__tests__/layer-direction-ratchet.test.ts (point 5) : compte les imports d'exécution par direction et les groupes de cycles, en ignorant `import type`. Rouge avant le déplacement si la référence est posée à 27 et 9 ; il empêche ensuite tout retour.

### Risque et compatibilité

Le piège est dans les tests : un `jest.mock` de l'ancien chemin ne double plus le nouveau module, et le test tape alors la vraie règle. D'où la réécriture des mocks dans le même commit. La PR #26450 touche middleware/auth.ts (type importé) : pas de conflit de contenu attendu, vérifier par `node scripts/ci/lot-libre.mjs`.

---

## architecture-6 · Vingt appels à fastify.log n'écrivent nulle part, et trois journaux aux règles différentes cohabitent.

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26468

**Où** : `src/server.ts:195`, `src/server.ts:219`, `src/routes/push-tokens.ts:201`, `src/routes/push-tokens.ts:284`, `src/routes/push-tokens.ts:359`, `src/routes/push-tokens.ts:377`, `src/routes/push-tokens.ts:525`, `src/routes/admin/posts.ts:834`, `src/routes/admin/user-publications.ts:283`, `src/routes/users/profile-credentials.ts:449`, `src/routes/users/profile-updates.ts:538`, `src/utils/logger.ts:12`, `src/gateway-logger.ts:13`, `src/utils/logger-enhanced.ts:84`

**Vérifié dans le code** : Les 20 appels fastify.log.info sont toujours là (par exemple src/routes/push-tokens.ts:201 et src/routes/users/profile-updates.ts:538) alors que Fastify est créé avec logger: false (src/server.ts:195 et 219) ; utils/logger.ts écrit encore sur la console et winston reste (src/gateway-logger.ts:12).

### Preuve

Fastify est créé avec `logger: false` (« We use Winston instead »). Preuve exécutée (proof/flog.cjs, même version de Fastify) : « ecritures produites par 4 appels app.log.* : 0 | child===log ? true | methode error : function noop () { } ».
`grep -rnE "fastify\.log\.info\(" src | grep -v __tests__` : 20 lignes, dont l'enregistrement et le retrait des jetons push (5), le changement de nom d'utilisateur, l'avatar et la bannière (5), la modération de publications (2).
Les ERREURS, elles, sortent : `logError(fastify.log, ...)` écrit aussi sur la console (utils/logger.ts:95-169). Et la modération reste tracée en base (`adminAuditLog.createMany`, publication-moderation-writer.ts:257) : ce n'est pas une perte d'audit.

Importateurs par journal : gateway-logger (winston) 3, utils/logger (console) 292, utils/logger-enhanced (pino, masquage des données personnelles, LOG_LEVEL) 530. utils/logger ignore LOG_LEVEL.

### Effet

« Pourquoi cet iPhone ne reçoit-il plus de push ? » : les cinq lignes qui diraient quand le jeton a été rangé ou retiré n'existent dans aucun journal. Trois formats et trois réglages de niveau rendent aussi les journaux difficiles à lire ensemble.

### Correctif

Lot 1 (S), les 20 lignes : dans chaque fichier concerné,
```ts
const logger = enhancedLogger.child({ module: 'PushTokens' });
// avant : fastify.log.info(`[PUSH_TOKEN] Deleted device ${deviceId} for user ${userId}`);
logger.info('push token deleted', { deviceId, userId });
```
Ne PAS reprendre tel quel profile-updates.ts:538, qui journalise tout le corps de la requête (`JSON.stringify(request.body)`) : le supprimer. Supprimer aussi les lignes sans valeur (password-reset.ts:920, preferences.ts:177, profile-lookups.ts).
Lot 2 (S), utils/logger.ts devient une façade, sans toucher aux 292 fichiers : dans MeeshyLogger, `info`, `warn`, `error`, `debug` délèguent à `enhancedLogger.child({ module: 'legacy' })` en passant les arguments dans un objet `{ args }` ; garder le traitement des Error (message, code, pile) que `formatMessage` fait déjà.
Lot 3 (S), remplacer winston dans gateway-logger.ts (3 importateurs) par la même façade, puis retirer `winston` de package.json.

### Pourquoi cette solution

Un seul format, un seul niveau réglable, un seul masquage, pour 5 fichiers modifiés aux lots 2 et 3 au lieu de 295. Écarté : donner un vrai journal à Fastify (`loggerInstance`) ; il ajouterait deux lignes par requête (« incoming request », « request completed ») sur le chemin le plus chaud, sauf à couper cette option.

### Témoin à écrire

src/__tests__/no-mute-fastify-log.test.ts : aucun fichier de src hors tests ne contient `fastify.log.info(`, `.warn(`, `.error(` ou `.debug(` en appel direct. Rouge aujourd'hui : 20. Lot 2 : un appel à l'ancien journal sort au format de enhancedLogger ; rouge aujourd'hui.

### Risque et compatibilité

Lot 2 : les tests qui espionnent `console.error` à travers utils/logger devront espionner la sortie de pino ; compter ces tests avant de commencer. En production, vérifier que LOG_LEVEL laisse passer `info` pour les jetons push, sinon passer ces 5 lignes en `warn`.

**À coordonner avec** : Le défaut « redactPII transforme une Error en {} » est déjà corrigé par la session principale (47fcf8c5e) et n'est pas repris ici.

---

## architecture-7 · 88,7 % des fichiers passent déjà les options strictes de TypeScript, mais rien ne les empêche de reculer, et une seule ligne produit 118 des 951 erreurs restantes.

**Gravité** : mineur · **Effort** : M · **État au 2026-12-25** : à faire · **Issue** : #26482

**Où** : `src/routes/index.ts:216`, `tsconfig.json`

**Vérifié dans le code** : src/routes/index.ts:217 garde RoutePlugin = Parameters<FastifyInstance['register']>[0], tsconfig.json laisse strictBindCallApply à false, et aucun cliquet strict n'existe dans scripts/ci.

### Preuve

`tsc --noEmit --strictNullChecks --strictFunctionTypes --strictBindCallApply --noImplicitThis --alwaysStrict` : 951 erreurs dans 248 fichiers sur 2 201 ; 1 953 fichiers n'en ont aucune. `strictBindCallApply` seul : 0 erreur.
Répartition : routes/ (racine) 254, routes/conversations 135, routes/me 78, admin 71, communities 51, posts 35, links 34, relations 33, message-translation 30, kernel 26.
Codes : TS2345 403, TS2322 361, TS18048 76, TS18047 50.

routes/index.ts porte 118 erreurs, toutes dues à `export type RoutePlugin = Parameters<FastifyInstance['register']>[0];`, qui déduit la mauvaise surcharge de `register`. Remplacement essayé EN MÉMOIRE sur le vrai projet (API du compilateur, aucun fichier modifié, overlay.cjs) : 844 erreurs au lieu de 951, routes/index.ts passe de 118 à 1 (import devenu inutile) ; avec la configuration actuelle, une seule erreur, ce même import.

### Effet

Sans strictNullChecks, `user.email.toLowerCase()` compile même quand `email` peut être null. Chaque PR peut ajouter de telles lignes dans un fichier aujourd'hui propre, et le compteur remonte sans que personne ne le voie.

### Correctif

1. src/routes/index.ts:216
```ts
// avant
export type RoutePlugin = Parameters<FastifyInstance['register']>[0];
// après
export type RoutePlugin = FastifyPluginAsync | FastifyPluginCallback;
```
et l'import `FastifyInstance` de ce fichier devient `import type { FastifyPluginAsync, FastifyPluginCallback } from 'fastify';`. Mettre à jour le commentaire au-dessus.
2. tsconfig.json : ajouter `"strictBindCallApply": true` (0 erreur).
3. Cliquet par fichier : `services/gateway/strict-baseline.json` = `{ "chemin": nombreDErreurs }` ; le script scripts/ci/gateway-strict-ratchet.mjs lance tsc avec les options ci-dessus et rend 1 si un fichier dépasse sa référence ou si un fichier absent de la liste a une erreur ; `--update` abaisse la référence. Le brancher dans ci.yml à côté de « any debt ratchet ».
4. Vider la liste par dossier, une PR par dossier, en commençant par routes/ (racine).
5. À zéro, passer les options dans tsconfig.json et supprimer le script.

### Pourquoi cette solution

Le cliquet protège 1 953 fichiers dès le premier jour pour un seul lancement de tsc de plus en CI (environ une minute mesurée ici sur machine chargée). Écarté : activer strict d'un coup (951 erreurs, 248 fichiers, conflit avec toutes les PR ouvertes). Écarté : `// @ts-strict-ignore` en tête de fichier, qui demande un greffon et s'étend sans contrôle.

### Témoin à écrire

Le cliquet lui-même, avec un `--self-test` : un fichier temporaire contenant `const f = (s: string | null) => s.length` doit faire rendre 1. Rouge avant : le script n'existe pas. Pour l'étape 1 : `tsc --noEmit` reste vert et le compte de routes/index.ts passe de 118 à 0.

### Risque et compatibilité

Aucun effet à l'exécution (types seulement). L'étape 3 allonge la CI d'un tsc ; le partager avec le cliquet #6160 si possible. Mémoire : tsc strict demande plus de 4 Go, ne pas le lancer en même temps que jest dans un conteneur de session.

**À coordonner avec** : services/kernel (26 erreurs) appartient à la PR #26450 : prendre la référence après sa fusion.

---

## architecture-8 · Le suivi de présence existe en trois exemplaires : la page de métriques lit toujours zéro, sa remise à zéro ne remet rien à zéro, et Redis reçoit une clé que personne ne lit.

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26468

**Où** : `src/routes/maintenance.ts:35`, `src/routes/maintenance.ts:197`, `src/routes/maintenance.ts:236`, `src/server.ts:251`, `src/server.ts:876`, `src/socketio/MeeshySocketIOManager.ts:349`, `src/services/StatusService.ts:115`, `src/services/StatusService.ts:132`, `src/services/StatusService.ts:206`, `src/services/StatusService.ts:290`, `src/services/StatusService.ts:412`, `src/services/StatusService.ts:521`, `src/services/StatusService.ts:542`

**Vérifié dans le code** : Trois StatusService sont toujours construits (src/server.ts:251, src/socketio/MeeshySocketIOManager.ts:308, src/routes/maintenance.ts:35), la page de métriques lit le sien (maintenance.ts:197 et 236), et les clés presence:* sont encore écrites (src/services/StatusService.ts:132, 181 et 267).

### Preuve

maintenance.ts:35 : `const statusService = new StatusService(prisma);`, un exemplaire neuf que rien d'autre n'utilise. `getMetrics()` (l.197) rend donc ses compteurs, jamais incrémentés ; `resetMetrics()` (l.236) les remet à zéro et répond « réinitialisées avec succès ». Les exemplaires actifs sont server.ts:251 (REST) et MeeshySocketIOManager.ts:349 (socket).

Clés Redis : `presence:user:*` et `presence:anon:*` sont écrites (l.132, 181, 267) et supprimées (l.115) par StatusService. Recherche dans tout le dépôt (ts, js, py, sh, yml) : seuls StatusService.ts et son test les nomment. Aucun lecteur.

server.ts:876 branche `setPresenceCallback` sur l'exemplaire REST, mais ce rappel ne part que de `noteHeartbeat` (l.341), appelé uniquement par AuthHandler sur l'exemplaire du temps réel, qui a déjà le sien.

Cinq méthodes sans aucun appelant en production : updateUserLastActive, updateAnonymousLastActive, updateLastActive, forceUpdateLastActive, forceUpdateBoth.

### Effet

L'administrateur qui cherche pourquoi « vu récemment » ne bouge plus lit 0 requête, 0 échec, et conclut que le suivi est arrêté. Chaque activité non freinée d'un compte coûte une écriture Redis inutile, plus une à la connexion et une suppression à la déconnexion.

### Correctif

1. Dans src/services/StatusService.ts, un exemplaire par client Prisma, sur le modèle déjà en place dans EngagementScaleService.ts :
```ts
const servicesByClient = new WeakMap<object, StatusService>();
export function statusServiceFor(prisma: PrismaClient): StatusService {
  const existing = servicesByClient.get(prisma);
  if (existing) return existing;
  const created = new StatusService(prisma);
  servicesByClient.set(prisma, created);
  return created;
}
```
2. Remplacer `new StatusService(...)` par `statusServiceFor(...)` à server.ts:251, MeeshySocketIOManager.ts:349, maintenance.ts:35.
3. Supprimer server.ts:874-877 : le gestionnaire temps réel pose déjà son rappel (l.394).
4. Supprimer les trois `this.cache.set(presence:...)`, le `del` de la l.115, la constante PRESENCE_TTL_SECONDS, et la dépendance `cache` si elle ne sert plus.
5. Supprimer les cinq méthodes et leurs tests, après `grep -rnw <nom> src` pour chacune.

### Pourquoi cette solution

3 exemplaires deviennent 1 : la page dit vrai, le frein de 5 secondes vaut pour REST et socket ensemble, et une écriture Redis disparaît par activité retenue. Écarté : corriger seulement la page en additionnant deux exemplaires, qui garderait deux freins séparés.

### Témoin à écrire

src/__tests__/unit/routes/maintenance-status-metrics.test.ts : noter une activité par `statusServiceFor(prisma)`, puis GET /maintenance/status-metrics rend totalRequests >= 1. Rouge aujourd'hui : 0. Et StatusService.test.ts : `cache.set` n'est jamais appelé ; rouge aujourd'hui.

### Risque et compatibilité

Le frein commun peut réduire le nombre d'écritures de lastActiveAt, jamais le retarder de plus de 5 secondes. Avant l'étape 4, vérifier qu'aucun tableau de bord extérieur au dépôt ne lit `presence:*` dans Redis (non vérifiable d'ici).

---

## architecture-9 · Chaque module construit son propre moteur d'engagement : le même compte fait relire trois fois ses entrées d'élan là où un cache d'une minute existe déjà.

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26482

**Où** : `src/services/engagement/EngagementService.ts:149`, `src/services/engagement/EngagementService.ts:201`, `src/services/engagement/EngagementScaleService.ts:140`, `src/services/game/EngagementGameHooks.ts:124`, `src/services/game/MessageGameSignals.ts:93`

**Vérifié dans le code** : Il reste 42 « new EngagementService( » hors tests, aucun engagementServiceFor, un cache par exemplaire (src/services/engagement/EngagementService.ts:147) et un second GameAbuseGuard par moteur (src/services/game/MessageGameSignals.ts:93).

### Preuve

`private readonly elanCache = new Map<string, ElanInputs>();` est un champ d'exemplaire. `grep -rn "new EngagementService(" src | grep -v __tests__` : 42 lignes. Un raté du cache coûte 3 lectures (`loadElanInputs` : engagementCounter, engagementMilestone, user). Plusieurs sites construisent un exemplaire par requête (création de conversation, lien de partage, preuve de contact) et ratent donc toujours.

Dans un même moteur, EngagementGameHooks.ts:124 crée `new GameAbuseGuard(prisma)`, et MessageGameSignals, construit juste après sans `guard`, en crée un second (`deps.guard ?? new GameAbuseGuard(prisma)`, l.93) : deux caches de la forme des conversations. Le verdict anti-abus, lui, n'est pas faussé : le nombre de messages du jour lui est passé en paramètre.

Le cache n'est vidé que de ses entrées expirées, au-delà de 10 000 : pas de borne dure.

### Effet

Une personne qui envoie un message, réagit et commente dans la même minute déclenche 9 lectures au lieu de 3. La mémoire du cache est multipliée par le nombre d'exemplaires vivants. Pas d'erreur de points.

### Correctif

1. src/services/engagement/EngagementService.ts, en fin de fichier, copier le modèle de `engagementScaleServiceFor` :
```ts
const servicesByClient = new WeakMap<object, EngagementService>();
export function engagementServiceFor(prisma: PrismaClient): EngagementService {
  const existing = servicesByClient.get(prisma);
  if (existing) return existing;
  const created = new EngagementService(prisma);
  servicesByClient.set(prisma, created);
  return created;
}
```
2. Remplacer `new EngagementService(x)` par `engagementServiceFor(x)` UNIQUEMENT là où le constructeur ne reçoit que prisma ; laisser les sites qui passent `{ scale, emitIO, game }`.
3. src/services/game/EngagementGameHooks.ts, dans `new MessageGameSignals(prisma, { ... })` : ajouter `guard: this.abuse,`.
4. Dans loadElanInputs, si la carte dépasse 10 000 après la purge des expirées, supprimer la plus ancienne : `this.elanCache.delete(this.elanCache.keys().next().value)`.

### Pourquoi cette solution

3 lectures par compte et par minute au lieu de 3 par module sollicité, sans nouveau cache ni Redis. `emitIO` par défaut est déjà lu à l'appel (getEngagementEmitIO), donc l'ordre de démarrage ne compte pas. Écarté : injecter le service dans 42 constructeurs, bien plus de lignes pour le même effet.

### Témoin à écrire

src/__tests__/unit/services/engagement/engagementServiceFor.test.ts : `engagementServiceFor(p) === engagementServiceFor(p)`, et deux crédits du même compte par deux modules différents ne font qu'UN appel à engagementCounter.findMany pour l'élan. Rouge aujourd'hui : la fonction n'existe pas et le compte est de 2.

### Risque et compatibilité

Des tests doublent le module avec `EngagementService: jest.fn()` : leur ajouter `engagementServiceFor`. Le score servant de plafond peut avoir jusqu'à une minute de retard, comme aujourd'hui.

---

## architecture-10 · Du code sans aucun appelant reste compilé et testé : environ 570 lignes que rien n'importe, 4 fabriques de limiteurs, et un protocole de chiffrement maison de 3 230 lignes que seuls ses tests font vivre.

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : en partie corrigé (0f3b286a3d7) · **Issue** : #26462

**Où** : `src/adapters/node-signal-stores.ts:1`, `src/adapters/node-crypto-adapter.ts:1`, `src/dma-interoperability/signal-protocol/SignalProtocolEngine.ts:1`, `src/utils/rate-limiter.ts:514`, `src/utils/rate-limiter.ts:534`, `src/utils/rate-limiter.ts:553`, `src/utils/rate-limiter.ts:573`, `src/services/preferences/index.ts:1`, `src/services/message-translation/index.ts:1`, `src/services/messaging/index.ts:1`, `src/socketio/handlers/index.ts:1`, `src/validation/notification-schemas.ts:1`

**Vérifié dans le code** : socketio/handlers/index.ts (0f3b286a3d7), services/posts/postReplySnapshot.ts (373bc13bc55) et les scripts de la racine (46530f483a0) sont partis ; mais src/adapters/node-signal-stores.ts et les quatre fabriques de src/utils/rate-limiter.ts:514, 534, 553 et 573 sont toujours là, sans appelant en production.

**Ce qui reste** : Supprimer node-signal-stores, node-crypto-adapter, notification-schemas, les barils preferences, message-translation et messaging, les quatre fabriques, et décider du sort de dma-interoperability/signal-protocol avec #17007.

### Preuve

Recherche des importateurs dans src, scripts, tests, Dockerfile, compose, workflows et autres paquets (dead.cjs, dex.cjs).

AUCUN importateur, tests compris : adapters/node-signal-stores.ts (320 lignes, en-tête « TODO: Replace with database persistence for production »), services/preferences/index.ts (41), services/message-translation/index.ts (14), socketio/handlers/index.ts (13), services/messaging/index.ts (9).

Tests seulement : dma-interoperability/signal-protocol (SignalProtocolEngine, SignalKeyManager, X3DHKeyAgreement, DoubleRatchet : 3 230 lignes) alors que @signalapp/libsignal-client est la bibliothèque en service ; adapters/node-crypto-adapter.ts (322) ; validation/notification-schemas.ts (291) ; services/posts/postReplySnapshot.ts (91).

Fabriques sans appelant en production, vérifiées une à une : createNotificationRateLimiter, createGlobalRateLimiter, createStrictRateLimiter, createBatchRateLimiter (0 fichier de production ; 1, 1, 2 et 2 fichiers de test).

À NE PAS supprimer, bien que « inatteignable » depuis server.ts : migrations/named/*, *Backfill, *CatchUp et *Cli (lancés à la main), migrate-from-legacy.ts (infrastructure/scripts), workers/media-worker.ts (compose de staging), route-manifest/*, accountPurgeInventory.ts (PR #26450), socketio/clientReceive.ts et unqueuedFamilyVerdict.ts (gardes de type vérifiées à la compilation).

### Effet

Un développeur qui cherche « comment chiffre-t-on ? » tombe sur un Double Ratchet maison à côté de libsignal et peut l'étendre. Les 4 fabriques sont du code mort qui trompe le prochain lecteur. Aucun effet pour l'utilisateur.

### Correctif

PR 1 (S) : supprimer les 5 fichiers sans aucun importateur, puis les 4 fabriques et leurs tests. Commande de contrôle avant chaque suppression : `git grep -n "node-signal-stores" -- . ':!*.md'`.
PR 2 (S) : supprimer adapters/node-crypto-adapter.ts, validation/notification-schemas.ts, services/posts/postReplySnapshot.ts et leurs tests.
PR 3 (décision) : poser la question dans #17007 (interopérabilité DMA) avant de toucher à signal-protocol/. Si le chantier utilise libsignal, supprimer le dossier et ses 6 suites ; sinon écrire en tête de chaque fichier « non branché, réservé à #17007 ».
PR 4 (S) : à la racine de services/gateway, environ 25 scripts ponctuels (check-*.js, fix-*.js, debug-translations.js, test-fixes.patch, *_REPORT.md) absents de l'image Docker : supprimer ceux qu'aucun document d'exploitation ne cite.

### Pourquoi cette solution

Moins à lire, à compiler et à tester ; les PR 1 et 2 ne changent aucun comportement, par construction. Écarté : supprimer d'un bloc les 73 fichiers « inatteignables » (12 283 lignes) ; la majorité sont des migrations et des outils d'exploitation légitimes. Écarté : retirer un à un les 1 663 exports non importés ; la plupart sont utilisés dans leur propre fichier ou par un test, le gain est nul.

### Témoin à écrire

Pas de nouveau test métier. Preuve : `npx tsc --noEmit` et les suites des dossiers touchés restent vertes, et `git grep` du nom supprimé ne rend rien. Baisser dans le même commit les cliquets de compte de suites (jest-suite-count-ratchet.test.ts) si des fichiers de test partent.

### Risque et compatibilité

Nul pour les PR 1 et 2. La PR 3 touche de la cryptographie : `auditeur-adversarial`, et accord du chantier #17007.

**À coordonner avec** : #17007 (DMA) pour signal-protocol ; PR #26450 pour accountPurgeInventory.ts (à garder).

---

## architecture-11 · Douze dépendances déclarées ne sont importées nulle part, dont grpc-tools qui casse `bun install` derrière un proxy.

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26462

**Où** : `package.json:38`, `package.json:41`, `package.json:42`, `package.json:43`, `package.json:56`, `package.json:68`, `package.json:71`, `package.json:73`, `package.json:104`, `package.json:107`, `package.json:110`, `package.json:111`, `tsconfig.json`

**Vérifié dans le code** : Les douze dépendances sont toujours déclarées (services/gateway/package.json:38, 41, 42, 43, 56, 68, 71, 73, 104, 107, 110 et 111) sans aucun import dans src, et tsconfig.json:42-43 garde les options de décorateurs.

### Preuve

Recherche AST des imports et require dans src, tests et scripts (deps.cjs), confirmée par `git grep -lF <nom> -- . ':!package.json'` dans services/gateway : aucun résultat pour @fastify/static, @fastify/websocket, @grpc/grpc-js, @grpc/proto-loader, nice-grpc, dompurify (le code importe isomorphic-dompurify), pino-pretty, grpc-tools, reflect-metadata, tsc-alias. protobufjs n'apparaît que dans CHANGELOG.md. ts-node n'apparaît que dans les commentaires d'usage de trois scripts (`npx ts-node scripts/...`), alors que tsx est l'outil du paquet. Aucun fichier .proto. Aucun décorateur dans src : `experimentalDecorators` et `emitDecoratorMetadata` ne servent à rien.

Le CLAUDE.md racine documente que le postinstall de grpc-tools échoue derrière un proxy et impose `--ignore-scripts`.

Tailles propres : nice-grpc 532 Ko, @fastify/websocket 180 Ko, pino-pretty 540 Ko, ts-node 1,2 Mo, tsc-alias 672 Ko, reflect-metadata 276 Ko.

### Effet

`bun install` s'arrête à mi-chemin dans un conteneur de session et laisse un arbre incomplet. Chaque faille publiée sur ces paquets ouvre une PR Dependabot à traiter pour du code jamais exécuté. Le gain sur l'image est PETIT : grpc-js, protobufjs, dompurify et @fastify/static restent présents à travers firebase-admin, isomorphic-dompurify et swagger-ui.

### Correctif

1. services/gateway/package.json, retirer de `dependencies` : @fastify/static, @fastify/websocket, @grpc/grpc-js, @grpc/proto-loader, nice-grpc, protobufjs, dompurify, pino-pretty. De `devDependencies` : grpc-tools, reflect-metadata, tsc-alias, ts-node.
2. tsconfig.json : retirer `experimentalDecorators` et `emitDecoratorMetadata`.
3. Dans les trois scripts (check-notification-dates.ts, fix-notification-dates.ts, fix-translated-audio-urls.ts), remplacer `npx ts-node` par `npx tsx` dans le commentaire d'usage.
4. NE PAS toucher aux `overrides` du package.json racine : ils protègent les versions transitives.
5. Régénérer bun.lock avec le bun épinglé seulement :
```bash
npm pack @oven/bun-linux-x64@1.3.14 && mkdir -p /tmp/bunpin && tar xzf oven-bun-linux-x64-1.3.14.tgz -C /tmp/bunpin
/tmp/bunpin/package/bin/bun install --ignore-scripts
node scripts/check-bun-lockfile-parity.mjs
```
6. Vérifier : tsc, une suite de routes, et la construction de l'image Docker.
Plus tard, sans urgence : axios (4 fichiers) vers `fetch`, uuid (5 fichiers) vers `crypto.randomUUID()`.

### Pourquoi cette solution

Une panne d'installation connue disparaît et douze lignes de surveillance avec elle. Écarté : retirer aussi bcryptjs ou undici ; ils sont utilisés (repli de bcrypt, transport à adresse figée).

### Témoin à écrire

src/__tests__/declared-dependencies.test.ts : chaque clé de `dependencies` est importée au moins une fois dans src ou scripts, sauf une courte liste justifiée (@prisma/client). Rouge aujourd'hui sur 8 noms.

### Risque et compatibilité

Un greffon chargé par nom de chaîne échapperait à la recherche : pino-pretty en est un cas classique (`transport: { target: 'pino-pretty' }`) ; le git grep ci-dessus montre qu'il n'est nommé nulle part. Conflit possible sur bun.lock avec les PR Dependabot : fusionner dev juste avant.

---

## architecture-12 · Chaque démarrage du conteneur attend dix secondes pour rien.

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26462

**Où** : `docker-entrypoint.sh:9`, `docker-entrypoint.sh:12`, `Dockerfile:302`

**Vérifié dans le code** : services/gateway/docker-entrypoint.sh:11 fait toujours « sleep 10 » pour MongoDB, et la branche PostgreSQL morte est encore là.

### Preuve

docker-entrypoint.sh, branche MongoDB : le commentaire dit « Pour MongoDB, la santé est gérée par docker-compose healthcheck », puis `sleep 10`. La production et le staging posent DATABASE_TYPE=MONGODB (infrastructure/docker/compose/docker-compose.prod.yml:197 et 273, docker-compose.staging.yml:172 et 364). La branche PostgreSQL qui suit est morte : le dépôt n'a qu'un schéma MongoDB. Le Dockerfile lance ce script par CMD.

### Effet

Une seule passerelle tourne : chaque déploiement et chaque redémarrage après une panne coupe l'API et le temps réel dix secondes de plus que nécessaire.

### Correctif

1. Vérifier que le service gateway a bien `depends_on: { database: { condition: service_healthy } }` dans les deux fichiers compose ; l'ajouter sinon.
2. Remplacer la fonction `wait_for_database` et son appel par rien, et finir le script par :
```bash
exec node dist/src/server.js
```
(garder la commande exacte déjà présente en fin de script, avec `exec` pour que tini transmette SIGTERM).
3. Retirer les branches PostgreSQL.

### Pourquoi cette solution

Dix secondes de moins à chaque redémarrage, sans perte de sûreté : `sleep 10` ne vérifie rien, il attend. Écarté : une boucle qui sonde MongoDB dans le script ; Prisma se connecte déjà au démarrage et le healthcheck de compose couvre le cas.

### Témoin à écrire

infrastructure : un test shell qui refuse `sleep` dans docker-entrypoint.sh, à côté des gardes Docker existantes. Mesure à joindre à la PR : temps entre `docker compose up -d gateway` et le premier /health 200, avant et après.

### Risque et compatibilité

Si un redémarrage du serveur entier relance tout sans `depends_on`, la passerelle peut démarrer avant MongoDB et sortir en erreur ; la politique `restart` la relance. D'où l'étape 1.
