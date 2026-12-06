## Le plafond d'un budget Socket.IO est celui de la GRAPPE, et l'en-tête cesse de promettre un Redis qui n'existait pas (#21946)

**Date** : 2026-12-06 · **Issue** : #21946 · **Instruit par** : #21078 (le budget
jumeau), #21945 et #22036 (qui ont rendu `checkLimit` asynchrone), #22029 (qui a
rendu les harnais capables de l'exercer)

### Le défaut

`SocketRateLimiter` portait sa fenêtre dans une `Map` d'**instance** :

```
services/gateway/src/utils/socket-rate-limiter.ts:344
  private limits: Map<string, RateLimitEntry> = new Map();
```

Deux conséquences, les deux déterministes, sur les **56 budgets** de débit socket — 48 dans la table de ce fichier, huit déclarés chez leur handler (`socket:comment:*`, `socket:post:*`, `socket:e2ee:*`), que le même `spend` sert :

- **Multi-instance** — « 20 envois par minute » valait **20·N** avec N
  passerelles. Aucune clé partagée, donc aucune instance ne voyait le débit de
  l'autre. L'adaptateur Redis est câblé (`socketio/redis-adapter.ts`) : la
  topologie que le défaut suppose est celle que le dépôt déploie.
- **Redéploiement** — chaque redémarrage remettait tous les seaux à **zéro**,
  donc un déploiement était une fenêtre où le plafond n'existait pas.

Le défaut était **double dans un seul processus** : la carte étant un champ
d'instance, tout `new SocketRateLimiter()` hors du singleton repartait d'un seau
neuf.

### Et le fichier affirmait l'inverse

```
:5    * CVE-002 Fix: … using in-memory or Redis-backed token bucket   ← FAUX
:262  * Seule la clé Redis reste ici.                                 ← FAUX
:342  * In-memory rate limiter for Socket.IO events                   ← vrai
```

`grep -in redis` ne rendait que des **commentaires** : aucun chemin Redis
n'existait. C'est la règle du dépôt sur elle-même — *un commentaire qui ÉNONCE
une contrainte est une AFFIRMATION, et se vérifie comme telle*. Ici l'affirmation
se relisait comme une garde de grappe **déjà posée**, donc comme une raison de ne
pas regarder.

### La décision

