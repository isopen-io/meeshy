# 2026-11-30 — « 5 par minute et par paire » valait 5·N : le budget de notification passe à la grappe (#21078)

**Date** : 2026-11-30 · **Branche** : `claude/exciting-planck-2fmaet` · **Issue** : #21078

Suivi direct du cycle du 2026-11-30 (#21033), qui avait instruit cette dette en
livrant le retrait du faux plafond de mentions, sans la corriger.

## La mesure, refaite — et la première affirmation de l'issue est fausse

Le cycle précédent s'est clos sur la leçon qu'une mesure recopiée dans un corps
d'issue est une AFFIRMATION. Elle a été appliquée à l'issue que ce même cycle
avait écrite :

| affirmation de #21078 | mesuré sur `dev` à `0b0e5f0fa` |
|---|---|
| `recentMentions` est une `Map` d'instance, plafond par processus | **vrai** |
| éviction par ordre d'INSERTION, pas d'ancienneté | **vrai** |
| « consommé par un SEUL site depuis #17073 » | **faux** : **trois** sites consomment (`NotificationService:1776`, `fanout/post-mention.ts:115`, `fanout/comment-mention.ts:118`), plus un qui pose la question pure (`:1916`) |

La troisième n'est pas un détail de comptage : elle décide du périmètre du
portage. « Un site » se change en place ; trois sites passent par un contrat
partagé (`fanout/dependencies.ts`), et c'est lui qui devient asynchrone.

## La JUMELLE, que l'issue ne nommait pas

`recentReactions` vit **douze lignes sous** `recentMentions`, dans la même
classe : même structure, même plafond de 5/minute/paire, même éviction par
ordre d'insertion, même absence de Redis. Elle porte **trois** sites de
consommation de plus (`NotificationService:1990`, `builders/social-engagement.ts:55`
et `:537`).

> La loi du dépôt — *« Cette entité a-t-elle une JUMELLE ? À poser au moment où
> l'on corrige, pas des cycles plus tard »* — a trouvé ici sa forme la moins
> coûteuse à vérifier et la plus facile à manquer : la jumelle n'est ni dans une
> autre table, ni dans un autre fichier, elle est dans le champ voisin. Elle
> n'apparaît pas en cherchant « qui consomme le budget de mention ? ».

Les deux sont portées par le même lot et le même module, avec un seau chacune :
saturer les mentions d'une paire ne ferme pas ses réactions.

## Le défaut, et ce qu'il coûtait

| # | ce qui se passait | conséquence |
|---|---|---|
| 1 | la fenêtre vit en mémoire de processus | avec N passerelles, une paire obtient **5·N** notifications par minute, et rien dans le code ne dit N |
| 1 bis | `getSharedNotificationService() ?? new NotificationService(prisma)` | le défaut est **DOUBLE dans un seul processus** : chaque instance de repli a son seau neuf, et **quatre sites de production** empruntent ce repli |
| 2 | redémarrage | un déploiement est une fenêtre où le plafond **n'existe pas** |
| 3 | `MAX_MENTION_MAP_ENTRIES` évince la **première clé insérée** | un expéditeur qui fait entrer assez de paires nouvelles **rend son budget à son propre seau saturé** |

Le point 1 bis n'était pas dans l'issue : il se voit en cherchant qui
CONSTRUIT le service, pas qui lit le compteur.

## Un témoin gelait le point 3, sous un nom qui disait autre chose

`NotificationService.uncovered-paths.test.ts` portait :

```ts
it('should evict oldest entry when MAX_MENTION_MAP_ENTRIES exceeded')
  → expect(recentMentions.has(firstKey)).toBe(false)
```

`firstKey` est `recentMentions.keys().next().value` — la première clé **insérée**.
Le témoin assertait donc, et protégeait, exactement le contournement décrit au
point 3 ; une entrée insérée tôt et rafraîchie à l'instant en était la première
victime.

> **Un témoin peut geler un défaut, et son NOM est ce qui le rend invisible.**
> « oldest » se relit comme une politique d'ancienneté ; ce qui était écrit sous
> ce nom était un ordre d'insertion. Devant un témoin qui garde une politique
> d'éviction, lire l'assertion, jamais le titre.

Il est remplacé par le témoin de la propriété qui SURVIT au portage : saturer une
paire puis faire entrer 200 autres paires ne rouvre pas la première.

## La réparation

`services/notifications/pair-notification-budget.ts` porte la loi — sur Redis,
comme les deux autres budgets du dépôt (`contact-identifier-budget.ts`,
`community-addition-budget.ts`), avec l'hôte posé au montage de Socket.IO,
du même geste et au même endroit que celui des ajouts en communauté (#20740),
parce que `NotificationService` n'est servi par aucune route Fastify.

**Le point 3 disparaît par CONSTRUCTION** : une fenêtre Redis s'efface par sa
durée de vie, aucune clé n'en chasse une autre. Il n'y a plus de politique
d'éviction à avoir raison.

### La QUESTION reste pure, et c'est vérifié

La propriété payée par #17073 — *« un prédicat qui répond "peut-on ?" ne doit pas
écrire »* — exigeait un vrai read-only. `consume(key, 0)` n'en est pas un :

```
INCRBY key 0   sur une clé absente  ⇒  la CRÉE à zéro
                                   ⇒  RedisStore lui pose alors une fenêtre
```

Une question qui ouvre une fenêtre n'est pas une question. D'où `RateLimiter.peek`
(et `peek` sur les deux magasins), qui ne touche ni le compte ni la durée de vie.

Et le discriminant de la question est `remaining`, **pas** `retryAfter` :
ce dernier ne se pose qu'AU-DESSUS du plafond (`count > max`), donc une lecture
faite sur un seau exactement plein (`count === max`) aurait répondu « ça passe »
là où le débit refuse. Deux verdicts contradictoires sur le même état auraient
rendu le filtre de l'éventail inopérant.

### Ce que garder la question pure COÛTE, et pourquoi on le paie

Il faut le dire, parce que le bilan a changé de signe avec le portage. En
mémoire, la question était gratuite. Sur Redis, le filtre de l'éventail paie un
aller-retour par candidat, et le créateur un second pour le débit :

| cas | avant (mémoire) | après (Redis) |
|---|---|---|
| destinataire SOUS le plafond | 0 | **2** allers-retours (question + débit) |
| destinataire AU plafond | 0 | 1 (question ; le créateur n'est pas appelé) |

Le filtre n'est donc plus une économie dans le cas nominal — il le double. Ce
qui le justifie quand même :

1. **Le court-circuit qu'il garde n'est pas de même nature que son coût.**
   `eligibleUserIds.length === 0` évite `loadMessagePrismSource`, une requête
   PRISMA. Échanger un aller-retour Redis contre une requête Mongo évitée est
   favorable, et c'est le cas qui se produit sous une attaque par volume —
   exactement celui où le plafond sert.
2. **C'est la propriété que #17073 a payée**, et le portage ne doit pas la
   dépenser en passant : un prédicat qui répond « peut-on ? » ne doit pas
   écrire, sans quoi le prochain appelant qui l'interroge transforme le coût
   d'une question en réponse fausse.

Les questions partent en parallèle (`Promise.all`) et non en file : ce sont des
lectures d'une clé, pas les requêtes Prisma que `NOTIFICATION_FANOUT_CONCURRENCY`
borne depuis #17081 — le réservoir reste sur la création, là où il a été mesuré.

### Redis absent ou en panne : fail-open

`consume` et `peek` rendent `null`, le geste passe, et rien n'a été compté donc
rien n'est à rendre. C'est l'arbitrage des deux autres budgets : un débit est une
borne d'ABUS, pas une garde d'autorisation — les refus d'accès (sourdine,
blocage, appartenance, protection du contenu) restent en amont.

## Ce que le portage a coûté aux témoins, et pourquoi c'est la bonne facture

Un champ d'instance se renouvelle avec son objet ; une ressource de PROCESSUS
non. **Douze suites** ont rougi pour cette seule raison et ont reçu un
réarmement explicite (`resetPairNotificationBudgets()`), et deux d'entre elles
ont gagné au change :

- `fanout-delegation.test.ts` saturait le budget en écrivant la `Map` privée par
  un `as unknown as { recentMentions: … }` ; il le sature maintenant par la loi,
  et n'affirme plus rien sur la forme du compteur ;
- `uncovered-paths.test.ts` a perdu trois témoins d'implémentation (dont celui
  qui gelait le défaut) pour deux témoins de propriété.

**Et dix-neuf suites ont rougi pour une raison qui n'a rien à voir avec le
budget** : importer `rate-limiter.ts` depuis `NotificationService` a suffi à les
casser à l'IMPORT, parce que ce module construit son journal au chargement
(`enhancedLogger.child(…)`) et que leurs doubles de `logger-enhanced` sont des
REMPLACEMENTS partiels, listant deux loggers sur les quatre.

C'est, à la lettre, le piège que le `CLAUDE.md` du paquet décrit (« un double
PARTIEL perd en silence tout ce que le module GAGNE ») — ici il ne cache rien,
il casse bruyamment — et le remède y était déjà écrit : **prolonger
(`jest.requireActual` + surcharge ciblée) plutôt que remplacer**. C'est ce qui a
été appliqué. Le module de budget charge en outre son limiteur au premier débit
et non à l'import, pour ne pas imposer cette chaîne à qui ne débite rien.

