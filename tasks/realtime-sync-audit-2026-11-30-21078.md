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

### Et la borne de taille qui disparaît n'est pas une dette neuve

`MAX_MENTION_MAP_ENTRIES` (10 000) part avec la carte. Sous Redis, la fenêtre
s'efface par sa durée de vie et il n'y a rien à borner. Sous le repli MÉMOIRE,
`MemoryStore` n'a pas de borne de taille — seulement l'expiration — mais c'est
**déjà le repli de tous les limiteurs du dépôt** (global, login, inscription,
réinitialisation…), donc le comportement accepté du paquet et non un risque
introduit ici. Rien à corriger ; noté pour que le prochain lot ne le découvre
pas comme une surprise.

## Preuve

| garde | verdict |
|---|---|
| les cinq témoins du défaut, joués contre `origin/dev` | **ROUGES** les cinq (« Expected: 0, Received: 1 » — la sixième mention CRÉÉE par la seconde instance), verts après |
| mutation de contrôle : retirer le cache de seau | resté VERT, et c'est juste — le partage vient de Redis, pas de l'objet ; la sensibilité du témoin porte bien sur le portage |
| mutation : la question CONSOMME (`peek` → `consume`) | **2 témoins ROUGES** — la question pure, et le plafond retombé à 2 (l'arithmétique de #17073) |
| les 113 suites de notification (`services/notifications`, `unit/services/notifications`, `NotificationService.*`, `notifications-{integration,performance,security}`, `SocialNotifications`) | 113 suites / 1 727 témoins verts |
| `tsc --noEmit` passerelle | 0 erreur |

Branche partie de `origin/dev` à `0b0e5f0fa` et le contenant.
