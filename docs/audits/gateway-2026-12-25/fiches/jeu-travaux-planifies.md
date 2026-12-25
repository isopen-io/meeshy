# Jeu et travaux planifiés

9 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## jeu-travaux-planifies-1 · Un placement de ligue interrompu (déploiement, erreur Mongo d'une seconde) n'est jamais repris : la semaine reste à moitié vide et presque tous les joueurs retombent en ligue Quartz la semaine suivante

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : à faire · **Issue** : #26477

**Où** : `src/services/game/LeagueSettlement.ts:288`, `src/services/game/LeagueSettlement.ts:310`, `src/services/game/LeagueSettlement.ts:354`, `src/services/game/LeagueSettlement.ts:385`, `src/services/game/LeagueSettlement.ts:405`, `src/jobs/game-league.ts:73`

**Vérifié dans le code** : src/services/game/LeagueSettlement.ts:288 rend toujours 0 dès qu'un groupe existe, chaque groupe est encore écrit avant ses membres sans reprise (createGroup, ligne 405), et un joueur sans ligne retombe en quartz (ligne 310).

### Preuve

Code. Ligne 288 : `if ((await this.prisma.leagueGroupWeek.count({ where: { weekKey } })) > 0) return 0;` : dès qu'UN groupe existe, la semaine est déclarée placée. Chaque groupe est écrit AVANT ses membres, un par un, sans transaction ; si le groupe existe déjà, ligne 405 `if (isP2002(err)) return 0;` saute aussi ses membres. `previousLeagues` ne lit que la semaine précédente, puis ligne 310 `leagueOf.get(entrant.userId) ?? 'quartz'`. L'en-tête du fichier annonce pourtant un cycle « idempotent et rejouable ».

Preuve rejouée sur une vraie base (script <banc>/zones/jobs-jeu/ligue.ts, 90 comptes, 3 ligues de 30, arrêt au 11e membre) : après l'arrêt, 1 groupe ambre annonce memberCount 30 et n'a que 10 membres ; passages du lundi 09:15, du mardi et du samedi : « placés 0 » à chaque fois ; lundi suivant : 90 placés, dont 85 en quartz et 5 en ambre. Les 60 joueurs jade et saphir ont perdu leur ligue.

Correctif essayé avec le même scénario (copie corrigée LeagueSettlement.ts et ligue-corrige.ts, même dossier) : le passage de 09:15 place les 80 manquants, les 3 groupes ont 30 membres sur 30, et la semaine suivante répartit 30 ambre, 30 jade, 25 saphir, 5 quartz (relégations normales).

### Effet

Le lundi matin, la passerelle redémarre (déploiement) ou Mongo renvoie une erreur passagère pendant la boucle de placement. Les joueurs non encore placés n'ont pas de ligue de toute la semaine : pas de classement, pas de Gloire, pas de coupe. Le lundi suivant, ils repartent de Quartz, la ligue la plus basse, quel que soit leur niveau. Rien ne le signale et rien ne le répare. Plus il y a d'inscrits, plus la boucle est longue, donc plus la fenêtre est large.

### Correctif

Dans src/services/game/LeagueSettlement.ts.

1) Ligne 288, reprendre au lieu d'abandonner :
  avant : `if ((await this.prisma.leagueGroupWeek.count({ where: { weekKey } })) > 0) return 0;`
  après : `if ((await this.prisma.leagueGroupWeek.count({ where: { weekKey } })) > 0) return this.completeMemberships(weekKey);`

2) Écrire TOUS les groupes d'un coup, dans une transaction, à la place de la boucle qui appelle `createGroup`. Ainsi « un groupe existe » veut dire « le plan entier est écrit » :
  `const rows = [...byLeague.entries()].flatMap(([league, members]) => separateBlockedMembers(partitionLeagueGroups({ ... }), blocked).map((group) => this.groupRow(group, byId, now)));`
  `try { await this.prisma.$transaction([this.prisma.leagueGroupWeek.createMany({ data: rows })]); } catch (err) { if (!isP2002(err)) throw err; }`
  `return this.completeMemberships(weekKey);`
  `groupRow` reprend exactement l'objet `data` de `createGroup`, dont `snapshot: Object.fromEntries(memberIds.map((id) => [id, 0]))` : cet instantané EST la liste prévue des membres.

3) Nouvelle méthode `completeMemberships(weekKey)` : lire les groupes non réglés (`{ weekKey, settledAt: null }`, select groupId, league, snapshot) et `leagueMembership.groupBy({ by: ['groupId'], where: { weekKey }, _count })`. Pour chaque groupe où il manque des membres : prendre `Object.keys(snapshot)`, retirer les membres déjà présents, garder ceux dont `publicLeagueConsentAt` n'est pas null, et créer la ligne manquante en ignorant P2002. L'unicité `[userId, weekKey]` empêche tout doublon.

4) Supprimer `createGroup`.

5) Filet pour les semaines déjà abîmées : dans `previousLeagues`, si un joueur n'a pas de ligne la semaine précédente, prendre sa DERNIÈRE ligne `LeagueMembership` (index `[userId, weekKey]`) au lieu de `'quartz'`. Ce point est une règle de jeu : le faire valider.

Le code complet des points 1 à 4 est dans la copie corrigée citée en preuve.

### Pourquoi cette solution

La liste prévue est déjà stockée dans l'instantané : aucun champ, aucune migration, aucun drapeau « terminé » à maintenir. Sur une semaine saine, la reprise coûte 2 lectures par passage au lieu d'une. Écarté : tout mettre dans une seule transaction (des milliers de créations dépasseraient le délai). Écarté : recalculer les groupes au rejeu (si les inscrits ont changé entre-temps, les groupes ne seraient plus les mêmes).

### Témoin à écrire