> **Un lot qui fait importer un module partagé par un module très importé hérite
> de tous les doubles partiels de ses importateurs.** La pile accuse alors le
> module importé, jamais le double fautif — `rate-limiter.ts:23` pour un défaut
> qui vit dans le `jest.mock` du témoin.

## Le double du lot était incomplet, et il rendait un témoin VACUEUX

Trouvé en relisant le lot contre son propre diff, pas par un rouge.
`FakeRedisCounter` implémentait les commandes de `increment` (`pipeline`,
`incr`/`incrby`, `pttl`, `pexpire`) — **pas celles de `peek`** (`get`, `pttl`
hors pipeline), que le lot venait d'ajouter. Conséquence :

```
peek → redis.get n'existe pas → LÈVE → consume/peek rendent null → fail-open
```

Les cinq témoins étaient VERTS, et le plafond l'était pour la bonne raison (le
débit, lui, fonctionnait). Mais **le témoin « la question ne consomme pas »
passait parce que la question ne se POSAIT pas** : le filtre laissait tout
passer, et seul le créateur écrivait — exactement l'assertion attendue, obtenue
par une panne.

> **Un double incomplet ne rend pas un témoin faux, il le rend VACUEUX** — et le
> repli FAIL-OPEN du module est précisément ce qui transforme sa lacune en vert.
> Une garde qui échoue en laissant passer rend ses témoins complices de son
> double : la question à poser à tout témoin posé sur une unité fail-open est
> **« si le magasin n'était pas joignable du tout, ce témoin tomberait-il ? »**.

