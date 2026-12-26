# Plateforme et exploitation

9 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## plateforme-4 · Aucun délai de sélection MongoDB n'est posé : pendant une coupure, chaque requête occupe la passerelle et le client 30 secondes

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : en partie corrigé (2411b8d4dec) · **Issue** : #26468

**Où** : `../../infrastructure/docker/compose/docker-compose.staging.yml:365`, `../../infrastructure/docker/compose/docker-compose.dev.yml:234`, `../../infrastructure/docker/compose/docker-compose.local.yml:286`, `../../infrastructure/docker/compose/docker-compose.prod.yml:274`, `src/routes/health/index.ts:112`, `src/services/admin/platform-probes.ts:42`

**Vérifié dans le code** : serverSelectionTimeoutMS=3000 dans les composes dev, local et staging, tenu par un témoin.

**Ce qui reste** : L'ajouter à la main à DATABASE_URL dans le .env de production, après une recette en staging, base arrêtée 30 secondes.

### Preuve

MESURE, mongod tué, douze routes sondées : toutes répondent vers 30 000 ms, la valeur par défaut du pilote. Avec `&serverSelectionTimeoutMS=3000` ajouté à DATABASE_URL : 3 009 à 3 031 ms sur les mêmes routes, mêmes codes, et retour à la normale 806 ms après le redémarrage de la base. `grep serverSelectionTimeoutMS infrastructure` ne rend rien ; les composes dev, local et staging finissent par `?replicaSet=rs0&directConnection=true`, la production lit `${DATABASE_URL}` du serveur. /health/ready reste à 200 pendant les 2 s de son mémo, puis attend 30 s : bien au-delà du `timeout: 3s` du contrôle Docker.

### Effet

Pendant une coupure, les requêtes s'empilent 30 s chacune (mémoire, sockets HTTP, limite de connexions), l'utilisateur attend 30 s un message d'erreur, et la reprise se fait sous une rafale. Au-delà d'environ 10 à 16 s, d'après le compose, le conteneur est `unhealthy` et Traefik retire la seule instance.

### Correctif

1) Composes dev, local et staging : à la fin de chaque DATABASE_URL de la passerelle, AVANT `?replicaSet=rs0&directConnection=true` APRÈS `?replicaSet=rs0&directConnection=true&serverSelectionTimeoutMS=3000`. Ne pas mettre de guillemets (règle YAML du dépôt).
2) Production : la valeur vit dans le `.env` du serveur. L'ajouter à la main, après une recette staging où l'on arrête la base 30 s (`docker stop` puis `start` du conteneur de base de staging). Retour arrière : retirer le paramètre et redémarrer la passerelle.
3) Le noter dans infrastructure/envs/.env.example à côté de DATABASE_URL.

### Pourquoi cette solution

Un paramètre d'URL, zéro ligne de code, attente divisée par dix. 3 s laisse passer un accroc réseau sans le transformer en erreur. Écarté : un délai par requête dans le code, qui dupliquerait la règle sur des centaines d'appels.

### Témoin à écrire

Dans un témoin de la passerelle qui lit déjà les composes, exiger `serverSelectionTimeoutMS=` dans toute DATABASE_URL écrite en dur pour la passerelle (dev, local, staging). Rouge avant : absente partout. Recette staging : base arrêtée 30 s, une requête rend 503 en moins de 4 s.

### Risque et compatibilité

Avec un vrai jeu de réplicas de plusieurs nœuds, une élection peut dépasser 3 s : remonter alors à 5 s. Aujourd'hui le jeu n'a qu'un nœud.

---

## plateforme-5 · Trois balayages lancés chaque minute parcourent toute la collection Message ou MessageStatusEntry pour ne rien trouver

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : corrigé (0c9448fc3e6) · **Issue** : #26468

**Où** : `src/services/ExpiredMessagesCleanupService.ts:218-238`, `src/services/messaging/purgeViewOnceContent.ts:200-212`, `src/services/EphemeralRecipientExpiryService.ts:127-139`, `../../packages/shared/prisma/migrations/2026-08-12-message-expires-at-partial-index.mongodb.js`

**Vérifié dans le code** : Les trois balayages ne lisent que ce qui est échu. 300 000 messages et 300 000 reçus, passe à vide : 150 à 488 ms et 300 000 documents lus avant, 1 à 5 ms et 0 document après. Les mêmes lignes échues sont rendues, dans le même ordre.

### Preuve