src/services/game/__tests__/LeagueSettlement.test.ts. Témoin : 4 joueurs, `leagueMembership.create` lève une fois au 3e appel ; `placeWeek(WEEK, MONDAY)` rejette ; second appel `placeWeek(WEEK, MONDAY + 15 min)` ; attendre 4 lignes `leagueMembership` et 1 seul groupe. Rouge aujourd'hui : le second appel rend 0 et il reste 2 lignes. Second témoin : un inscrit qui a retiré son consentement entre les deux passages n'est pas ajouté. Garder vert le test existant ligne 72 (second appel sans panne = 0). Le faux `fakeGameDb.ts` n'a ni `createMany` ni la forme tableau de `$transaction` : les ajouter, ou écrire la transaction en forme fonction.

### Risque et compatibilité

Un joueur qui quitte la ligue en cours de semaine ne doit pas être remis dans son groupe : le filtre sur le consentement et le retrait de sa clé dans l'instantané (LeagueService.leave) y veillent, à garder par un témoin. Aucun changement de contrat pour les clients. La suite du dépôt n'a PAS été jouée sur la copie corrigée, seulement le scénario réel.

---

## jeu-travaux-planifies-2 · Une diffusion e-mail ciblée sur les inactifs saute des destinataires : la page suivante est comptée sur une liste qui rétrécit pendant l'envoi

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26478

**Où** : `src/jobs/broadcast-sender.ts:57`, `src/jobs/broadcast-sender.ts:69`, `src/jobs/broadcast-sender.ts:77`, `src/jobs/broadcast-sender.ts:132`, `src/jobs/broadcast-inapp-sender.ts:78`, `src/jobs/broadcast-inapp-sender.ts:84`, `src/jobs/broadcast-recipients.ts`

**Vérifié dans le code** : Les deux jobs avancent toujours par rang avec skip et un tri par createdAt (src/jobs/broadcast-sender.ts:57-69 et 132, src/jobs/broadcast-inapp-sender.ts:78-84), et l'e-mail lit encore les préférences une personne à la fois.

### Preuve

Code : `while (skip < totalRecipients) { findMany({ where: filter, skip, take: BATCH_SIZE, orderBy: { createdAt: 'asc' } }) ... skip += this.BATCH_SIZE }`. Le filtre dépend de `lastActiveAt` (fenêtre d'activité de broadcast-recipients.ts), une valeur qui change pendant l'envoi. Quand un destinataire déjà servi redevient actif, il sort de la liste ; tous les suivants avancent d'un rang et `skip` en saute autant. `createdAt` n'est pas non plus un ordre unique.

Preuve (<banc>/zones/jobs-jeu/diffusion.ts, vraie base, job réel) : cible 200 comptes inactifs, 20 personnes reviennent à chaque page de 50. Résultat : 150 destinataires distincts atteints, 50 jamais écrits, statut SENT, 0 échec. De plus, une lecture `userPreferences.findUnique` par destinataire (ligne 77).

### Effet

Un administrateur relance les inactifs. L'e-mail fonctionne, des gens reviennent, et c'est justement ce qui fait oublier les suivants. L'écran d'administration affiche « envoyé, 0 échec ». Même défaut pour le canal dans l'application, dont la notification poussée fait revenir les gens encore plus vite.

### Correctif

Dans les deux jobs, avancer par identifiant au lieu d'avancer par rang.

  avant :
  `let skip = 0; while (skip < totalRecipients) { const users = await findMany({ where: filter, ..., skip, take: this.BATCH_SIZE, orderBy: { createdAt: 'asc' } }); ... skip += this.BATCH_SIZE; }`

  après :
  `let lastId: string | null = null;`
  `for (;;) {`
  `  const users = await this.prisma.user.findMany({ where: lastId === null ? filter : { AND: [filter, { id: { gt: lastId } }] }, select: { ... }, take: this.BATCH_SIZE, orderBy: { id: 'asc' } });`
  `  if (users.length === 0) break;`
  `  ... envoi ...`
  `  lastId = users[users.length - 1].id;`
  `  if (users.length < this.BATCH_SIZE) break;`
  `  await sleep(this.BATCH_DELAY_MS);`
  `}`

Dans la même page, remplacer la lecture par destinataire par une seule : `const prefs = await this.prisma.userPreferences.findMany({ where: { userId: { in: users.map((u) => u.id) } }, select: { userId: true, notification: true } });` puis une `Map`. Attention : si cette lecture groupée échoue, garder le comportement actuel (on envoie), ou mieux, arrêter la page et réessayer.

### Pourquoi cette solution

L'identifiant d'un compte ne change jamais : revenir actif retire le compte de la liste sans décaler les autres. Coût : 1 lecture de préférences par page au lieu de 50, et plus de `skip` que Mongo doit parcourir. Écarté : geler la liste complète des identifiants au départ (mémoire proportionnelle à la base).

### Témoin à écrire

src/__tests__/unit/jobs/broadcast-sender.test.ts et broadcast-inapp-sender.test.ts. Témoin : un faux `user.findMany` qui applique vraiment `where`, `skip`, `take`, `orderBy` sur un tableau ; pendant l'envoi de la première page, faire sortir 20 comptes du filtre ; attendre que chaque compte encore inactif ait reçu exactement un e-mail. Rouge aujourd'hui : 20 comptes manquent.

### Risque et compatibilité

L'ordre d'envoi passe de la date de création à l'identifiant (presque identique avec les ObjectId). Les témoins existants qui vérifient `skip` sont à adapter.

---

## jeu-travaux-planifies-3 · Une diffusion interrompue par un redémarrage reste « en cours d'envoi » pour toujours, et deux clics rapprochés envoient l'e-mail deux fois à tout le monde

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : à faire · **Issue** : #26478

**Où** : `src/routes/admin/broadcasts.ts:511`, `src/routes/admin/broadcasts.ts:516`, `src/routes/admin/broadcasts.ts:542`, `src/routes/admin/broadcasts.ts:572`, `src/routes/admin/broadcasts.ts:576`, `src/routes/admin/broadcasts.ts:595`, `src/jobs/broadcast-sender.ts:57`, `src/jobs/broadcast-inapp-sender.ts:88`, `src/jobs/broadcast-inapp-sender.ts:120`

**Vérifié dans le code** : La route d'envoi lit le statut puis écrit SENDING sans condition (src/routes/admin/broadcasts.ts:511-522), aucune reprise ni curseur n'existe au démarrage, et le canal dans l'application lance toujours toute la page d'un coup (src/jobs/broadcast-inapp-sender.ts:88).

### Preuve

1) Double envoi. La route lit la ligne, teste `if (broadcast.status !== 'READY')`, puis fait `update({ where: { id }, data: { status: 'SENDING', ... } })` sans condition. Séquence exacte rejouée deux fois en parallèle sur une vraie base (diffusion.ts) : réponses [200, 200], 400 e-mails pour 200 comptes. Avec `updateMany({ where: { id, status: 'READY' } })` : gagnants [0, 1].