Le double complété, la mutation qui NOMME la propriété la fait bien tomber : en
remplaçant `peek` par `consume` dans la question, deux témoins rougissent — celui
de la question pure, et celui du plafond, dont le budget réel retombe à 2. C'est
l'arithmétique de #17073, reproduite.

## Deux rouges de la suite complète, et ce qu'ils sont

**`journal-one-file-per-entry-guard` — à moi, et réparé.** Les deux leçons du lot
partaient de `# ` avec des sous-titres `## ` ; le cliquet exige `## ` en première
ligne et UN seul titre de ce niveau. C'est un cliquet qui a fait son travail sur
le lot qui l'a déclenché.

**`notifications-performance` « Ne conserve pas les notifications en mémoire » —
une mesure sensible à la CHARGE, pas une régression.** 88,6 Mo de delta de tas
sous la suite complète (3 workers, plus un agent d'audit lançant jest en
parallèle), **6,0 Mo** en jouant la suite seule. Le lot RETIRE deux `Map` et
n'ajoute, dans le repli mémoire, qu'une entrée `{count, resetAt}` par paire —
quelques dizaines de kilo-octets pour les mille notifications du témoin.

> Un témoin qui mesure un delta de tas mesure aussi l'ordonnanceur du GC. Avant
> de lui attribuer une cause, le rejouer SEUL — et c'est la même règle que pour
> un rouge d'artefact : la question est « qu'est-ce que mon environnement ajoute
> à la mesure ? ».

### La borne de taille qui disparaît, et la version HONNÊTE de ce paragraphe

Ce paragraphe disait d'abord : « `MemoryStore` sans borne est déjà le repli de
tous les limiteurs du dépôt, donc rien à corriger ». **L'audit adversarial l'a
mesuré trop indulgent, et il avait raison** :

`MAX_MENTION_MAP_ENTRIES` (10 000) part avec la carte. Sous Redis, la fenêtre
s'efface par sa durée de vie et il n'y a rien à borner — ce point tient. Mais la
comparaison avec les autres limiteurs est fausse sur ce qui compte : ils
clavètent sur un COMPTE ou une IP, donc leur espace de clés est borné par la
population ; celui-ci clavète sur une PAIRE, donc **quadratiquement**. Et
`MemoryStore.increment` appelle `cleanup()` — un parcours de TOUTE la carte — à
chaque clé neuve. Mesuré par l'audit, sur le repli mémoire :