Profileur MongoDB sur ma base (300 005 messages, 300 000 MessageStatusEntry), requêtes exactes du code, 0 ligne à traiter :
- Message.expiresAt : COLLSCAN, 300 005 documents, 162 à 288 ms. L'index existe mais il est PARTIEL, et Prisma émet `$match: { $expr: ... }`, qui ne peut pas s'en servir.
- Message.viewOnceBurnAt : IXSCAN mais 300 005 clés et 300 005 documents lus, 418 à 669 ms. `$expr $lte` sans borne basse embrasse les valeurs null et absentes.
- MessageStatusEntry.ephemeralExpiresAt : 300 000 clés et documents, 465 à 744 ms, même cause.
APRÈS : ajouter `gt: new Date(0)` ramène viewOnceBurnAt à 4 ms et ephemeralExpiresAt à 3 ms, 0 document lu. Pour expiresAt, `gt` ne suffit pas (toujours COLLSCAN, 184 ms) ; `findRaw` avec `$type: 'date'` prend l'index partiel : 2,2 ms, 0 document.
Équivalence vérifiée sur 6 cas (échu avec deletedAt null, échu avec deletedAt absent, échu supprimé, futur, sans échéance, échéance null) : les deux formes rendent les deux mêmes messages.

### Effet

4 320 lectures complètes par jour, à vide. À 300 000 messages : environ 1,2 s de MongoDB par minute et un cache WiredTiger lavé en permanence ; le coût croît avec l'historique, pas avec l'usage. À quelques millions de messages, chaque passe ralentit l'envoi de tout le monde.

### Correctif

Voir correctifs.patch.
1) purgeViewOnceContent.ts : entre `{ viewOnceBurnAt: { not: null } },` et `{ viewOnceBurnAt: { lte: options.now } },` insérer `{ viewOnceBurnAt: { gt: new Date(0) } },`.
2) EphemeralRecipientExpiryService.ts. AVANT `{ ephemeralExpiresAt: { lte: now } }` APRÈS `{ ephemeralExpiresAt: { gt: new Date(0), lte: now } }`.
3) ExpiredMessagesCleanupService.ts : méthode privée `_dueIds(now)` =
`this.prisma.message.findRaw({ filter: { expiresAt: { $type: 'date', $lt: { $date: now.toISOString() } }, deletedAt: null }, options: { projection: { _id: 1 }, sort: { expiresAt: 1 }, limit: this.batchSize } })` puis `rows.map((r) => r._id.$oid)` ; ensuite `candidates = ids.length === 0 ? [] : await this.prisma.message.findMany({ where: { id: { in: ids }, ...unsetOrNull('deletedAt') }, select: EXPIRED_MESSAGE_SELECT, orderBy: { expiresAt: 'asc' } })`. Garder les deux appels dans le même try et garder le filet `_isLapsed`.
4) Vérifier sur staging que l'index partiel de la migration du 2026-08-12 est bien posé (`db.Message.getIndexes()`).

### Pourquoi cette solution

De 1 045 ms mesurées à environ 10 ms par minute à 300 000 messages, et un coût qui ne dépend plus de l'historique. Aucune migration : les index existent. Écarté : un index plein sur Message.expiresAt, qui coûterait une écriture d'index à chaque message pour une valeur presque toujours nulle, et une migration de production à faire valider.

### Témoin à écrire

Avec le `mongod` réel du dépôt (src/__tests__/helpers/mongod-suite.ts) : créer les index, insérer 2 000 messages sans échéance, activer `profile: 2`, lancer chaque passe, exiger que la somme des `docsExamined` sur Message et MessageStatusEntry reste sous 50. Rouge avant : au moins 2 000 par passe. Ajouter les 6 cas d'équivalence. Témoins à adapter : ExpiredMessagesCleanupService.test.ts et .quoteCascade.test.ts, dont le double Prisma doit gagner `findRaw: jest.fn(async () => rows.map((r) => ({ _id: { $oid: r.id } })))` ; helpers/view-once-purge-memory-prisma.ts ligne 17, dont le faux moteur doit apprendre l'opérateur `gt` (avec cette ligne, 28 témoins verts sur 28).

### Risque et compatibilité

`findRaw` contourne le typage : la relecture par identifiants garde le vrai `select`, et `_isLapsed` refuse toute ligne non échue. Si l'index partiel manquait sur un serveur, la requête resterait juste mais lente, comme aujourd'hui.

---

