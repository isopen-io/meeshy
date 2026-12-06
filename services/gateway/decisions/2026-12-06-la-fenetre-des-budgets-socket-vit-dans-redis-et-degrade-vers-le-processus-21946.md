## 2026-12-06 : la fenêtre des 48 budgets Socket.IO vit dans Redis, et dégrade vers le PROCESSUS quand il se tait — jamais vers l'absence de plafond

**Date** : 2026-12-06 · **Issue** : #21946 · **Instruit par** : #21078 (le budget
jumeau), #21945 et #22029 (qui ont rendu la preuve possible)

### Le défaut

`SocketRateLimiter` comptait dans une `Map` d'INSTANCE. Le plafond annoncé était
donc celui d'un PROCESSUS, et le fichier affirmait trois fois le contraire :

```
:5    * CVE-002 Fix: … using in-memory or Redis-backed token bucket    ← FAUX
:262  * Seule la clé Redis reste ici.                                  ← FAUX
:342  * In-memory rate limiter for Socket.IO events                    ← vrai
```

`grep -in redis` sur le fichier ne rendait que les deux commentaires : aucun
chemin Redis n'existait.

Le défaut a DEUX moitiés, et **une seule est à l'œuvre aujourd'hui** — la
première rédaction de cette décision affirmait le contraire, et c'est l'audit
adversarial du lot qui l'a mesuré :

| moitié | état mesuré |
|---|---|
| **redéploiement** — chaque redémarrage remet tous les seaux à zéro | **réelle dès maintenant**, à une passerelle comme à cent |
| **multi-instance** — « 20 envois/minute » vaut 20·N | **latente** : le dépôt déploie UNE passerelle |

`socketio/redis-adapter.ts` est bien câblé, mais
`infrastructure/docker/compose/docker-compose.{prod,staging}.yml` déclarent la
passerelle sous un `container_name` FIXE — ce qui interdit `--scale` — et aucun
`replicas` n'existe dans le dépôt. **N = 1.** Le doc-comment de l'adaptateur le
dit lui-même : « horizontal scaling is opt-in via REDIS_URL ».

> **Un adaptateur câblé prouve que le code SUPPORTE une topologie, pas que le
> dépôt la DÉPLOIE.** Déduire l'une de l'autre est exactement la faute que ce
> lot corrige par ailleurs — une affirmation qu'on ne vérifie pas parce qu'elle
> a l'air d'un constat. Elle a été écrite ICI, dans le document qui dénonce la
> même faute trois paragraphes plus haut.

Le portage reste juste : sa valeur immédiate est la moitié « redéploiement », et
la seconde cesse d'être une dette le jour où l'on scale, sans lot à refaire.

### Les trois décisions

#### 1. TOUS les budgets du limiteur — 56, pas 48, et pas les deux d'envoi

**Le compte est 56, et « 48 » était faux** : `SOCKET_RATE_LIMITS` en porte 48,
mais huit autres budgets sont déclarés HORS du tableau et passés au même
limiteur — trois dans `PostReactionHandler`, trois dans
`CommentReactionHandler`, plus `E2EE_SIGNAL_SOCKET_RATE_LIMIT` et
`E2EE_VERIFICATION_SOCKET_RATE_LIMIT`. Le chiffre sous-estimait la surface
changée, **et deux des huit sont des budgets E2EE** — ce qui n'est pas un détail
pour un lot qu'on fait relire par un auditeur de contrôle d'accès. Compté en
lisant la table ; la surface se lit aux APPELANTS du limiteur.

L'issue autorisait de ne porter que `MESSAGE_SEND` et
`MESSAGE_SEND_PER_CONVERSATION`. Deux raisons de ne pas s'y tenir :

- il faudrait un prédicat « ce budget est-il de grappe ? » sans frontière
  principielle, et l'en-tête devrait dire « certains budgets sont de grappe,
  d'autres non » — une dette de documentation pire que le mensonge unique
  d'aujourd'hui ;
- `SOCKET_AUTH` (10/min, « prevents credential stuffing via WS ») est une garde
  d'AUTHENTIFICATION, et 10·N tentatives par minute n'est pas moins grave que
  20·N envois.

#### 2. Redis muet DÉGRADE vers la fenêtre locale — il n'ouvre pas la porte

**C'est la divergence assumée avec #21078, qui est FAIL-OPEN.** Elle tient à la
nature du seau : le budget de notification d'une paire borne du SPAM (laisser
passer coûte une bannière), ceux-ci bornent l'ÉPUISEMENT DE RESSOURCE (c'est le
correctif CVE-002 — laisser passer coûte un processus). Un fail-open pur
échangerait « le plafond est celui du processus » contre « il n'y a plus aucun
plafond », au moment précis où la passerelle est déjà fragile : **strictement
pire que le défaut qu'on corrige.**

Les deux couches comptent donc TOUJOURS, et un geste est refusé dès que l'une
est pleine :