```
20 000 paires distinctes : 1 858 ms de travail SYNCHRONE
la première paire garde sa fenêtre (aucune éviction)
⇒ coût d'insertion QUADRATIQUE, ~7,4 s projetés pour 40 000 paires
```

Sans portée en production — Redis est posé, et sur une panne `consume` rend
`null` sans toucher le magasin mémoire — mais c'est le chemin que le lot nomme
lui-même comme son repli, et le dire « déjà accepté » escamotait un changement
d'espace de clés.

> **Comparer son repli à celui du voisin exige de comparer les CLÉS, pas les
> magasins.** Le magasin était bien le même ; ce qui change est ce qu'on y met.

## Ce que l'audit adversarial a trouvé, et que le lot affirmait

Deux constats BLOQUANTS, tous deux de la même famille — le lot **affirmait** des
choses qui n'étaient pas vraies — et c'est la forme que ce dépôt a déjà payée
plusieurs fois.

### 1. La fenêtre est FIXE là où elle était GLISSANTE, et rien ne le disait

Les `Map` retirées gardaient un horodatage par jeton et refiltraient
`ts > now - 60_000` : une vraie fenêtre glissante. Le magasin du dépôt pose la
durée de vie une fois et ne la repousse pas. Le lot n'a pas qualifié la fenêtre,
le `CLAUDE.md` non plus, le journal énumérait trois conséquences du portage sans
celle-ci — et `utils/rate-limiter.ts` annonçait en tête, depuis l'origine,
« Sliding window algorithm », faux des DEUX magasins.

**Et l'exemple de l'audit était lui-même imprécis**, ce qui montre que la
propriété est piégeuse : « 5 jetons à t0 puis 5 à t0 + 60 001 ms » est accepté
sous les deux sémantiques, puisque les cinq premiers sont sortis de la fenêtre
glissante aussi. Le discriminant est le jeton pris TARD — c'est lui, et lui
seul, qui appartient encore à la fenêtre glissante suivante. La conséquence
d'abus réelle est donc : consommer son quota à la FIN d'une fenêtre puis au
DÉBUT de la suivante donne 2× le plafond dans un intervalle bien plus court que
la minute.

Le choix est ASSUMÉ (la correction de grappe vaut incomparablement plus, et le
dépôt a UN magasin de débit pour ses vingt limiteurs), désormais écrit aux trois
endroits, et GELÉ par un témoin.

### 2. « Le discriminant est `remaining`, pas `retryAfter` — et c'est vérifié » ne l'était pas

Le lot écrivait cette phrase, en majuscules, dans deux doc-comments. L'audit a
muté `remaining` en `retryAfter` et joué **1 842 témoins sur 127 suites : tout
vert.**

La raison est exactement celle que le dépôt écrit ailleurs — un témoin de RANG
s'écrit sur un rang AUTRE que le premier, et il n'y avait aucun témoin au seul
rang qui sépare les deux lectures (`count === max`). Pire, à ce rang le défaut
est invisible de l'EXTÉRIEUR : sous `retryAfter` la question répond « ça passe »,
le lot appelle le créateur, qui débite puis refuse — le lot rend `0` dans les
deux cas. **Le défaut ne se voit que sur le COMPTEUR.**

> **Une affirmation accompagnée de « et c'est vérifié » est la plus coûteuse de
> toutes** : elle dispense le prochain lecteur de chercher le témoin. Avant
> d'écrire ces trois mots, muter la propriété et regarder ce qui tombe.

Le témoin manquant est posé, assert sur le compteur, et il tombe sous la
mutation.

### Non bloquants, traités dans le même lot

| constat | réparation |
|---|---|
| `seau()` pouvait LEVER (le `require` paresseux charge un module qui construit son journal), donc l'échec devenait une promesse rejetée et non le `null` fail-open ANNONCÉ | `try/catch` autour de la construction, les deux fonctions exportées encaissent le `null` |
| un hôte Redis NUL était accepté en SILENCE, la prémisse du lot disparaissant sans une ligne de journal | `logger.warn`, et `logger.error` en production |
| `friend_content_reaction` est une QUATRIÈME famille de réaction, hors de ce seau (elle a le sien) — l'énumération du `CLAUDE.md` ne la couvrait pas | la phrase est ajoutée, avec un renvoi à la leçon 261 |
| `RATE_LIMIT_DISABLED` annule désormais cet anti-spam, que les `Map` ignoraient | écrit dans le `CLAUDE.md` |
| deux scories dans le témoin de clé (`const service` jamais lu, `void service`) | retirées |