## plateforme-6 · L'adaptateur Redis de Socket.IO bloque la sonnerie des appels quand Redis ne répond plus, accumule les diffusions sans borne, et coûte quatre fois plus cher pour une seule passerelle

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (2a75b6b4242) · **Issue** : #26468

**Où** : `src/socketio/redis-adapter.ts:87-88`, `src/socketio/MeeshySocketIOManager.ts:473`, `src/services/gatewayInstanceCensus.ts:62`, `src/socketio/CallEventsHandler.ts:663`

**Vérifié dans le code** : Le compte des passerelles a une échéance d'une seconde et les diffusions en attente un plafond de 8 Mo. Redis gelé, diffusions de 2 ko : 627 Mo retenus à 80 000 diffusions avant, 27,5 Mo après ; lecture de salle sans réponse au bout de 10 s avant, réponse ou refus en 1 s après. `GATEWAY_INSTANCES=1` retire l'adaptateur.

**Ce qui reste** : Déclarer GATEWAY_INSTANCES=1 dans les compose, tant qu'une seule passerelle tourne.

### Preuve

redis-adapter.ts:87 : `new Redis(url, { maxRetriesPerRequest: null })`, sans échéance, file hors ligne active.
MESURES. Redis gelé ou tué : `io.in(salle).fetchSockets()` toujours en attente après 5 s. 20 000 diffusions avec Redis tué : 20 001 commandes en file, 66 Mo d'arrayBuffers. Environ 35 appels nus à fetchSockets, dont la sonnerie (call-ring.ts:124).
Avec un client PUB borné (`enableOfflineQueue: false, commandTimeout: 1000`) : rejet à 1 001 ms si gelé, 1 ms si tué, file à 0, reprise correcte au retour.
COÛT à une instance : 33,5 à 38,9 microsecondes CPU par diffusion avec l'adaptateur contre 3,9 à 9,6 en mémoire ; fetchSockets 0,18 à 0,26 ms contre 0,001 ms. Le compose de production fixe `container_name: meeshy-gateway` : une seule instance est possible, et `GATEWAY_INSTANCES` n'est posée dans aucun compose.

### Effet

Redis muet : un appel entrant ne sonne pas, sans erreur ni journal. Redis arrêté longtemps : la mémoire monte à chaque diffusion jusqu'au redémarrage. Hors panne, l'essentiel du CPU de diffusion sert à parler à des passerelles qui n'existent pas.

### Correctif

ÉTAPE 1 (S, dans correctifs.patch), redis-adapter.ts :
AVANT
`const pubClient = new Redis(url, { maxRetriesPerRequest: null });`
`const subClient = pubClient.duplicate();`
APRÈS
`const pubClient = new Redis(url, { maxRetriesPerRequest: null, enableOfflineQueue: false, commandTimeout: 1000 });`
`const subClient = pubClient.duplicate({ enableOfflineQueue: true, commandTimeout: undefined });`
Le client SUB garde sa file, sinon les abonnements du démarrage seraient perdus.
ÉTAPE 2 (S, lot séparé) : ne pas attacher l'adaptateur pour une seule instance déclarée. Dans attachSocketIORedisAdapter, après le test de l'URL : `if (declaredGatewayInstances(process.env) === 1) { logger.info('Une seule passerelle déclarée : adaptateur en mémoire'); return null; }`, puis `GATEWAY_INSTANCES=1` dans le compose de staging d'abord. Variable absente = comportement actuel : retour arrière en retirant la variable.

### Pourquoi cette solution

L'étape 1 rend un échec visible en 1 s à la place d'une attente infinie, sans toucher les 35 sites d'appel. L'étape 2 retire Redis du chemin de diffusion : environ 4 fois moins de CPU, et une panne Redis ne touche plus ni les appels ni les messages. Écarté : rendre en silence les sockets locales sur échec. Un lecteur prendrait une vue partielle pour la vérité.

### Témoin à écrire

src/socketio/__tests__ : avec le `redis-server` réel (helpers/redis-server-suite.ts), attacher l'adaptateur, geler Redis (SIGSTOP), exiger que `fetchSockets()` rejette en moins de 2 s (rouge avant : en attente). Étape 2 : avec GATEWAY_INSTANCES=1 et une REDIS_URL, attachSocketIORedisAdapter rend null (rouge avant) ; variable absente ou égale à 2, il rend une poignée.

### Risque et compatibilité