2) Blocage. Le job est lancé sans attente dans le processus (`job.execute(id).catch(...)`, lignes 542 et 595). Recherche de SENDING dans src : seuls la route et le job l'écrivent, personne ne le relit au démarrage. `/send` exige READY, la suppression exige DRAFT ou READY. Preuve : arrêt au 60e e-mail, statut resté SENDING, `sentCount` 50 en base, aucune route pour en sortir.

3) Canal dans l'application : la ligne 572 accepte READY et SENT et remet les compteurs à zéro sans regarder si une diffusion est déjà en cours (`inAppSentAt` posé, `inAppCompletedAt` null). La ligne 88 lance `Promise.all(users.map(deliverTo))` sur toute la page, alors que le reste du code borne ces envois à 16 (NOTIFICATION_FANOUT_CONCURRENCY). La ligne 120 écrit `status: 'FAILED'` même quand l'e-mail, lui, est bien parti.

### Effet

Un déploiement pendant un envoi : une partie des gens reçoit le message, l'autre jamais, et l'administrateur ne peut ni reprendre, ni savoir qui manque, ni supprimer la ligne. Un double clic ou un réessai du navigateur : chaque utilisateur reçoit deux e-mails, ce qui abîme aussi la réputation d'expéditeur du domaine.

### Correctif

Étape 1 (S, à faire tout de suite), route `/send` :
  avant : `await fastify.prisma.adminBroadcast.update({ where: { id }, data: { status: 'SENDING', sentById: adminId, sentAt: new Date() } });`
  après : `const claimed = await fastify.prisma.adminBroadcast.updateMany({ where: { id, status: 'READY' }, data: { status: 'SENDING', sentById: adminId, sentAt: new Date() } }); if (claimed.count === 0) return sendBadRequest(reply, 'Le broadcast est deja en cours d\'envoi.');`
Route `/send-inapp` : même forme avec `where: { id, status: { in: ['READY', 'SENT'] }, OR: [ jamais lancé, déjà terminé ] }`. Pour « jamais lancé », utiliser `unsetOrNull('inAppSentAt')` : sur Mongo, `null` seul ne trouve pas un champ absent.

Étape 2 (M), reprise : ajouter à `AdminBroadcast` deux champs facultatifs, `emailCursorId String?` et `inAppCursorId String?`. À chaque fin de page, le job écrit le dernier identifiant servi avec `sentCount`/`failedCount`. Au démarrage (src/jobs/index.ts, startAll), relancer `execute(id)` pour chaque ligne SENDING ; le job repart de son curseur. Les e-mails d'une page interrompue peuvent partir deux fois : écrire le curseur AVANT l'envoi de chaque destinataire si l'on préfère en perdre un plutôt qu'en doubler un.

Étape 3 (S) : ligne 88, remplacer `Promise.all` par `settleWithConcurrency(..., NOTIFICATION_FANOUT_CONCURRENCY, ...)` comme dans NotificationService.ts:1847 ; ligne 120, ne plus écrire `status: 'FAILED'` si le statut vaut SENT, garder `errorMessage`.

### Pourquoi cette solution

La réclamation conditionnelle coûte une écriture, comme aujourd'hui, et ferme la course même avec deux passerelles. Le curseur s'ajoute au correctif précédent (avance par identifiant) sans autre mécanisme. Écarté : un verrou Redis (il disparaît avec Redis et ne dit pas où reprendre). Écarté : une file de tâches complète, trop lourde pour quelques diffusions par mois.

### Témoin à écrire

src/__tests__/unit/routes/admin/admin-broadcasts-lifecycle.test.ts : deux `app.inject` POST /:id/send en parallèle sur un faux qui applique le `where` ; attendre un 200, un 400, et un seul `execute`. Rouge aujourd'hui : deux 200. src/__tests__/unit/jobs/broadcast-sender.test.ts : arrêter après 60 envois, relancer `execute(id)` ; attendre que les 200 comptes soient couverts sans repartir du premier. Rouge aujourd'hui : le curseur n'existe pas.

### Risque et compatibilité

schema.prisma est touché par la PR #26450 : faire l'étape 2 après sa fusion. Les lignes SENDING déjà bloquées en base n'ont pas de curseur : au premier démarrage, elles repartiraient du début. Il faut les passer à FAILED à la main ou n'automatiser que les lignes qui ont un curseur.

### Correction apportée par la contre-vérification

Étape 1, /send : inchangée. /send-inapp : ajouter une troisième branche au OR, « en cours mais sans battement », updatedAt antérieur à 10 min (le job écrit ses compteurs à chaque page, donc updatedAt bat), et poser ces branches dans un AND puisque unsetOrNull porte déjà une clé OR. Étape 2 : reprendre au démarrage les lignes SENDING ET les lignes in-app non terminées, seulement si elles portent un curseur et n'ont plus de battement, réclamées par updateMany conditionnel : pendant un déploiement, l'ancien processus peut encore envoyer. Étape 3 : inchangée, settleWithConcurrency existe.

**À coordonner avec** : PR #26450 modifie schema.prisma (étape 2 seulement)