La fenêtre vit dans **Redis**, sur le modèle de `utils/pair-notification-budget.ts`
(#21078) : un seau `RateLimiter` par **budget** (clé par `keyPrefix`), construit
paresseusement, contre l'hôte posé par `setSocketRateLimiterRedis(fastify.redis)`
au montage de Socket.IO — **le même client, le même endroit et la même raison**
que le seau de paire, deux lignes au-dessus.

#### Le périmètre est LES 48 BUDGETS, et non les deux d'envoi que l'issue exigeait

L'issue permettait de ne porter que `MESSAGE_SEND` et
`MESSAGE_SEND_PER_CONVERSATION`, « à condition de le dire ». Le lot porte tout, et
voici pourquoi — ce n'est pas un élargissement de confort :

Le magasin est choisi par **seau**, et un seau est identifié par son `keyPrefix`.
Porter deux budgets sur 48 aurait donc exigé une **liste blanche de budgets** dans
`spend` : plus de code que de tout porter, deux sémantiques de débit dans une
seule classe, et une suite qui aurait eu à **défaire** cette liste. Un magasin
mixte est strictement plus coûteux à écrire, à lire et à retirer qu'un magasin
unique.

#### La fenêtre devient FIXE, pas glissante

Relaxation assumée, déjà instruite par #21078 : la carte retirée gardait un
horodatage par jeton et refiltrait à chaque question ; le magasin du dépôt pose la
durée de vie une fois et ne la repousse pas. En prenant son quota à la **fin**
d'une fenêtre puis au **début** de la suivante, un acteur obtient 2× le plafond
dans un intervalle bien plus court que la fenêtre. La correction de grappe
(20·N → 20) vaut incomparablement plus que ce doublement à la frontière, et le
dépôt a **un** magasin de débit, partagé par ses vingt limiteurs.

#### Redis absent ou en panne : FAIL-OPEN, et sa portée est plus étroite qu'il n'y paraît

| état | ce qui se passe |
|---|---|
| hôte **absent** (tests, scripts, avant le montage) | repli sur le magasin **MÉMOIRE** du processus — le plafond reste posé, et il est désormais celui du processus entier, plus celui d'un objet |
| Redis **joignable mais en panne** (LOADING, READONLY, OOM) | `consume` rend `null`, le geste **PASSE** |
| `RATE_LIMIT_DISABLED=true` | tout passe — **surface que ce portage CRÉE**, la `Map` y était immune. Sans portée en production ni en staging : `rateLimitDisabled()` court-circuite sur `NODE_ENV=production` |

Un débit est une borne d'**ABUS**, pas une garde d'autorisation : les refus
d'accès (appartenance, blocage, sourdine, permissions, protection du contenu)
restent en amont et ne dépendent d'aucun seau. C'est l'arbitrage des quatre autres
budgets du dépôt.

#### L'identité d'une fenêtre est une SECONDE — d'où un plancher sur tout budget

`giveBack` (#21945) doit savoir si son jeton appartient encore à la fenêtre
vivante : créditer une fenêtre qui ne l'a jamais chargé la ferait partir en dette
(#20795). L'identité est le `reset` du magasin partagé, un instant epoch en
**secondes** (`Math.ceil(resetAt / 1000)`).

> Deux fenêtres consécutives d'un même budget sont séparées par `windowMs` :
> leurs identités ne diffèrent que si **`windowMs >= 1000`**.

Le plus court des budgets vaut **1 000 ms** : la précondition tient, **et de
justesse**. Elle est donc **gelée par un témoin**
(`socket-rate-limiter-window-identity-21946.test.ts`) plutôt que laissée à la
relecture — rien, dans l'écriture d'un budget neuf, ne fait penser à l'identité
d'une fenêtre. Le même témoin gèle qu'aucun budget ne **partage** un `keyPrefix`,
puisque deux budgets qui le partageraient partageraient leur fenêtre, le plus
serré imposant son plafond à l'autre en silence.

#### Le portage a RÉVÉLÉ un défaut du magasin partagé, et c'est l'audit qui l'a trouvé

**`RedisStore.increment` posait sa durée de vie sur `count === amount || ttl === -1`.**
La première moitié voulait dire « premier jeton, donc fenêtre neuve ». Elle est
FAUSSE dès qu'un rendu existe : `decrement` ramène le compte à zéro **en gardant
la durée de vie** (`KEEPTTL`), donc l'`INCR` suivant rend `count === 1` sur une
clé dont la fenêtre COURT ENCORE. Les deux branches étaient vraies à la fois, et
le défaut était double — mesuré sous un vrai `redis-server` :

| effet | mesure |
|---|---|
| `pexpire` **RALLONGEAIT** la fenêtre | 58 797 ms restants → 60 000 |
| `resetAt` restait calculé sur l'**ANCIEN** `ttl` | identité rendue `…342`, fenêtre réelle `…343` |

La seconde ligne est celle qui coûte : `giveBack` compare cette identité, la
trouvait périmée et **se taisait**. Le jeton d'un rejeu était perdu sur le chemin
**NOMINAL** de #21945 — `spend → giveBack → spend → giveBack`, celui que le
contrat des clients prescrit.

La première contredisait l'en-tête de `rate-limiter.ts`, qui déclare « pose la
durée de vie une SEULE fois […] et ne la repousse jamais » : **une fenêtre fixe
qui se repousse à chaque retour à un est une fenêtre glissante par accident.**

Le discriminant honnête est `ttl < 0` : `-1` dit « la clé existe sans durée de
vie » — ce que l'`INCR` d'une clé neuve vient de produire — et `-2` « elle
n'existe pas ». La fenêtre est désormais fixe pour les vingt limiteurs du dépôt,
pas seulement pour ceux qui ne rendent jamais.

> **Un invariant vérifié sur deux fenêtres VIVANTES ne dit rien d'une identité
> qui ne décrit pas la fenêtre qu'on vient d'armer.** Le cliquet de ce lot gelait
> `windowMs >= 1000` : une précondition juste, et insuffisante. Elle comparait
> deux fenêtres entre elles quand le défaut était entre une fenêtre et son nom.

**Pourquoi aucun témoin ne le voyait**, et c'est la leçon de couverture du lot :
les deux suites unitaires tournent sur le magasin MÉMOIRE, qui n'effleure pas
l'échéance d'une entrée vivante ; et les témoins inter-instances ne descendaient
jamais le compte à ZÉRO. **La seule combinaison non exercée était le chemin
nominal**, et elle l'est désormais, avec sa mutation.

**Et le double de `rate-limiter.test.ts` entretenait la fiction** : son
`incrementAndGetCount` créait une clé neuve DÉJÀ pourvue d'une échéance, si bien
que `pttl` ne rendait jamais `-1` — l'état exact sur lequel le magasin reconnaît
une fenêtre neuve. Soixante-douze témoins verts au-dessus d'un `INCR` qui, dans
le vrai Redis, ne pose aucune durée de vie. *Un double se construit depuis la
sortie RÉELLE du collaborateur, pas depuis celle qu'on lui prête.*

#### Le même discriminant manquait dans l'ÉCRIVAIN

`getRateLimitInfo` portait « aucune fenêtre vivante n'a un compte nul » ;
`giveBack` ne l'avait pas. Sur une clé ABSENTE, `peek` rend
`{ count: 0, resetAt: now }`, donc un `reset` fabriqué qui **égale**
`spentWindow` pendant le reste de la seconde quand l'échéance morte tombait en
milieu de seconde. Le discriminant était posé dans le lecteur COSMÉTIQUE et pas
dans le seul des deux qui peut créer une dette.

#### La course de frontière du rendu, assumée et écrite

`peek` puis `release` sont deux allers-retours ; entre les deux la fenêtre peut
rouler, et le rendu créditerait la fenêtre neuve d'un jeton qu'elle n'a pas
chargé. La fenêtre venant d'être lue, l'intervalle est de l'ordre d'un aller-retour
Redis. **Le coût n'est PAS « un jeton »**, et cette décision l'a d'abord écrit
ainsi : le nombre de rendus simultanément dans l'intervalle n'est pas un, il est
borné par les rejeux EN VOL, donc par l'allocation de rejeu (60/min) et par le
budget lui-même. Un acteur qui groupe ses rejeux à la frontière peut faire
créditer la fenêtre neuve jusqu'à ~20 fois, soit un DOUBLEMENT du plafond — du
même ordre que la relaxation de fenêtre fixe déjà assumée, mais il faut l'écrire
juste. La fermer demanderait un script Lua pour
ce seul rendu, donc une **seconde sémantique de débit** dans le paquet — alors que
le dépôt a déjà assumé, sur ce même magasin, une relaxation strictement plus large
(la fenêtre fixe ci-dessus).

### Ce que le lot RETIRE, et pourquoi ce n'est pas une perte

`getTrackedCount()` est **supprimé**, avec la `Map`, le minuteur d'hygiène et
`cleanup()`. Aucun appelant de production ne le nommait, et **aucune
implémentation honnête n'existe contre un magasin distribué** : compter les clés
d'une grappe demanderait un balayage Redis par question. Une méthode qui rendrait
`0` à jamais serait pire que son absence.

`destroy()` **reste** — sept harnais l'appellent en `afterEach` — et jette
désormais le cache de seaux du **module** : une ressource de processus a besoin
d'un réarmement explicite là où un champ d'instance se renouvelait avec son objet.

#### Le cliquet balaie la POPULATION, pas la table

**Huit budgets de production vivent hors de `SOCKET_RATE_LIMITS`**, déclarés chez
leur handler — `socket:comment:{reaction,reaction-replay,sync}`,
`socket:post:{reaction,reaction-replay,room}`, `socket:e2ee:signal`,
`socket:e2ee:verification` — et ils passent par le MÊME `spend`, donc par la même
identité de fenêtre et le même cache clé par `keyPrefix`. Un cliquet qui ne
balaierait que la table serait vert sur chacun d'eux.

Il balaie donc les **littéraux du source** (55 budgets relevés), et sa limite est
écrite : un budget dont le `keyPrefix` n'est pas un littéral n'est pas jugé.
Le relevé est une **LISTE dédoublonnée par SITE**, jamais une carte clé par
`keyPrefix` — dédoublonner par la clé dont on teste l'unicité fait disparaître la
collision qu'on cherche, et c'est une mutation qui l'a appris (le témoin restait
vert).

### La preuve, en DEUX témoins dont aucun ne subsume l'autre

C'est la découverte de méthode du lot, et elle a été **mesurée par mutation** :

| témoin | ce qu'il prouve | mutation qui le fait tomber |
|---|---|---|
| `socket-rate-limiter-cross-instance-21946.test.ts` (vrai `redis-server`, deux registres de modules isolés, deux clients `ioredis`) | les clés sont **partagées entre passerelles** | `giveBack` qui ignore l'identité de fenêtre |
| les deux suites unitaires, § « le magasin est celui du PROCESSUS » (magasin mémoire) | le cache de seaux est au **MODULE** | un seau NEUF à chaque appel |

**La mutation « un seau neuf à chaque appel » laisse le témoin inter-instances
VERT** : deux `RateLimiter` distincts construits contre le même Redis avec le même
`keyPrefix` visent les **mêmes clés**, donc la fenêtre reste partagée. Le cache
n'est une mécanique de correction que pour le repli mémoire — et c'est là que
l'autre témoin le prend (32 rouges).

> **Un magasin partagé rend le cache d'objets invisible à tout témoin qui passe
> par ce magasin.** La question n'est pas « mon témoin couvre-t-il le chemin ? »
> mais **« quelle couche mon témoin TRAVERSE-t-il, et laquelle rend donc le défaut
> indolore ? »**. Les deux replis d'une unité à repli demandent deux témoins.

Le saut hors CI n'est la décision d'aucune de ces suites :
`describeWithRedisServer` en est le site unique (#21126) — hors CI elle se saute
en le disant, sous CI elle **rougit**, une suite sautée étant verte.

### Ce que le lot NE fait pas

- **La fenêtre reste FIXE** (ci-dessus) : aucune fenêtre glissante n'est
  reproduite.
- **`count` est RECONSTITUÉ** depuis `remaining`, que le magasin borne à zéro :
  au-dessus du plafond il vaut `maxRequests`, et non le compte réel. Le seul
  lecteur du dépôt en lit `resetIn`, que cette borne ne touche pas.
- **La divergence de clé** entre `ReactionHandler` (`userId` résolu) et
  `AttachmentReactionHandler` (`userIdOrToken`) est antérieure et intacte.