Étape 1 : une diffusion émise pendant la coupure n'est plus rejouée vers les autres instances ; sans effet à une instance, et rattrapée par la synchronisation à N. Étape 2 : oublier de changer la variable en passant à deux passerelles couperait les diffusions croisées ; le recensement d'instances doit alors journaliser une erreur dès qu'il en compte deux.

---

## plateforme-8 · La sonde du traducteur reste verte environ 83 minutes sans traducteur, et c'est elle qui valide une promotion en production

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (2805b24d394) · **Issue** : #26468

**Où** : `src/services/zmq-translation/ZmqTranslationClient.ts:876-894`, `src/services/zmq-translation/ZmqTranslationClient.ts:599`, `src/services/zmq-translation/ZmqTranslationClient.ts:648-652`, `src/services/zmq-translation/ZmqConnectionManager.ts:186`, `../../.github/workflows/promote-production.yml:289-292`

**Vérifié dans le code** : La sonde rend « down » après 60 s de silence du traducteur, par le même mécanisme que traduction-media-6 (c236aa082ad). Traducteur absent : « up » pour toujours avant, « down » en une minute après. /health garde son code 200 : une panne du traducteur ne retire pas la passerelle du service.

### Preuve

healthCheck() fait `await this.connectionManager.sendPing(); return true;`. Le ping part sur un socket PUSH, dont l'envoi réussit tant que la file locale (1 000 messages) n'est pas pleine : personne ne lit la réponse.
MESURE, aucun traducteur lancé : /health annonce `translation: up` 997 fois de suite, premier `down` à la 998e. À une sonde toutes les 5 s, cela fait environ 83 minutes.
promote-production.yml:290 exige `.services.translation.status == "up"` après la bascule du traducteur : ce contrôle passe donc même si le nouveau traducteur ne démarre pas.

### Effet

Une image de traducteur cassée est promue avec un contrôle vert ; les messages partent sans traduction et rien n'alerte pendant plus d'une heure. Le retour arrière automatique ne se déclenche pas.

### Correctif

Dans ZmqTranslationClient.ts (voir correctifs.patch) :
1) Deux membres : `private static readonly HEALTH_SILENCE_MS = 90_000;` et `private lastReceivedAt = 0;`.
2) Dans _startResultListener, à la réception (ligne 650), sous `lastMessageAt = Date.now();` ajouter `this.lastReceivedAt = Date.now();`. NE PAS réutiliser `lastMessageAt` : le chien de garde le remet à l'heure courante quand il recrée le socket (ligne 625), ce qui recréerait un faux vert.
3) healthCheck. AVANT `return true;` APRÈS `return Date.now() - Math.max(this.lastReceivedAt, this.startTime) < ZmqTranslationClient.HEALTH_SILENCE_MS;`.
4) promote-production.yml : la grâce de démarrage couvre les 90 premières secondes. Après la bascule du traducteur, relire /health une seconde fois 100 s plus tard avant de conclure.

### Pourquoi cette solution

Verdict fondé sur une réponse reçue, faux au pire 90 s au lieu de 83 minutes. Aucun trafic ajouté : les pongs arrivent déjà. Écarté : attendre le pong dans la requête, qui rendrait la sonde lente dès que le traducteur calcule.

### Témoin à écrire

src/__tests__/unit/services/ZmqTranslationClient.healthCheck.test.ts : `sendPing` réussit, aucun message reçu, horloge avancée de 91 s, attendu `false` (rouge avant : `true`). Puis un message reçu, attendu `true`. Puis recréation du socket SUB sans message, attendu `false`.

### Risque et compatibilité

Le traducteur qui transcrit longuement répond en retard (#26342) : 90 s peut afficher `down` pendant un gros vocal. Le statut est informatif (il ne met pas /health en 503) ; seule la promotion le lit.

**À coordonner avec** : Proche de l'issue #26342 (le traducteur répond pendant qu'il transcrit), sans la recouvrir

---

## plateforme-9 · Chaque démarrage attend 10 secondes pour rien, puis relit toute la base : sonde de typage sur toutes les collections et rattrapage des avis de capture

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (d43d6251185) · **Issue** : #26468

**Où** : `docker-entrypoint.sh:7-29`, `docker-entrypoint.sh:36`, `src/server.ts:1207`, `src/services/schema-drift.service.ts:443`, `src/services/schema-drift.service.ts:383-387`, `src/services/ExpiredMessagesCleanupService.ts:187`, `src/services/messaging/captureNoticeRetention.ts:135`