---

## jeu-travaux-planifies-5 · Chaque gain de points recalcule le bloc de jeu en 40 requêtes, dont 9 sur la collection des comptes, même quand aucun appareil n'est connecté

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : en partie corrigé (ad390703fd9) · **Issue** : #26477

**Où** : `src/services/game/GameBlockExtrasService.ts:116`, `src/services/game/GameBlockService.ts:77`, `src/services/game/LeagueService.ts:172`, `src/services/game/LeagueService.ts:190`, `src/services/game/LeagueService.ts:252`, `src/services/game/LeagueService.ts:256`, `src/services/game/LeagueService.ts:260`, `src/services/game/GameStateBroadcast.ts:149`, `src/services/engagement/EngagementService.ts:880`

**Vérifié dans le code** : La lecture « qui m'a bloqué » passe maintenant par son index au lieu de parcourir tous les comptes (src/utils/blocking.ts:153, index schema.prisma:685) ; mais publish calcule toujours le bloc sans regarder si un appareil écoute (src/services/game/GameStateBroadcast.ts:144-149).

**Ce qui reste** : Ne plus calculer le bloc quand aucun appareil n'écoute, et lire une seule fois les faits de ligue, les réglages et les blocages partagés par placement et friendsFacts (GameBlockExtrasService.ts:117-118, LeagueService.ts:172 et 252).

### Preuve

Mesure par le profileur Mongo (<banc>/zones/jobs-jeu/bloc.ts, un joueur, 20 amis, un groupe de ligue de 30) : premier bloc 89 requêtes, deuxième et troisième 40 chacun. Dans ces 40 : User 9 (7 fois la ligne du joueur, 2 fois « qui m'a bloqué »), GameProfile 6, DailyMission 3, GameDay 3, puis MeeshLedger, GameSeason, LeaguePseudonym, LeagueMembership et GameWeekPoints 2 chacune. La réponse pèse 4 408 octets.

Cause : `placement` et `friendsFacts` partent en parallèle (GameBlockExtrasService.ts:116-118) et chacun refait `loadLeagueFacts` (LeagueService.ts:172 et 252) et `getBlockRelatedUserIds` (190 et 260). Ce dernier parcourt TOUTE la collection User, ce que la première passe a déjà établi (blocking.ts:153) : ici le parcours est fait deux fois par bloc.

Déclencheur : chaque crédit appelle `announceGameState(userId, 'credit')` (EngagementService.ts:880), regroupé par fenêtre de 2 s, puis `publish` appelle `this.deps.build(userId)` (GameStateBroadcast.ts:149) sans regarder si une socket écoute dans la room du compte.

### Effet

Une personne qui écrit dans une conversation active gagne des points à chaque message : jusqu'à un bloc de 40 requêtes toutes les 2 secondes, par compte. Avec 100 personnes actives en même temps, cela peut faire environ 2 000 requêtes par seconde pour des compteurs de jeu, dont 100 parcours complets de la collection User par seconde. C'est du travail fait même pour quelqu'un qui n'a aucun appareil connecté (crédit reçu parce qu'un autre a réagi).

### Correctif

Étape 1 (S), ne plus calculer pour personne. Dans GameStateBroadcast.ts, au début de `publish` :
  `const io = this.deps.io();`
  `if (io === undefined) return;`
  `if ((this.deps.listeners?.(userId) ?? 1) === 0) return;`
Ajouter à `GameStateBroadcastDeps` : `readonly listeners?: (userId: string) => number;` et, dans MeeshySocketIOHandler.ts:105 : `listeners: (userId) => this.socketIOManager?.getIO()?.sockets.adapter.rooms.get(ROOMS.user(userId))?.size ?? 0`. Avec une seule passerelle, la room locale dit tout. Le jour où il y en aura deux, la passerelle qui crédite doit envoyer l'événement avec `game: null` (invalidation, déjà prévue par le contrat) au lieu de se taire.

Étape 2 (M), une seule lecture par question. Créer `GameReadContext { user, settings, schedule, relatedUserIds, leagueFacts }`, chargé une fois en tête de `GameBlockExtrasService` :
  avant : `this.league.placement(base.userId, now), this.league.friendsFacts(base.userId, now)`
  après : `const ctx = await loadGameReadContext(this.prisma, base.userId, now); ... this.league.placement(base.userId, now, ctx), this.league.friendsFacts(base.userId, now, ctx)`
Dans LeagueService, le paramètre est facultatif : `const facts = ctx?.leagueFacts ?? await loadLeagueFacts(this.prisma, userId, now);` et de même pour les blocages et les réglages. Les routes qui appellent ces méthodes seules ne changent pas.

### Pourquoi cette solution

Étape 1 : 40 requêtes économisées pour chaque crédit sans appareil à l'écoute. Étape 2 : un seul parcours User au lieu de deux et 1 lecture de la ligne du joueur au lieu de 7 ; l'objectif raisonnable est 40 vers environ 25 requêtes, à remesurer avec bloc.ts. Écarté : mettre le bloc en cache (il faudrait l'invalider à chaque écriture de jeu, c'est-à-dire au moment même où on le lit).

### Témoin à écrire

src/services/game/__tests__/GameStateBroadcast.test.ts : `listeners: () => 0`, `announce(USER, 'credit')` ; attendre que `build` ne soit pas appelé. Rouge aujourd'hui : il l'est. src/services/game/__tests__/GameBlockService.test.ts : compter les appels `user.findMany` portant `blockedUserIds` pendant un `build` ; attendre 1. Rouge aujourd'hui : 2.

### Risque et compatibilité

Étape 1 : un appareil qui se connecte juste après le crédit ne reçoit pas l'événement ; il lit le bloc à l'ouverture, comme aujourd'hui. Étape 2 : passer un contexte lu une fois ne change rien au résultat, sauf si une méthode écrivait entre les deux lectures ; le rattrapage du record refait un `compose` complet, il doit donc recharger le contexte.

### Correction apportée par la contre-vérification

Étape 1 : dans listeners, rendre 1 si hasSocketIOClusterAdapter(io), sinon la taille de la room locale ; ou, sous grappe et room locale vide, émettre game: null (invalidation prévue par le contrat) au lieu de se taire. Placer le test avant la lecture de revision. Étape 2 : inchangée, avec un contexte rechargé pour le second compose qui suit un rattrapage.

---

## jeu-travaux-planifies-6 · Le résumé quotidien charge en mémoire toutes les notifications non lues de la plateforme, puis réécrit leur état de livraison avec une copie ancienne et efface « push envoyé »

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : à faire · **Issue** : #26478

**Où** : `src/jobs/notification-digest.ts:97`, `src/jobs/notification-digest.ts:134`, `src/jobs/notification-digest.ts:206`, `src/jobs/notification-digest.ts:247`, `src/services/notifications/NotificationService.ts:3407`

**Vérifié dans le code** : src/jobs/notification-digest.ts:134 charge toujours toutes les notifications non lues sans limite, la ligne 247 réécrit tout l'objet delivery depuis une copie ancienne, et markPushDelivered relit puis réécrit de même (src/services/notifications/NotificationService.ts:3407-3421).

### Preuve

Ligne 134 : `notification.findMany({ where: visibleNotificationsWhere({ unreadOnly: true }), select: { userId, type, delivery } })`, sans compte, sans limite, pour ne garder ensuite que des identifiants. Ligne 206 : seconde lecture complète par compte. Ligne 247 : une écriture PAR notification, qui remplace tout l'objet `delivery` par la copie lue avant l'e-mail.

Mesure (<banc>/zones/jobs-jeu/digest.ts : 100 comptes, 120 non lues chacun dont 119 déjà envoyées, plus 3 000 lues) : lecture de tête en parcours complet, 15 000 documents examinés et 1,3 Mo transférés ; 27 303 documents lus et 505 opérations au total pour 100 notifications à annoncer.

Écrasement prouvé dans le même script : un push livré pendant l'envoi de l'e-mail finit avec `{"emailSent":true,"pushSent":false}`. Or `pushSent` est ce que lisent notificationRevocationPush.ts:62, retractPostNotifications.ts:155, retractCommentNotifications.ts:139 et obsoleteConversation.ts:119 pour décider de la suite. `markPushDelivered` (NotificationService.ts:3407) a la même forme lire puis tout réécrire.

Planification : lignes 97-103, un minuteur vers 18:00 UTC puis toutes les 24 h, sans trace en base.

### Effet

Mémoire : une notification jamais lue y revient chaque jour, donc la charge croît avec l'historique et non avec l'activité ; à 1 million de non lues, on dépasse 80 Mo de données brutes (1,3 Mo pour 15 000) plus les objets JavaScript, dans le processus qui sert les messages. Suivi : la base croit qu'aucun push n'est parti, et les traitements qui lisent ce champ partent d'un état faux. Exploitation : un redémarrage à cheval sur 18:00 UTC fait sauter le résumé du jour sans trace.

### Correctif

1) Écriture ciblée au lieu du remplacement, et une seule pour tout le compte. Remplacer lignes 247-258 par :
  `await this.prisma.$runCommandRaw({ update: 'Notification', updates: [{ q: { _id: { $in: pending.map((n) => ({ $oid: n.id })) } }, u: { $set: { 'delivery.emailSent': true, 'delivery.emailSentAt': emailSentAt } }, multi: true }] });`
Vérifier le nom réel de la collection dans schema.prisma (`@@map`).
Même chose dans `markPushDelivered` : supprimer la relecture et faire `$set: { 'delivery.pushSent': true }`. Attention : si `delivery` vaut `null` en base, `$set` sur un sous-champ échoue ; filtrer ces lignes et leur écrire l'objet entier.

2) Tête du job : parcourir les comptes, pas les notifications.
  `let lastId: string | null = null;`
  `for (;;) { const users = await this.prisma.user.findMany({ where: { isActive: true, ...(lastId ? { id: { gt: lastId } } : {}) }, select: { id: true }, orderBy: { id: 'asc' }, take: 200 }); if (users.length === 0) break; for (const { id } of users) await this.processUser(id); lastId = users[users.length - 1].id; }`
