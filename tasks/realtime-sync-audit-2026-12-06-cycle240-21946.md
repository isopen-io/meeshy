# Cycle 240 — Quarante-huit budgets annonçaient un plafond de grappe et tenaient celui d'un processus (#21946)

**Date** : 2026-12-06 · **Branche** : `claude/exciting-planck-ug6ftu` ·
**Issue** : #21946 · **Instruit par** : #21078, #21945, #22036, #22029 (cycle 239)

## Comment ce cycle a choisi son lot

Quatrième fois de suite que la routine n'a pas eu à chercher. Le cycle 239 a
nommé **#21946** comme son premier suivi, et l'a nommé en disant *pourquoi il
venait après* :

> « #21946 est le défaut le plus grave des deux, et c'est #22029 qui a été pris.
> La raison n'est pas la taille : c'est que #21946 rend `checkLimit` ASYNCHRONE
> sur une douzaine de handlers, et que la preuve d'un tel portage passe par les
> harnais — ceux-là même dont ce lot mesure qu'ils ne modélisent pas le module. »

Le cycle 239 a réparé l'instrument. Ce cycle prend le lot pour lequel il l'a
réparé.

### L'avertissement de l'issue était PÉRIMÉ, et c'est la première mesure du cycle

L'issue porte un bandeau « ⚠️ Ce qui rend ce lot plus gros qu'il n'en a l'air » :

> **`checkLimit` est SYNCHRONE** et il est appelé depuis une douzaine de
> handlers. Passer la fenêtre dans Redis le rend asynchrone, ce qui touche chaque
> site d'appel.

**Mesuré faux.** `checkLimit` est `async` depuis #21945, et les **quarante et un**
sites d'appel de production l'attendaient déjà. Ce que le portage a réellement
rendu asynchrone est `getRateLimitInfo` — **deux** sites (`MESSAGE_EDIT`,
`MESSAGE_DELETE` dans `MessageHandler`) plus `checkSocketRateLimit` dans le
fichier lui-même — et le compilateur les a nommés tous les trois en une passe.