**Vérifié dans le code** : Le conteneur ne dort plus dix secondes (c8a0a380dc1 : 10 016 ms avant, 8 ms après). La sonde de typage passe une fois par 12 h, cinq minutes après le démarrage, et le rattrapage des avis une fois par mois. Dix démarrages : 20 commandes de sonde avant, 2 après.

### Preuve

docker-entrypoint.sh:11 `sleep 10`, inconditionnel pour DATABASE_TYPE=MONGODB, alors que les composes posent `depends_on: condition: service_healthy` sur la base. Branche POSTGRESQL morte : `pg_isready` n'est pas dans l'image, et MongoDB est la seule base.
MESURE, passerelle prête en 5,0 à 6,8 s (jusqu'à 16 s, disque froid et machine chargée), auxquelles s'ajoutent ces 10 s.
Profileur sur un démarrage (300 000 messages, 30 000 comptes) : 803 commandes en 45 s. Sonde de typage : un COLLSCAN par collection (132 relevés), dont Message 1 275 ms, User 529 ms, Notification 336 ms, MessageStatusEntry 302 ms, UserSession 273 ms, Participant 151 ms. Elle tourne à CHAQUE démarrage, puis toutes les 12 h.
backfillCaptureNoticeDeadlines : 299 901 documents lus par l'index _id, 2,4 s de MongoDB, à chaque démarrage. Nuance : mes messages d'essai étaient des messages système, d'où 300 fournées ; en production il y aurait moins de fournées, mais aucun index ne porte messageSource, donc le parcours reste.

### Effet

Un déploiement laisse 10 s de coupure de plus que nécessaire (une seule instance, donc une vraie coupure). La base est relue entièrement au moment précis où tous les clients se reconnectent.

### Correctif

1) docker-entrypoint.sh : supprimer wait_for_database, sa branche PostgreSQL et son appel. Le fichier devient `#!/bin/bash`, `set -e`, `exec node dist/src/server.js`.
2) Sonde de typage : décaler la première passe et ne pas la rejouer à chaque redémarrage. Dans demarrerSondeDeTypage, avant la première passe : `const free = await cacheStore.setnx('schema-drift:last-run', '1', 12 * 3600); if (!free) return;` et lancer cette première passe 5 minutes après le démarrage.
3) backfillCaptureNoticeDeadlines est un rattrapage unique : après une passe complète, poser une marque durable et ne plus le relancer. Le dépôt a déjà un registre de migrations nommées, src/migrations/named : l'y déplacer.

### Pourquoi cette solution