`processUser` lit déjà les non lues du compte par l'index `[userId, isRead, expiresAt]`. Lui ajouter une limite (`take: 500`) et sortir tôt s'il n'y en a aucune, avant de lire préférences et compte.

3) Trace du jour, sur le modèle de src/jobs/game-nightly.ts (réclamation par clé de jour) : au démarrage, si 18:00 est passé et que la clé du jour n'existe pas, lancer le résumé.

### Pourquoi cette solution

Mémoire bornée à 200 identifiants et 500 lignes d'un seul compte, au lieu de toute la table. Une écriture par compte au lieu d'une par notification. `$set` sur un sous-champ ne peut plus effacer l'autre canal, quel que soit l'ordre. Écarté : relire `delivery` juste avant d'écrire (la fenêtre rétrécit sans se fermer, c'est l'état actuel de `markPushDelivered`).

### Témoin à écrire

src/__tests__/unit/jobs/notification-digest.test.ts. Témoin 1 : pendant `sendNotificationDigestEmail`, passer `delivery.pushSent` à true sur la ligne ; attendre `pushSent: true` et `emailSent: true` à la fin. Rouge aujourd'hui : false. Témoin 2 : aucune lecture `notification.findMany` sans `userId` ni `take`. Rouge aujourd'hui : la ligne 134.

### Risque et compatibilité

Parcourir tous les comptes actifs coûte une lecture indexée par compte, y compris ceux sans non lue : à 100 000 comptes, compter quelques minutes en fond, ou préférer un `groupBy` par compte limité aux 90 derniers jours. Une commande brute ne met pas à jour un éventuel `@updatedAt`. Témoins existants qui attendent `notification.update` à adapter.