| magasin partagé | ce que le geste rencontre |
|---|---|
| répond | le plafond de la GRAPPE — son compte majore toujours le local, donc c'est lui qui décide |
| muet (panne, pas d'hôte, `RATE_LIMIT_DISABLED`) | le plafond du PROCESSUS, l'état d'avant ce lot |

La dégradation n'ouvre **aucune fenêtre de grâce** : la couche locale compte à
chaque geste, Redis répondant ou non, donc son compteur est déjà chaud à
l'instant de la panne.

**Corollaire : le portage ne crée PAS la surface `RATE_LIMIT_DISABLED` que
l'issue anticipait.** Ce drapeau fait taire `RateLimiter.consume`, donc il ne
retire que le plafond de grappe ; le limiteur socket y est immune aujourd'hui et
le reste.

#### 3. La fenêtre est FIXE et ALIGNÉE SUR L'ÉPOQUE, et c'est structurel

La `Map` faisait commencer la fenêtre au PREMIER geste. Deux processus ne peuvent
pas s'accorder sur une telle fenêtre : chacun en ouvrirait une à son propre
premier geste, soit N clés pour une seule fenêtre logique. Le début de fenêtre ne
peut donc dépendre que de l'horloge — `floor(now / windowMs) · windowMs`.

**Ce n'est pas la relaxation que #21078 a dû assumer.** Là-bas on passait d'une
fenêtre GLISSANTE à une fenêtre FIXE, ce qui donne 2·plafond sur un intervalle
court. Ici la fenêtre était déjà fixe : la seule chose qui change est l'ORIGINE,
et la frontière passe d'« imprévisible pour les autres » à « lisible à
l'horloge ». Pour l'abuseur, l'écart est nul — une fenêtre qui démarre à son
propre premier geste lui est parfaitement connue. Pour ses victimes, le changement
n'ouvre rien : la propriété de bordure existait déjà, dans les deux régimes.

**Et l'alignement rend GRATUITE l'identité de fenêtre que `giveBack` exige**
(#21945) : la clé porte le début de fenêtre, donc une fenêtre qui a roulé n'a
plus de clé à créditer — `RedisStore.decrement` ne touche jamais une clé absente.

### Ce que le lot change au contrat

| méthode | avant | après |
|---|---|---|
| `checkLimit`, `spend`, `giveBack` | `async` | inchangées |
| `getRateLimitInfo` | synchrone | `async` — elle lit le magasin partagé |
| `reset` | synchrone | `async` — même raison |
| `getTrackedCount` | synchrone | inchangée (la `Map` locale) |

**Mesuré avant d'y toucher** : `getRateLimitInfo` avait **3** appelants de
production — deux dans `MessageHandler`, un dans `checkSocketRateLimit` —,
`reset` et `getTrackedCount` zéro. (Ce document a d'abord écrit « 2 » ici et
« les trois appelants » deux paragraphes plus bas : un compte contradictoire
avec lui-même, dans le même fichier. Le bon chiffre est 3.) L'avertissement de l'issue (« le
portage rend `checkLimit` asynchrone, ce qui touche une douzaine de handlers »)
était SOLDÉ par #21945, qui l'avait déjà rendu `async`.

Les trois appelants de `getRateLimitInfo` sont passés à `spend`, et c'est un gain
distinct du portage : `checkLimit` puis `getRateLimitInfo` sont DEUX lectures, et
la seconde ne peut pas dire si elle regarde la fenêtre qui a refusé — sur une
frontière, elle annonçait un délai pris dans la fenêtre SUIVANTE.
`ReactionHandler` avait retiré ce motif pour exactement cette raison ;
`checkSocketRateLimit` le portait encore pour ses sept appelants. **Il ne reste
aucun appelant de production** : `getRateLimitInfo` est la lecture NON
consommante de la fenêtre, et c'est à ce titre qu'elle est gardée — la preuve
inter-instances en a besoin, et sonder un seau plein par un `checkLimit`
falsifierait l'arithmétique d'un rendu.

### La clé, MESURÉE contre un Redis réel

Deux instances indépendantes, un débit chacune, et le magasin ne porte **qu'une
clé** :

```
ratelimit:socket:message:send:65ab0000000000000000beef:1796527260000   valeur=2  pttl=59998
                             └─ sujet ─┘                └─ fenêtre ─┘
```

C'est l'affirmation « mêmes clés pour toutes les passerelles » rendue
vérifiable : le préfixe vient du budget, le sujet de l'appelant, la fenêtre de
l'horloge — aucun des trois ne dépend du processus.

**La durée de vie dépasse la fenêtre, et ce n'est pas « sans conséquence ».**
`RedisStore.increment` pose `pexpire(windowMs)` au PREMIER débit d'une clé, donc
une clé dont le premier débit arrive tard dans sa fenêtre vit jusqu'à
2·`windowMs`. La première rédaction en concluait « sans conséquence : une clé de
fenêtre n'est adressée que pendant SA fenêtre » — vrai seulement sous une horloge
monotone ET synchronisée. **La sûreté du rendu vient donc de la garde d'horloge
de `giveBack`, jamais de l'expiration de la clé** : mesuré, un
`releaseClusterWindow` appelé après la frontière décrémente bel et bien la clé
de la fenêtre écoulée. Aucun chemin de production n'y arrive, mais le module
EXPORTE ce rendu, et son doc-comment porte désormais l'avertissement au lieu de
la promesse inverse. Coût résiduel : une clé par (sujet × budget) actif.

### Preuve

- `socket-rate-limiter-cross-instance-21946.test.ts` — deux instances
  INDÉPENDANTES sur un `redis-server` RÉEL, sous `describeWithRedisServer`
  (#21126 : hors CI on saute en le disant, sous CI on rougit). Six témoins : le
  partage de fenêtre, l'isolation par compte, l'isolation par budget, le rendu
  qui traverse, la lecture commune, et le redémarrage qui ne remet rien à zéro.
- `socket-rate-limiter-degradation-21946.test.ts` — sous un magasin qui JETTE,
  le geste au-delà du plafond est refusé QUAND MÊME (un fail-open rendrait
  `true` indéfiniment), `RATE_LIMIT_DISABLED` ne retire pas le plafond du
  processus, et aucun chemin d'échec ne REJETTE.
- `socket-rate-limit-cluster.test.ts` — l'algèbre de fenêtre, et le silence
  sans hôte.