10 s de coupure en moins à chaque déploiement pour des lignes supprimées, et environ 5 s de lecture MongoDB retirées du pic de reconnexion à 300 000 messages. La sonde garde sa cadence de 12 h, donc son utilité. Écarté : supprimer la sonde, elle a trouvé de vraies dérives (#4159, #4243).

### Témoin à écrire

Témoin de texte sur docker-entrypoint.sh : ni `sleep` ni `pg_isready` (rouge avant). Sonde : deux démarrages à une minute d'intervalle sur le même cache donnent une seule passe (rouge avant : deux). Recette staging : temps entre `docker compose up -d gateway` et le premier 200 de /health/ready, avant et après.

### Risque et compatibilité

Si quelqu'un lance l'image sans depends_on, la passerelle démarre avant MongoDB : elle sort en erreur et `restart: unless-stopped` la relance. À vérifier sur le compose réellement déployé, qui diffère de celui du dépôt.

---

## plateforme-10 · À l'arrêt, un seul échec saute toutes les fermetures suivantes, et deux tâches ainsi que Redis ne sont jamais arrêtés

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (a486a5cda3c) · **Issue** : #26468

**Où** : `src/server.ts:1247-1338`, `src/server.ts:934-935`, `src/server.ts:1370-1382`, `src/jobs/index.ts`

**Vérifié dans le code** : Vingt étapes d'arrêt, chacune essayée et bornée à 5 s (8 s pour les requêtes en cours). Redis gelé puis SIGTERM : toujours en vie après 25 s sans rien fermé avant ; sortie en 10 s, 18 étapes sur 20 fermées, base comprise, après.

### Preuve

closeServices() est un unique `try` de près de 90 lignes, douze fermetures à la suite, puis `catch (error) { ...; throw error; }`. Si `await this.socketIOHandler.close()`, la première, rejette, aucune des suivantes ne s'exécute : ni les balayages, ni l'effacement des clés du service de chiffrement, ni `this.server.close()`, ni `this.prisma.$disconnect()`.
server.ts:934 `startTranslatorForget({...})` et :935 `startAtRestFileSweep(this.prisma)` : valeur de retour jetée, aucun arrêt possible. Le client Redis partagé n'est fermé nulle part dans closeServices.
uncaughtException : `process.exit(1)` immédiat. unhandledRejection : journalisé, sans décision (« Ne pas quitter immédiatement pour permettre de voir plus d'erreurs »).

### Effet

Une erreur de fermeture de Socket.IO coupe net les requêtes HTTP en cours au lieu de les terminer, sort en code 1 et laisse les clés en mémoire. Chaque nouveau service périodique demande d'écrire à la main son champ, son démarrage et son arrêt ; deux l'ont déjà oublié.

### Correctif

1) Dans server.ts, remplacer le corps par une liste parcourue :
`const steps: ReadonlyArray<{ name: string; stop: () => unknown }> = [ { name: 'socket.io', stop: () => this.socketIOHandler.close() }, { name: 'background jobs', stop: () => this.backgroundJobs?.stopAll() }, /* ... même ordre qu'aujourd'hui ... */ { name: 'http', stop: () => this.server.close() }, { name: 'prisma', stop: () => this.prisma.$disconnect() } ];`
`const failures: string[] = [];`
`for (const step of steps) { try { await step.stop(); } catch (error) { failures.push(step.name); logger.error('Arrêt en échec : ' + step.name, error); } }`
`if (failures.length > 0) throw new Error('Arrêt incomplet : ' + failures.join(', '));`
2) startTranslatorForget et startAtRestFileSweep rendent leur fonction d'arrêt ; l'ajouter à la liste. Ajouter `getCacheStore().close()` en avant-dernier.
3) Extraire la boucle dans src/utils/run-shutdown-steps.ts pour la tester sans démarrer le serveur.

### Pourquoi cette solution

Même ordre, même code de sortie en cas d'échec, mais chaque fermeture a sa chance. Environ 90 lignes répétitives deviennent une table de 15. Écarté : Promise.all, car l'ordre compte (sockets d'abord, base en dernier).

### Témoin à écrire

src/__tests__/unit/utils/run-shutdown-steps.test.ts : trois étapes dont la première rejette ; les deux autres sont appelées dans l'ordre et l'erreur finale nomme la première. Rouge avant : le module n'existe pas, et l'actuel closeServices s'arrête à la première.

### Risque et compatibilité

Faible. Garder la vidange (runTwoPhaseShutdown, GATEWAY_DRAIN_MS) intacte. Fermer Redis après les jobs, sinon leur dernière écriture échoue.

---

## plateforme-11 · Aucune mesure de latence ni d'erreur HTTP n'existe, et le port de métriques n'est ouvert dans aucun environnement

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : en partie corrigé (b19b921e78a) · **Issue** : #26468

**Où** : `src/services/metrics/metricsServer.ts:24-32`, `src/services/metrics/mediaStageMetrics.ts:61`, `src/plugins/request-timing.plugin.ts`, `src/route-registration.ts:131`, `../../infrastructure/envs/.env.example:368`

**Vérifié dans le code** : http_request_seconds{method,route,status_class}, une série par modèle de route, sur le port interne des mesures.

**Ce qui reste** : Poser METRICS_PORT dans les compose et y brancher un collecteur : sans ce port, rien n'est observé.

### Preuve

`git grep METRICS_PORT infrastructure` ne rend que envs/.env.example:368 : aucun compose ne le transmet à la passerelle, donc metricsServerConfig rend null et rien n'écoute.
Les métriques déclarées sont : media_stage_seconds, meeshy_capture_over_limit_total, media_bucket_*, delivery_queue_unsealed_entries_total, pack_registry_*, call_caption_*. Aucune sur HTTP, aucune sur l'accusé d'envoi d'un message.
Le plugin request-timing mesure déjà chaque requête, mais ne fait que journaliser au-delà de 2 s.

### Effet

On ne peut ni connaître le p95 d'une route, ni le taux d'erreur, ni poser une alerte de budget d'erreur. Les pannes décrites plus haut ne se verraient que par un utilisateur.

### Correctif

1) Nouveau src/services/metrics/httpMetrics.ts sur le modèle de callCaptionMetrics.ts : `new Histogram({ name: 'http_request_seconds', labelNames: ['method', 'route', 'status_class'], buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30], registers: [registry] })` sur `processMediaStageMetrics.registry`.
2) request-timing.plugin.ts, dans onResponse : `deps.observe?.({ method: request.method, route: request.routeOptions.url ?? 'inconnue', status: reply.statusCode, seconds: durationMs / 1000 })`. Toujours le MODÈLE de route, jamais request.url : identifiants dans les étiquettes et cardinalité sans borne.
3) Compose staging, service gateway : `- METRICS_PORT=9464` et `- METRICS_HOST=0.0.0.0`, sans section `ports` ni label Traefik (réseau interne seulement). Vérifier avec `docker exec <conteneur gateway staging> curl -s localhost:9464/metrics`.
4) La collecte (Prometheus) et les alertes sont un lot séparé.