### Correction apportée par la contre-vérification

Employer une mise à jour par pipeline, atomique et tolérante à null comme à l'absence : u: [{ $set: { delivery: { $mergeObjects: ['$delivery', { emailSent: true, emailSentAt }] } } }], multi: true. Même script : 4 lignes sur 4 mises à jour, pushSent gardé. Contrôler writeErrors dans la réponse. Même forme pour markPushDelivered avec pushSent: true. Le modèle Notification n'a pas de @@map : la collection s'appelle Notification. Parcours par compte, take: 500 et clé du jour (setnx, comme game-nightly.ts) : bons ; adapter notification-digest.test.ts:115-124.

---

## jeu-travaux-planifies-7 · La récompense de fin de saison est perdue pour toujours si l'écriture de la Gloire échoue une seule fois après la réclamation de l'étape 40

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26477

**Où** : `src/services/game/SeasonService.ts:169`, `src/services/game/SeasonService.ts:195`, `src/services/game/SeasonService.ts:290`, `src/services/game/SeasonService.ts:295`

**Vérifié dans le code** : La Gloire, le trophée et settledAt sont toujours écrits hors du try/catch après la réclamation (src/services/game/SeasonService.ts:195-203), et alreadyClaimed rend encore gloryGained: 0 sans rien reprendre (ligne 298).

### Preuve

L'étape 40 est d'abord inscrite dans `claimedSteps`, puis, HORS du try/catch qui sait rendre l'étape (lignes 183-192), viennent `glory.credit`, `trophies.award` et `gameSeason.updateMany({ settledAt })` (lignes 195-202). Si la première lève, l'étape reste réclamée. Un nouvel essai passe par `alreadyClaimed` (ligne 295), qui répond `completed: false, gloryGained: 0` sans rien régler.

Preuve (<banc>/zones/jobs-jeu/saison-duo.ts) : `glory.credit` lève une fois ; premier appel en erreur ; deux nouveaux essais rendent « already-claimed », Gloire 0 ; en base `settledAt` null, aucune ligne de Gloire, aucun trophée. Recherche de `seasonCupTrophy` et `season-cup` dans src : seul SeasonService les écrit, aucun rattrapage.

Voisin de même forme : la récompense `freeze` (ligne 290) est donnée sans sceau, contrairement aux points.

### Effet

Un joueur termine la saison, touche « Réclamer », voit une erreur, réessaie : l'application dit « déjà réclamé ». Il a perdu la coupe et 5 000 de Gloire, le plus gros gain du jeu, après des semaines d'effort. Aucun outil ne le lui rend.

### Correctif

1) Extraire le règlement dans une méthode rejouable :
  `private async settleSeason(userId: string, season: number, now: Date): Promise<{ completed: boolean; gloryGained: number }> {`
  `  const settlement = seasonSettlement({ season, stepsReached: 40 });`
  `  const credited = settlement.glory > 0 && (await this.glory.credit({ userId, delta: settlement.glory, reason: 'season', requestId: `season:${season}`, meta: { season } }));`
  `  if (settlement.cup) await this.trophies.award(userId, seasonCupTrophy(season), now);`
  `  await this.prisma.gameSeason.updateMany({ where: { userId, number: season }, data: { settledAt: now } });`
  `  return { completed: settlement.completed, gloryGained: credited ? settlement.glory : 0 };`
  `}`
2) Dans `claim`, remplacer le bloc des lignes 195-203 par un appel à cette méthode.
3) Dans `alreadyClaimed`, ajouter le paramètre `now` ; si `verdict.reward.kind === 'season-cup'`, lire `settledAt` de la ligne `userId_number` ; s'il est null, appeler `settleSeason` et rendre ses valeurs.
Tout est déjà protégé contre le doublon : `requestId` unique pour la Gloire, clé unique pour le trophée.

### Pourquoi cette solution

Le nouvel essai que fait naturellement l'utilisateur répare la perte, sans tâche de fond ni nouvel état. C'est la méthode déjà employée par `PrestigeService.replayed()`. Écarté : rendre l'étape 40 en cas d'échec (si la Gloire est écrite mais la réponse perdue, on la rouvrirait à tort).

### Témoin à écrire

src/services/game/__tests__/SeasonService.test.ts, à côté du test de la ligne 187. Témoin : `glory.credit` lève au premier appel seulement ; premier `claim` rejette ; second `claim` ; attendre une ligne de Gloire `season:1`, le trophée `trophy.season-cup.1` et `settledAt` posé. Rouge aujourd'hui : rien n'est écrit. Le test existant ligne 200 (`again.gloryGained` vaut 0 après un succès) doit rester vert.

### Risque et compatibilité

Faible. La réponse d'un nouvel essai peut désormais annoncer un gain avec le statut « already-claimed » ; vérifier que les clients affichent `gloryGained` sans dépendre du statut.

---

## jeu-travaux-planifies-8 · Un joueur d'un duo réussi n'est jamais payé si son crédit échoue une fois : le code dit « réclamation rendue », mais personne ne la reprend

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26477

**Où** : `src/services/game/DuoService.ts:371`, `src/services/game/DuoService.ts:377`, `src/services/game/DuoService.ts:379`, `src/services/game/DuoService.ts:421`, `src/services/game/DuoService.ts:433`, `src/services/game/DuoService.ts:438`

**Vérifié dans le code** : expireOld ne lit toujours que les duos invited ou active (src/services/game/DuoService.ts:424), ferme le duo même si le paiement échoue (ligne 438), et les étoiles perdues restent muettes (ligne 379).

### Preuve

`completeIfBothDone` passe le duo à `completed` AVANT de payer ; si `pay` échoue, il écrit seulement un avertissement « duo reward failed, claim handed back ». Le rattrapage hebdomadaire `expireOld` ne lit que `status: { in: ['invited', 'active'] }` : un duo `completed` n'y passe jamais. Dans `expireOld` même, un paiement solo raté est journalisé puis `await this.end(duo, 'expired', now)` ferme le duo quand même (lignes 433-438). Les 5 étoiles de saison sont ajoutées avec `.catch(() => undefined)` (ligne 379) : perdues sans même une ligne de journal.