### Et une faute de MON témoin, trouvée en voulant le faire tomber

Le premier témoin de fenêtre fixe que j'ai écrit reproduisait l'exemple de
l'audit (5 à t0, frontière nue). **Il ne tombait pas sous la mutation qui rend la
fenêtre glissante** — parce qu'à cette frontière les deux sémantiques
s'accordent. Un témoin qui ne distingue pas ce qu'il prétend geler est une
décoration, même quand la propriété qu'il nomme est vraie. Réécrit sur le vrai
discriminant (quatre jetons tôt, un tard), il tombe.

Il a aussi fallu VIRTUALISER l'horloge du faux Redis : ancrée sur `Date.now()` à
chaque saut, les quelques millisecondes réelles écoulées s'ajoutaient au saut
demandé et faisaient franchir la frontière à `avancer(59_999)`. **Un témoin posé
au millième près d'une frontière ne peut pas partager son horloge avec le monde
réel.**

### Ce que l'audit n'a PAS pu vérifier — à ne pas lire comme vert

Un vrai Redis (toutes ses mesures passent par le double), la concurrence réelle
sur un Redis partagé (la fenêtre TOCTOU entre la question et le débit, et la
course `INCR`/`PEXPIRE`, sont déduites en lisant), et la suite complète de la
passerelle — il en a joué ~340 suites / ~5 900 témoins.

## Le tri des rouges de la suite complète, et pourquoi il a fallu le refaire

Deux passages de la suite ENTIÈRE ont rendu **des ensembles de rouges
différents** sur un arbre quasi identique — 11 d'abord, 14 ensuite. C'est le
signe à lire : un ensemble qui varie ne décrit pas le dépôt, il décrit la
machine. Le tri final, chaque ligne vérifiée :

| famille | nombre | verdict |
|---|---|---|
| `heif-convert` / `avifenc` / `jpegtran` absents du conteneur | 6 | ENVIRONNEMENT, documenté au `CLAUDE.md` racine |
| `tsc-never-loaded-tests-ratchet` | 1 | ENVIRONNEMENT — **tué par l'OOM** (exit 137) : il demande un tas de 8 Go. Son propre garde-fou (« une commande cassée rendrait zéro erreur et passerait au vert ») a bien attrapé sa mesure vide plutôt que de verdir |
| `claude-md-paths-exist-guard` | 1 | **À MOI**, et réparé : la quatrième famille de réaction était citée `fanout/activity-relay.ts`, un chemin relatif au dossier des notifications, là où le cliquet résout depuis `src/` |
| `conversation-list-participant-decor`, `relation-settings-withdraw`, `EmailService`, `tus-handler-renditions`, `tus-handler-transcription`, `sibling-channels-history-floor` | 6 | CONTENTION — **les six passent, jouées seules** (114 témoins verts). `tus-handler-renditions` met 7 s seule contre un dépassement à 20 s sous charge : un agent d'audit lançait jest en parallèle |

> **Un rouge de suite complète se trie en trois tas, pas en deux** : ce que le
> lot casse, ce que l'environnement ne fournit pas, et ce que la CHARGE fabrique.
> Le troisième tas se reconnaît à une seule chose — il ne se reproduit pas sur
> une machine au repos — et le confondre avec le premier envoie corriger du code
> sain, tandis que le confondre avec le second laisse passer un vrai défaut.

## Preuve

| garde | verdict |
|---|---|
| les cinq témoins du défaut, joués contre `origin/dev` | **ROUGES** les cinq (« Expected: 0, Received: 1 » — la sixième mention CRÉÉE par la seconde instance), verts après |
| mutation de contrôle : retirer le cache de seau | resté VERT, et c'est juste — le partage vient de Redis, pas de l'objet ; la sensibilité du témoin porte bien sur le portage |
| mutation : la question CONSOMME (`peek` → `consume`) | **2 témoins ROUGES** — la question pure, et le plafond retombé à 2 (l'arithmétique de #17073) |
| les 113 suites de notification (`services/notifications`, `unit/services/notifications`, `NotificationService.*`, `notifications-{integration,performance,security}`, `SocialNotifications`) | 113 suites / 1 727 témoins verts |
| `tsc --noEmit` passerelle | 0 erreur |

Branche partie de `origin/dev` à `0b0e5f0fa` et le contenant.