### Pourquoi cette solution

Tout est déjà là (prom-client, serveur interne, minutage) : environ 30 lignes. Écarté : déduire les latences des journaux, qui ne voient que les requêtes de plus de 2 s.

### Témoin à écrire

src/services/metrics/__tests__/httpMetrics.test.ts : après une requête injectée sur `/conversations/:id`, la sortie contient `route="/conversations/:id"` et pas l'identifiant réel. Rouge avant : métrique absente.

### Risque et compatibilité

Écouter sur 0.0.0.0 dans le conteneur n'expose rien tant qu'aucun port n'est publié : le vérifier avec `docker compose config`. Coût d'un observe négligeable.

---

## plateforme-12 · 25 scripts épars à la racine de services/gateway n'ont plus d'appelant, et plusieurs écrivent en base sans sauvegarde

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (46530f483a0) · **Issue** : #26462

**Où** : `CLEANUP_SCRIPT.sh:1`, `check-all-attachments.js:1`, `check-attachments.js:1`, `check-db-segments.js:1`, `check-duplicates.js:1`, `check-listeners.js:1`, `check-orphan-attachments.js:1`, `check-real-duplicates.js:1`, `check-specific.js:1`, `cleanup-duplicates-prisma.js:1`, `debug-translations.js:1`, `fix-duplicates-now.js:1`, `fix-prisma-errors.sh:1`, `fix-segments-db-migration.js:1`, `fix-sharelink-identifiers.js:1`, `fix-sharelink-mongo.js:1`, `fix-sharelink.mongo.js:1`, `migrate-tracking-links.ts:1`, `migrate-zmq-imports.js:1`, `test-fixes.patch:1`, `test-status-system.sh:1`, `test-xss-protection.ts:1`, `validate-all-translations.sh:1`, `validate-refactor.sh:1`, `verify-db-order.js:1`

**Vérifié dans le code** : Les 25 scripts listés ont été supprimés : la racine de services/gateway ne contient plus aucun fichier check-, fix-, debug-, migrate-, verify-, cleanup-, validate- ou test- (liste du répertoire dans l'export et dans d7f27f7df12).

### Preuve

Pour chaque nom, `git grep` sur tout le dépôt (hors CHANGELOG et tasks) ne trouve aucun appelant, sauf entre eux : validate-all-translations.sh cite check-duplicates.js et cleanup-duplicates-prisma.js, validate-refactor.sh cite migrate-zmq-imports.js, XSS_PROTECTION_REPORT.md cite test-xss-protection.ts. Aucun n'est dans package.json, un workflow ou un compose. Le Dockerfile ne copie ni l'un ni l'autre : ils n'existent pas dans l'image.
Total : environ 2 716 lignes. Plusieurs importent `./shared/prisma/client`, chemin inexistant. fix-sharelink-mongo.js vise par défaut la base de production et modifie les données sans simulation ni sauvegarde.

### Effet

Une personne qui cherche un outil de réparation peut lancer l'un d'eux contre la production, contre la règle « toute action sur des données commence par une sauvegarde vérifiée ». Le reste est du bruit à chaque lecture.

### Correctif

1) Ouvrir une issue, puis un seul commit : `git rm` des 25 fichiers listés, depuis services/gateway.
2) Avant, rejouer pour chaque nom : `git grep -n "<nom>" -- . ':!*CHANGELOG*' ':!tasks'` et s'arrêter si un appelant nouveau apparaît.
3) NE PAS supprimer dans ce lot : jest.config.temp.json (utilisé par package.json:20-24), jest.config.status-tests.json, jest.multipart.config.json, env.example, .env.example, gateway.sh, build.sh, docker-entrypoint.sh.
4) Les réparations de données futures vont dans src/migrations/named, qui a déjà une simulation et des témoins.