Preuve (<banc>/zones/jobs-jeu/saison-duo.ts) : le crédit de l'invitant échoue une fois ; état `{ status: 'completed', inviterPaidAt: null, inviteePaidAt: <date> }` ; l'invité a reçu 870 points, l'invitant 0 ; `expireOld` rejoué à +8 jours puis +15 jours : toujours 0. Recherche de `inviterPaidAt` et `inviteePaidAt` : seuls DuoService et l'export des données du compte les lisent.

### Effet

Deux amis terminent leur duo de la semaine. L'un est récompensé, l'autre non, parce que Mongo a refusé une écriture pendant une demi-seconde (un conflit d'écriture suffit, et les crédits en provoquent). Il ne le sera jamais, et le journal laisse croire que c'est rattrapé.

### Correctif

1) Dans `expireOld`, avant de traiter les duos périmés, repayer les duos accomplis dont une part manque :
  `const unpaid = await this.prisma.gameDuo.findMany({ where: { status: 'completed', weekKey: { gte: this.weekOf(new Date(now.getTime() - 21 * 86_400_000), 'UTC') }, OR: [NOT_PAID('inviterPaidAt'), NOT_PAID('inviteePaidAt')] }, take: 200 });`
  puis pour chaque rôle : `await this.pay(duo, role, true, now).catch(...)`. `pay` est déjà sans doublon : réclamation conditionnelle plus sceau écrit dans la transaction du crédit. L'index `[status, weekKey]` existe. Borne de 21 jours : ne pas repayer de vieux duos d'un autre barème.
  Vérifier la forme de `NOT_PAID` avant de la mettre dans un `OR` : elle porte peut-être déjà une clé `OR`.

2) Ne pas fermer un duo dont le paiement solo a échoué : remplacer le `.catch(log)` par un drapeau `let failed = false; ... .catch((error) => { failed = true; log.warn(...); })`, puis `if (failed) continue;` avant `this.end(duo, 'expired', now)`.

3) Ligne 379 : remplacer `.catch(() => undefined)` par `.catch((error: unknown) => log.warn('duo stars failed', { duoId, role, error: String(error) }))`.

### Pourquoi cette solution

Une lecture indexée de plus par passage du job de ligue, presque toujours vide. Aucun nouvel état : on se sert de champs déjà écrits. Écarté : payer avant de passer à `completed` (deux fins simultanées paieraient alors chacune leur côté dans le désordre).

### Témoin à écrire

src/services/game/__tests__/DuoService.test.ts. Témoin : `creditPoints` lève une fois pour l'invitant ; les deux terminent ; `expireOld(NOW)` ; attendre `inviterPaidAt` posé, un seul crédit par joueur, et aucun troisième crédit à l'appel suivant. Rouge aujourd'hui : `inviterPaidAt` reste null.

### Risque et compatibilité

Au premier passage, les duos des trois dernières semaines restés impayés seront crédités d'un coup : c'est voulu, mais des joueurs verront un gain tardif. Les étoiles manquées ne sont pas rattrapées par ce correctif, seulement journalisées.

### Correction apportée par la contre-vérification

Garder les trois points, avec une borne : ne sauter la fermeture que si weekKey a moins de 21 jours, fermer et journaliser en erreur au-delà. Trier les deux lectures par weekKey. Une part réclamée puis interrompue par un arrêt (PaidAt posé, CreditedAt absent) reste non reprise : la journaliser, sans la repayer, car les parts d'avant le sceau ont la même forme.

---

## jeu-travaux-planifies-9 · Le rattrapage des cercles rejuge toutes les paires actives toutes les 15 minutes, à 4 requêtes par paire, et deux passages peuvent se chevaucher

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26477

**Où** : `src/jobs/relation-weekly.ts:19`, `src/jobs/relation-weekly.ts:38`, `src/services/relations/relationCatchUp.ts:41`, `src/services/relations/relationCatchUp.ts:105`, `src/services/relations/relationCatchUp.ts:114`, `src/services/relations/relationCatchUp.ts:120`

**Vérifié dans le code** : Le pas est toujours de 15 minutes sans drapeau « en cours » (src/jobs/relation-weekly.ts:19 et runNow), et chaque paire non réglée est encore rejugée une par une (boucle de runRelationCatchUp dans src/services/relations/relationCatchUp.ts).

### Preuve

Mesure (<banc>/zones/jobs-jeu/cercles.ts, 200 paires qui n'ont pas assez échangé) : 802 requêtes par passage, soit 4 par paire (2 User, 1 PairInteractionDay, 1 préférences). Le deuxième passage refait les mêmes 802 pour rendre exactement le même verdict. Seules les paires déjà promues sont sautées (`settledPairs`) ; une paire « pas encore » est rejugée à chaque fois.

Au plafond du code (`MAX_PAIRS_PER_PASS = 20000`), cela fait 80 000 lectures par passage, 96 passages par jour. `RelationWeeklyJob` n'a pas de drapeau « en cours », contrairement à game-league.ts:74 : si un passage dépasse 15 minutes, le suivant démarre par-dessus. Et `resumeCursors` n'est posé qu'à la FIN du parcours et au plafond seulement, donc le second refait le même travail. Durée observée : 12 s pour 200 paires, sur une machine très chargée ; ce chiffre ne vaut pas pour la production.

### Effet

Aujourd'hui, avec moins de 1 000 comptes, c'est une charge de fond inutile. Vers 5 000 paires actives, ce sont environ 20 000 lectures toutes les 15 minutes pour un résultat presque toujours vide, en concurrence avec l'envoi de messages. L'évaluation se fait déjà à chaque interaction : ce job ne sert qu'à rattraper un échec.

### Correctif

1) Dans RelationWeeklyJob, empêcher le chevauchement :
  `private running = false;`
  dans `runNow` : `if (this.running) return null; this.running = true; try { ... } finally { this.running = false; }`