> **Un avertissement de taille écrit dans une issue est une AFFIRMATION, et il
> vieillit dans le sens le plus coûteux : il décourage.** Celui-ci datait du cycle
> 236 ; deux lots postérieurs (#21945, #22036) l'avaient soldé sans le dire,
> chacun ayant rendu la méthode asynchrone pour sa propre raison. La mesure tient
> en une commande (`grep checkLimit | grep -v await`), et elle a changé le lot de
> « portage à douzaine de sites » en « trois `await` ».

Le pendant du § « un compte est une AFFIRMATION » : **une ESTIMATION aussi**, et
personne ne la remesure parce qu'elle ne ressemble pas à un inventaire.

### Le terrain

`dev-verte.mjs` ouvrait sur un **ROUGE à trois jobs**, verdict de 155 minutes,
**12 commits depuis**. Le relevé a été fait **job par job**, parce que la leçon du
2026-12-06 (#22029) dit exactement ce que le cycle 239 a raté en s'arrêtant aux
causes :

| job | cause au verdict | sur la tête |
|---|---|---|
| `Tests · web` | un témoin d'invité de `StoryComposeScreen` | **VERT** — 49/49 rejoués localement ; réparé par une fusion |
| `Web · gardes navigateur · tranche 2` | étape « Gate des mots visibles (épure) » : `ECHEC settings-notifications-volet : 47 mots pour un budget de 45` | **encore rouge, et TRACÉ : #22168** |
| `Verdict CI` | agrégateur | suit les deux ci-dessus |

Le second n'est pas « pas à moi » par confort : il est web, ce lot est
passerelle, et il porte déjà son issue. Le dire est la moitié du relevé que le
cycle 239 avait omise.

## Le défaut

```
services/gateway/src/utils/socket-rate-limiter.ts:344
  private limits: Map<string, RateLimitEntry> = new Map();
```

Une `Map` d'**instance** pour **56 budgets** (48 dans la table, huit chez leur handler). Donc : « 20 envois par minute »
valait **20·N** avec N passerelles ; un redémarrage remettait tout à **zéro** ; et
dans un seul processus, tout `new SocketRateLimiter()` hors du singleton repartait
d'un seau neuf.

Et le fichier **affirmait l'inverse**, en trois endroits — `grep -in redis` n'y
rendait que des commentaires. C'est la forme la plus chère d'un commentaire faux :
il ne trompe pas sur un détail, il se relit comme **une garde déjà posée**, donc
comme une raison de ne pas regarder.

## Le lot

La fenêtre vit dans Redis, un seau `RateLimiter` par budget (clé par
`keyPrefix`), contre l'hôte posé par `setSocketRateLimiterRedis(fastify.redis)` au
montage de Socket.IO — même client, même endroit, même raison que le seau de paire
de #21078, deux lignes au-dessus.

**Les 56 budgets, et non les deux d'envoi que l'issue exigeait.** Le magasin se
choisit par seau : n'en porter que deux aurait demandé une **liste blanche de
budgets** dans `spend` — plus de code que de tout porter, deux sémantiques de
débit dans une classe, et une suite à qui il aurait fallu la défaire.

Retiré avec la carte : le minuteur d'hygiène, `cleanup()` et `getTrackedCount()`
— zéro appelant de production, et **aucune implémentation honnête contre un
magasin distribué**. `destroy()` reste (sept harnais) et jette le cache de seaux
du module.

Arbitrages, tous repris de #21078 et écrits sur place : fenêtre **FIXE**
(2× le plafond à la frontière, assumé) ; hôte absent ⇒ **repli mémoire du
processus** ; Redis en panne ⇒ **fail-open** ; `RATE_LIMIT_DISABLED` cesse d'être
immune (surface créée, sans portée hors développement).

## Ce que le cycle a appris, et qui ne figurait dans aucune issue

### 1. Un magasin partagé rend invisible le cache d'objets au-dessus de lui

Le témoin principal est le plus cher et le plus convaincant : vrai
`redis-server`, deux registres de modules isolés, deux clients `ioredis` — « deux
passerelles ». Il prouve que les clés sont partagées.

**Il est resté VERT à 6/6 sous la mutation la plus proche du défaut d'origine**
(un seau NEUF à chaque appel). Deux `RateLimiter` distincts construits contre le
même Redis avec le même `keyPrefix` visent les **mêmes clés** : l'objet neuf est
indolore. Le cache n'est une mécanique de correction que pour le **repli
mémoire** — et ce sont les témoins unitaires sans hôte qui ont pris la mutation,
**32 rouges**.

> La question à poser à un témoin n'est pas « couvre-t-il le chemin ? » mais
> **« quelle COUCHE traverse-t-il, et laquelle rend donc le défaut indolore ? »**
> Un magasin partagé est tolérant : il absorbe les fautes des couches au-dessus de
> lui. **Une unité à REPLI demande un témoin par repli**, et le plus cher des deux
> n'est pas le plus couvrant — écrire le plus impressionnant d'abord invite à
> s'arrêter là.

Trouvé par **mutation systématique une fois le lot vert**, en écrivant exprès la
mutation qui ressemble le plus au défaut corrigé. C'est le **vert** qui a appris
quelque chose : une mutation qui ne fait pas rougir est le seul instrument qui
mesure la PORTÉE d'un témoin.

### 2. L'identité d'une fenêtre est une SECONDE, donc tout budget a un plancher

`giveBack` compare l'identité de la fenêtre pour ne jamais créditer une fenêtre
qui n'a pas chargé son jeton (#20795). Cette identité est le `reset` du magasin
partagé : un instant epoch **en secondes**. Deux fenêtres consécutives étant
séparées par `windowMs`, leurs identités ne diffèrent que si `windowMs >= 1000`.

Le plus court des budgets vaut **exactement 1 000 ms**. La précondition tient **de
justesse**, et rien dans l'écriture d'un budget neuf n'y fait penser : d'où un
cliquet (`socket-rate-limiter-window-identity-21946.test.ts`) plutôt qu'une
relecture. Il gèle aussi qu'aucun budget ne **partage** un `keyPrefix` — deux qui
le partageraient partageraient leur fenêtre, le plus serré imposant son plafond à
l'autre en silence.

### 3. Deux pièges d'instrument, tous deux payés dans ce cycle

- **Un instrument qui DÉBITE change l'état mesuré.** Le premier jet du témoin de
  rendu lisait le seau par `checkLimit` « pour voir si ça passe » — un refus coûte
  une unité (#20795), donc la lecture laissait le seau un jeton au-dessus du
  plafond et faisait échouer le rendu qu'elle mesurait. Seule la question pure est
  admissible. C'est « une garde conditionnée à ce qu'elle garde est un no-op »
  appliqué à un témoin.
- **Un témoin qui modélise mal l'ÉVÉNEMENT accuse le code à tort.** Pour montrer
  qu'un rendu sur fenêtre ROULÉE est un no-op, le premier jet détruisait la
  fenêtre par `flushall` — or une fenêtre ne disparaît que par sa durée de vie, et
  détruite en avance sa successeure démarre dans la **même seconde**, donc porte
  la même identité. Le rouge accusait l'identité de fenêtre, qui est juste. Il a
  fallu **laisser la fenêtre expirer**.

### 3 bis. La TABLE n'est pas la POPULATION — et mon propre cliquet l'ignorait

Le premier jet du cliquet d'identité de fenêtre balayait `SOCKET_RATE_LIMITS`.
Il portait donc les deux affirmations de la leçon 261 : « ces budgets tiennent
l'invariant » (vérifiable) et « ce sont les budgets du dépôt » — **faux**.
Mesuré : **huit** budgets de production vivent hors de la table, déclarés chez
leur handler (`socket:comment:*`, `socket:post:*`, `socket:e2ee:*`), et ils
passent par le même `spend`, donc par la même identité de fenêtre et le même
cache clé par `keyPrefix`.

Les huit tiennent l'invariant aujourd'hui (60 s, préfixes distincts). Le cliquet
balaie désormais les **littéraux du source** (55 budgets), et sa limite est
écrite : un budget composé par un appel resterait invisible.

> **J'ai écrit le cliquet d'un lot sur la table que le lot avait sous les yeux,
> pas sur la population que le lot gouverne.** Le code porté était juste ; c'est
> la garde qui était trop étroite, et une garde trop étroite est verte.

### 3 ter. Et l'instrument dédoublonnait par la clé dont il testait l'unicité

Deux mutations ont été passées au cliquet élargi. « Un budget hors table sous la
seconde » l'a fait rougir. « Un budget hors table qui reprend le préfixe d'un
budget de la table » **est passée VERTE** : le relevé était une `Map` clé par
`keyPrefix`, donc la collision **écrasait** l'entrée qu'elle devait révéler, et
le survivant appartenait au fichier que le filtre excluait.

> **Un instrument qui NORMALISE la propriété qu'il mesure ne la mesure plus.**
> Le relevé est devenu une LISTE dédoublonnée par SITE (fichier + préfixe), et
> le témoin compare les préfixes entre eux au lieu de les comparer à la table.

Deux fois dans le même cycle, donc, le défaut était dans le témoin et non dans le
code — et les deux fois il se présentait en VERT. C'est l'argument le plus
concret pour la mutation systématique : elle est le seul instrument qui interroge
l'instrument.

### 3 quater. L'AUDIT ADVERSARIAL a trouvé le défaut que tout le lot avait manqué

Verdict **BLOQUANT**, confirmé par moi sous vrai `redis-server` avant toute
correction. `RedisStore.increment` posait sa durée de vie sur
`count === amount || ttl === -1` : la première moitié est FAUSSE dès qu'un rendu
existe, puisque `decrement` ramène le compte à zéro en gardant la durée de vie.

| effet | mesure |
|---|---|
| `pexpire` **RALLONGEAIT** la fenêtre | 58 797 → 60 000 ms |
| `resetAt` calculé sur l'**ANCIEN** `ttl` | identité `…342`, réelle `…343` |

Donc `giveBack` trouvait l'identité périmée et **se taisait** : le jeton d'un
rejeu était perdu sur le chemin **NOMINAL** de #21945.

**Trois raisons de l'avoir manqué, et aucune n'est de l'inattention :**

1. mon cliquet gelait `windowMs >= 1000` — une précondition **juste et
   insuffisante**. Elle compare deux fenêtres VIVANTES entre elles ; le défaut
   était entre une fenêtre et **son propre nom** ;
2. mes deux suites unitaires tournent sur le magasin **MÉMOIRE**, qui n'effleure
   pas l'échéance d'une entrée vivante ;
3. mes témoins inter-instances ne descendaient **jamais le compte à zéro** — la
   seule combinaison non exercée était celle que les clients prescrivent.

Et le double de `rate-limiter.test.ts` entretenait la fiction : il créait une clé
neuve **déjà pourvue** d'une échéance, si bien que `pttl` ne rendait jamais `-1`.
**Soixante-douze témoins verts** au-dessus d'un `INCR` qui, dans le vrai Redis,
ne pose aucune durée de vie.

> **Un invariant vérifié sur deux fenêtres VIVANTES ne dit rien d'une identité
> qui ne décrit pas la fenêtre qu'on vient d'armer.** Et un double qui modélise
> un collaborateur plus serviable qu'il n'est rend le défaut invisible à toute
> une suite.

L'audit a aussi prouvé le trou **intra-fichier** du cliquet élargi (§ 3 ter) :
dédoublonner par `fichier + préfixe` fermait la collision ENTRE fichiers et
laissait ouverte celle d'un MÊME fichier — 8 témoins sur 8 verts sous un second
`socket:post:room`. *La corriger à un niveau ne la corrige pas au niveau du
dessous.* Le dédoublonnage est désormais par POSITION.

### 4. Et un défaut de mon propre portage, trouvé par un témoin hérité

Sur une clé absente, le magasin répond `{ count: 0, resetAt: now }` pour dire
« rien ici », pas « une fenêtre qui se termine à l'instant ». Prise au pied de la
lettre, cette réponse faisait rendre un `resetIn` de 721 ms là où l'appelant
attend la fenêtre entière. **Le discriminant honnête est le compte** : aucune
fenêtre vivante n'a un compte nul, un débit créant toujours sa fenêtre avec au
moins un jeton. Trouvé par un témoin de 2024 qui assertait `resetIn === windowMs`
pour un utilisateur inconnu — *un témoin de valeur sur un cas dégénéré vaut un
témoin de contrat*.

## Preuve

| gate | verdict |
|---|---|
| `tsc --noEmit` (passerelle) | **0 erreur** |
| `socket-rate-limiter-cross-instance-21946` (vrai Redis) | **6/6** |
| `socket-rate-limiter-window-identity-21946` | **4/4** |
| les deux suites unitaires du limiteur | **25/25** et **29/29** |
| `message-send-budget` + `reaction-budget` + cliquet de double #22029 | **29/29** |
| suite ENTIÈRE de la passerelle | voir le commentaire de clôture de l'issue |
| `socket-rate-limiter-window-identity-21946` élargi au BALAYAGE du source | **8/8** (55 budgets relevés, 8 hors table) |
| mutations (5 écrites, 3 rougissent, 2 instructives) | § « ce que le cycle a appris » |

## Suivis ouverts

**Six issues ouvertes par l'audit adversarial de ce lot** — aucune bloquante, les
deux bloquantes ayant été corrigées dans le lot lui-même :

| issue | ce qu'elle porte |
|---|---|
| **#22183** | un débit qui protège la BASE ne doit pas fail-open (corrélation de panne : un incident Redis devient un incident Mongo, et la forme juste existe déjà — `CacheStore.replayMemoryIntoRedis`) |
| **#22184** | les clés `ratelimit:*` sont ÉVICTABLES en production (`volatile-lru`) : un budget peut repartir à zéro en silence |
| **#22185** | `MemoryStore` n'est pas borné, et son éviction est un balayage O(n) **sur le chemin de la requête** |
| **#22186** | les trois clés de débit composées par concaténation n'ont pas de préfixe de longueur (piège armé, forme déjà fermée par #21078) |
| **#22187** | le coût par événement du portage n'est pas mesuré (dimension 2 : « une lenteur est un BUG ») |
| **#22188** | un harnais construit un limiteur sans réarmer le magasin du processus — vert par l'ORDRE de sa suite |

- **#22130** — les 118 doubles partiels des quatre autres modules de constantes.
- **#22168** — le rouge de `Playwright tranche 2` sur `dev` (web, tracé, hors lot).
- **La course de frontière du rendu** : `peek` puis `release` sont deux
  allers-retours ; la fermer demanderait un script Lua pour ce seul rendu. Écrite
  dans la décision et dans le code, assumée, non suivie.
- **`count` est RECONSTITUÉ** depuis `remaining`, borné à zéro par le magasin :
  au-dessus du plafond il vaut `maxRequests`. Le seul lecteur du dépôt en lit
  `resetIn`. Écrit sur place.
- **La divergence de clé** entre `ReactionHandler` (`userId` résolu) et
  `AttachmentReactionHandler` (`userIdOrToken`) : antérieure, intacte.
- **`LOCATION_LIVE_STOP` est idempotent sans le savoir** (cycle 238) : inchangé.
- **#22060**, **#21993**, **#21661**, **#21721**, **#21625 point 2**, **#21683** —
  hérités des cycles 232-239, intacts.