### Pourquoi cette solution

Retire environ 2 700 lignes et un risque réel, sans toucher une ligne exécutée. L'historique git les garde. Écarté : les déplacer dans un dossier archive, où ils resteraient lançables.

### Témoin à écrire

Témoin d'inventaire : la racine de services/gateway ne contient aucun fichier suivi par git commençant par `check-`, `fix-`, `debug-`, `migrate-`, `verify-` ou `cleanup-`. Rouge avant. Puis `node scripts/ci/gates-transverses.mjs gateway` et le build de l'image Docker, verts.

### Risque et compatibilité

Un opérateur garde peut-être une habitude manuelle hors dépôt : le dire dans la PR.

---

## plateforme-13 · Le gestionnaire de tâches et les disjoncteurs portent des fonctions publiques que seuls les tests appellent, et elles mentent sur ce qu'elles couvrent

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : corrigé (3fd5f99fb6b) · **Issue** : #26468

**Où** : `src/jobs/index.ts:387-422`, `src/jobs/ban-expiry-sweep.ts:107`, `src/jobs/cleanup-expired-tokens.ts:157`, `src/jobs/unlock-accounts.ts:165`, `src/utils/circuitBreaker.ts:318`, `src/utils/circuitBreaker.ts:331`, `src/utils/circuitBreaker.ts:367`, `src/utils/circuitBreaker.ts:384`, `src/utils/circuitBreaker.ts:449`

**Vérifié dans le code** : Les fonctions sans appelant sont retirées avec leurs tests ; une table porte chaque tâche et son arrêt. `jobs/index.ts` 440 -> 313 lignes, mêmes 26 tâches aux mêmes intervalles. Un balayage bloqué 15 minutes lançait quatre passes, il en lance une.

### Preuve

`git grep -nE "\b(getJobs|isJobsRunning|runAll|createSocketIOBreaker|createDatabaseBreaker|createExternalAPIBreaker|forceOpen|resetAll)\b" -- src | grep -v __tests__` ne rend que les huit DÉFINITIONS, aucun appel.
runAll() (« Run all jobs manually ») n'en lance que 6 sur 16, et getJobs() n'en rend que 9 : elles n'ont pas suivi l'ajout des tâches.
jobs/index.ts fait 423 lignes, dont environ 25 paires démarrage/arrêt recopiées à la main.

### Effet

Un disjoncteur « base de données » qui existe dans le code mais ne protège rien prête à confusion. Qui appellerait runAll() pour une reprise après incident croirait tout avoir relancé.

### Correctif

1) Supprimer runAll, getJobs, isJobsRunning de jobs/index.ts. Dans background-jobs-manager.test.ts, retirer les blocs qui ne testent que ces trois fonctions, et remplacer les observations par l'effet réel (minuteries armées puis désarmées avec les faux minuteurs de jest).
2) Supprimer les trois fabriques createSocketIOBreaker, createDatabaseBreaker, createExternalAPIBreaker, ainsi que forceOpen et resetAll, avec leurs témoins de circuitBreaker.test.ts. Garder createRedisBreaker (utilisé par CacheStore) et les autres fabriques appelées.
3) Les méthodes `setInterval(minutes)` des trois tâches : aucun appelant relevé en production ; relancer `git grep "\.setInterval(" -- src` avant de les retirer.
4) Étape suivante, lot séparé (M) : table `[{ name, everyMs, runAtStart, run }]` et une boucle unique sur guardedInterval, qui rend un seul `stopAll`.

### Pourquoi cette solution

Environ 100 lignes de source et leurs témoins en moins, et plus de promesse fausse. La table rend impossible l'oubli d'un arrêt, qui s'est déjà produit deux fois dans server.ts. Écarté : compléter runAll avec les 10 tâches manquantes, personne ne l'appelle.

### Témoin à écrire

Suppression : `npx tsc --noEmit -p tsconfig.json` vert et suites jobs et circuitBreaker vertes. Pour la table : pour chaque entrée, une minuterie est armée par startAll et désarmée par stopAll ; rouge si une entrée est ajoutée sans arrêt.

### Risque et compatibilité

Très faible : aucun code de production n'appelle ces fonctions.

**À coordonner avec** : La PR #26450 ajoute des jobs/kernel-*.ts : faire la table (étape 4) après sa fusion