2) Espacer : `export const RELATION_WEEKLY_CHECK_MS = 60 * 60 * 1000;` (une heure). Diminue la charge par 4 en une ligne.

3) Dans `activePairs`, resserrer aux paires qui ont bougé : premier passage du processus sur toute la fenêtre, passages suivants sur `day: { gte: jour d'hier }` seulement. Une paire sans échange depuis hier ne peut pas avoir changé de verdict vers le haut.

4) Si la charge compte encore : lire `user` et `userPreferences` par page (`{ id: { in: [...] } }`) et les passer à `evaluateAutoAcquaintance` au lieu de les relire par paire.

### Pourquoi cette solution

Points 1 et 2 : quelques lignes, 4 fois moins de lectures, plus de chevauchement. Point 3 : le coût suit l'activité du jour et non les paires des dernières semaines. Écarté : supprimer le job (il rattrape les évaluations perdues au redémarrage).

### Témoin à écrire

src/__tests__/unit/jobs/relation-weekly.test.ts : deux `runNow()` lancés sans attendre le premier ; attendre un seul parcours et `null` pour le second. Rouge aujourd'hui : deux parcours. src/__tests__/unit/services/relations/relationCatchUp.test.ts : deux passages de suite sans nouvelle interaction ; attendre zéro lecture `user` au second. Rouge aujourd'hui : 2 par paire.

### Risque et compatibilité

Une Connaissance manquée par l'évaluation immédiate apparaît jusqu'à une heure plus tard au lieu de 15 minutes. Point 3 : une annulation (retour en arrière quand la fenêtre se vide) dépend du temps qui passe, pas d'un échange ; garder un passage complet par jour.

### Correction apportée par la contre-vérification

Garder 1 (intervalle d'1 h) et 2 (drapeau `running`, patron de game-league.ts `runNow`), et mettre à jour le journal « every 15 minutes » (l.39) et l'en-tête. Retirer 3, ou garder une passe COMPLÈTE régulière (par exemple une fois par jour) en écrivant la vraie raison : une préférence ou une date de naissance change le verdict sans échange.

---

## jeu-travaux-planifies-10 · Quatre méthodes publiques sans aucun appelant en production, dont une censée vider les pastilles en attente à l'arrêt et une qui détruirait des curseurs de lecture

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26477

**Où** : `src/services/notifications/NotificationService.ts:2703`, `src/services/notifications/NotificationService.ts:2742`, `src/services/notifications/NotificationService.ts:3469`, `src/services/MessageReadStatusService.ts:2240`, `src/services/MessageReadStatusService.ts:2246`, `src/server.ts:1248`

**Vérifié dans le code** : Les méthodes sans appelant sont toujours là (src/services/notifications/NotificationService.ts:2703, 2742 et 3469, src/services/MessageReadStatusService.ts:2240 et 2246), et closeServices n'appelle pas flushPendingRevocations (src/server.ts:1247-1338).

### Preuve

Recherche des quatre noms dans src hors `__tests__` : seulement leurs définitions et des commentaires.
- `NotificationService.getUserNotifications` (2703) et son aide privée `overlayLiveActorAvatars` (2742).
- `flushPendingRevocations` (3469) : son commentaire dit « Sert aux TESTS et à un arrêt propre ». `closeServices` (server.ts:1248 et suivantes) ne l'appelle pas.
- `MessageReadStatusService.updateMessageComputedStatus` (2240) : corps vide.
- `MessageReadStatusService.cleanupObsoleteCursors` (2246) : supprimerait la ligne de curseur entière, y compris la position « distribué ».
Des fichiers de tests les exercent encore, ce qui les fait passer pour vivantes.

### Effet

À chaque déploiement, les mises à jour de pastille et de bannière encore dans la file en mémoire sont perdues. Pour le reste, le coût est de la lecture et du risque : quelqu'un qui brancherait `cleanupObsoleteCursors` effacerait des accusés de réception.

### Correctif

1) Brancher la seule utile. Dans `closeServices` (server.ts), juste après la fermeture des sockets et AVANT la fermeture de Prisma et du service de push, avec un délai maximum :
  `await Promise.race([getSharedNotificationService()?.flushPendingRevocations() ?? Promise.resolve(), new Promise<void>((resolve) => setTimeout(resolve, 3000))]).catch((error) => logger.warn('Badge flush at shutdown failed', { error }));`
L'entourer de son propre try/catch : la première passe a montré qu'un échec dans cette méthode saute toutes les fermetures suivantes.

2) Supprimer `getUserNotifications`, `overlayLiveActorAvatars`, `updateMessageComputedStatus`, `cleanupObsoleteCursors` et les tests qui ne portent que sur elles. Avant de retirer un test, vérifier que ce qu'il protège (avatar à jour, notifications expirées cachées) est couvert sur la route réellement servie ; sinon le déplacer.

### Pourquoi cette solution

Moins de code dans deux fichiers qui comptent parmi les plus longs du service, et des tests qui portent sur le chemin servi. Écarté : garder ces méthodes « au cas où » ; l'une d'elles est destructrice.

### Témoin à écrire

Témoin d'arrêt : appeler `closeServices` avec un service de notification partagé factice ; attendre que `flushPendingRevocations` soit appelé avant la fermeture de Prisma. Rouge aujourd'hui : il ne l'est jamais. Pour les suppressions : `tsc --noEmit` et les suites touchées.

### Risque et compatibilité

Le délai d'arrêt s'allonge de 3 s au plus ; vérifier qu'il tient dans le délai donné par Docker. Coordonner avec le correctif d'arrêt déjà relevé (server.ts:1247-1338) : même méthode, à faire dans le même lot.

**À coordonner avec** : DEJA-TROUVE.md ligne 64 (arrêt de server.ts) touche la même méthode, sans parler des pastilles
