# Cycle 241 — Un double se juge contre le PORT que son appelant déclare, et la prescription de l'issue aurait dégradé onze harnais justes (#22161)

**Date** : 2026-12-06 · **Branche** : `claude/limiteur-port-etroit-22161` ·
**Issue** : #22161 · **Instruit par** : #22029 (le cliquet aîné), #21946 et
#21945 (les deux lots qui ont fait tomber sa limite), cycle 240

## Comment ce cycle a choisi son lot

Cinquième fois de suite que la routine n'a pas eu à chercher : le cycle 240 avait
OUVERT #22161 en livrant #21946, et l'avait nommément désignée dans ses suivis.
La règle de reprise a donc fonctionné comme prévu.

**Et pour la deuxième fois de suite, le premier travail du cycle a été de
vérifier ce que l'issue AFFIRMAIT.** Le cycle 240 avait trouvé un bandeau
« ⚠️ plus gros qu'il n'en a l'air » dont les deux clauses étaient périmées ; ici
c'est la PRÉMISSE entière qui est tombée.

### Le terrain

| relevé | mesuré |
|---|---|
| PR ouvertes touchant `gateway/src/{utils,socketio}` | **une** — #22209 (`utils/rate-limiter.ts`, le limiteur REST, pas le socket) ; #22179 est le doublon DIRTY de #21946, superseded par la fusion du cycle 240 |
| branche existante pour #22161 ou #22130 | **aucune** (`git ls-remote`) |
| corollaire d'asymétrie (#5243) | rien à trancher : aucun des trois fichiers de production touchés n'est écrit par une branche vivante |
| `dev-verte.mjs` | ROUGE, verdict vieux de 134 min, 33 commits depuis — **les quatre mêmes jobs que le cycle 240 a épuisés job par job** (tranche de couverture annulée, sa projection, `Tests · web` confié à un diagnostic séparé, tranche 2 Playwright hors terrain) |
| binaires de la CI absents du conteneur | `heif-convert`, `avifenc`, `jpegtran` — les six suites documentées rougiront, et ce n'est pas ce lot |

## Ce que l'issue affirmait, et ce que la mesure a rendu

#22161 relevait douze suites passant, dans un objet de dépendances :

```ts
rateLimiter: { checkLimit: async () => true },
```

et concluait : « **deux méthodes sur sept, les cinq autres `undefined`** ». Son
plan : convertir les onze sites restants à `limiterInstanceDouble`.

**Onze des douze ne doublent pas `SocketRateLimiter`.** Ils doublent un port que
la production DÉCLARE, et contre ce contrat le double est COMPLET :

| production | port déclaré | sites | verdict du double |
|---|---|---|---|
| les dix surfaces d'appel | `Pick<SocketRateLimiter, 'checkLimit'>` | `call-preview-events` ×2, `call-recording-events`, `call-controls`, `call-control-gate`, `call-invite-events` ×2, `call-live-frame-events`, `call-reaction-events`, `call-moderation-events` | **complet** |
| la capture | `CaptureRateLimiter` — UNE méthode | `contentCaptureNotices`, `ContentCaptureHandler` | **complet** |
| les deux budgets | `MessageSendBudgetLimiter` / `ReactionBudgetLimiter` — `spend` + `giveBack` | `message-send-budget`, `reaction-budget` | **complet** |
| `call-client-reports` | la classe ENTIÈRE | converti par #21946 | partiel, à raison |

Et `tsc` le prouvait déjà : **aucun de ces onze sites ne porte de cast**, donc le
compilateur les a tous acceptés contre leur contrat réel (mesuré : zéro
occurrence de `(rateLimiter|limiter):.*as (never|any|unknown)` dans tout
`gateway/src`).

> **Un port étroit n'est pas une occasion de perdre ce que le module gagne :
> c'est ce qui rend la perte IMPOSSIBLE.** Le chemin de production ne peut rien
> appeler d'autre, donc le double n'a rien d'autre à fournir. La question à poser
> à un double n'est pas « couvre-t-il la classe ? » mais **« couvre-t-il le port
> que son appelant DÉCLARE ? »**.

**Exécuter le plan de l'issue aurait élargi onze doubles au-delà de ce que leur
production peut toucher** — soit l'interdit que #22029 avait lui-même écrit,
appliqué à l'envers : « un double complet n'est pas neutre : il REMPLACE ce que
la suite observait ». Onze harnais justes auraient été dégradés par la
prescription d'une issue instruite, dans un lot dont le titre promettait de les
réparer.

### Pourquoi l'issue s'est trompée, et c'est la partie réutilisable

Elle a cherché la perte **là où elle avait été trouvée la fois précédente**. Sa
propre phrase d'explication le dit sans le savoir — « leur chemin de production
appelle `rateLimiter.checkLimit` EN DIRECT **au lieu de** passer par
`checkSocketRateLimit` » — ce qui range un fait de TYPE sous un accident
d'implémentation. Ce n'est pas un accident : c'est un contrat, et il tient seul.

Les deux questions (« couvre-t-il la classe ? » / « couvre-t-il le port ? »)
rendent le MÊME verdict quand la production déclare la classe — c'est-à-dire
exactement dans le cas où le relevé de #22029 avait été fait. Un témoin de
discrimination ne peut donc pas se poser là où les deux coïncident, et c'est la
forme exacte de la règle du dépôt : *un témoin de RANG s'écrit sur un rang AUTRE
que le premier*.

## Le défaut qui subsiste, et sa racine n'était pas un champ

Le piège que l'issue décrit est réel. Il vit dans la DÉCLARATION :

- tant qu'un champ nomme le port qu'il emploie, un double incomplet **ne compile
  pas** ;
- dès qu'un champ déclare la surface COMPLÈTE, `tsc` exige sept méthodes et la
  seule façon d'y passer un double partiel est un **CAST** — que les suites
  d'appel posent déjà librement sur leurs autres dépendances (`io: {} as never`,
  `prisma … as unknown as PrismaClient`).

Trois sites du dépôt étaient dans ce cas, et **le plus large n'était pas un
champ** : c'était le PARAMÈTRE de `checkSocketRateLimit`
(`utils/socket-rate-limiter.ts:702`), qui déclarait `SocketRateLimiter` entier
pour n'appeler que `rateLimiter.spend` (une ligne, depuis #21945) — et qui
forçait ses deux relais de PASSAGE à la déclarer aussi :

| site | ce qu'il fait du limiteur | déclarait |
|---|---|---|
| `utils/socket-rate-limiter.ts:702` | `rateLimiter.spend(userId, config)`, rien d'autre | `SocketRateLimiter` |
| `socketio/call-media-toggle.ts:21` | le remet à `checkSocketRateLimit`, rien d'autre | `SocketRateLimiter` |
| `socketio/call-client-reports.ts:67` | idem, sur cinq gestionnaires | `ReturnType<typeof getSocketRateLimiter>` |

Les trois sont narrowés à `Pick<SocketRateLimiter, 'spend'>`. **Aucun champ de
dépendance du dépôt ne déclare plus que ce qu'il emploie**, donc un double
partiel ne compile plus, et le seul contournement restant est refusé par le
cliquet.

Note de dégradation : `CallEventsHandler` passe `this.rateLimiter` (l'instance
COMPLÈTE) aux seize sites du helper — assignable au port, inchangé. Et
`call-client-reports` garde son `limiterInstanceDouble` de #21946 : un double
complet reste valide contre un port étroit, c'est l'inverse qui ne l'est pas.

## Le cliquet : deux moitiés, dont aucune ne subsume l'autre

`__tests__/security/socket-limiter-dependency-port-ratchet.test.ts`, adossé à
`__tests__/helpers/socket-limiter-dependency-port-sweep.ts` :

| moitié | ce qu'elle refuse | pourquoi l'autre ne la couvre pas |
|---|---|---|
| **aucun champ sur la surface complète** (inventaire VIDE) | un champ redéclaré `SocketRateLimiter` | sans elle, le double partiel redevient compilable, et aucun cast n'est nécessaire |
| **aucun cast sur un champ de limiteur** | `rateLimiter: { … } as never` | sans elle, la première se contourne en une ligne |

La seconde est à ZÉRO aujourd'hui : **elle garde une PORTE, pas un bug**, et son
doc-comment l'écrit — doctrine du cycle 84, « poser le témoin qui forcera la
prochaine personne à voir ce qu'elle ouvre ».

Le balayage **PUBLIE** en `indécidable` tout type qu'il ne sait pas résoudre
(un alias hors de l'arbre, un `Pick` sans littéral) — jamais `complet` :
deviner vers le verdict grave fabriquerait des faux rouges, et deviner dans
l'autre sens des faux verts.

### Les deux ROUGES sont prouvés, et la borne de non-vacuité passe avant

- inventaire : sur la tête, les trois sites nommés sortent — c'est l'état RED du
  lot, mesuré avant la première correction ;
- cast : un `as never` posé sur `call-controls-wiring.test.ts` fait tomber la
  seconde moitié, qui nomme le fichier ; restauré, elle repasse ;
- trois témoins de non-vacuité passent AVANT les deux règles : le balayage VOIT
  les ports (≥ 10, dont `call-recording-events`), les DISTINGUE (cinq classements
  épinglés, dont `indécidable`), et lit les membres d'un corps au premier niveau
  d'accolade.

## Le piège payé en chemin : mon balayage a reproduit l'angle mort qu'il corrigeait

La première rédaction du balayage cherchait des champs `readonly x: T;` — un
terminateur point-virgule. **Le site le plus large du dépôt finit par une
virgule**, dans une liste de paramètres : il était absent de mon relevé comme il
était absent de celui de l'issue, pour la même raison de FORME. Le discriminant
juste est la VALEUR — un type commence par une majuscule ou par un constructeur
de type, une valeur relayée est camelCase ou pointée — jamais la ponctuation.

> **Écrire une règle ne l'applique pas au lot qui l'écrit**, et ici c'est
> l'INSTRUMENT qui a hérité du défaut de l'affirmation qu'il venait mesurer. Un
> balayage neuf se relit contre « quelle FORME de mon discriminant exclut ce que
> je cherche ? » avant d'être cru.

Second piège, plus petit : `membresDuCorps` rendait `['spend']` au lieu de
`['spend', 'destroy']` sur un membre préfixé `readonly`, parce que le drapeau de
début de membre tombait en consommant le mot-clé. Trouvé par mon propre témoin de
non-vacuité, qui l'épinglait — c'est ce que ces témoins servent à attraper.

## Une affirmation vérifiée qui n'a PAS donné d'issue

En relevant les ports, `call-media-toggle.ts` paraissait n'avoir **aucun témoin
de comportement** : seul `gateway-file-size-budget.test.ts` nomme le module. Le
relevé était faux — `__tests__/unit/socketio/CallEventsHandler-media-toggle.test.ts`
l'exerce par son hôte, et il passe (258 témoins avec `CallEventsHandler.test.ts`).
**Un module se cherche aussi par son HÔTE** : une recherche sur le nom du fichier
ne voit pas les suites qui l'atteignent par la classe qui l'appelle, et conclure
« non testé » depuis cette recherche aurait ouvert une issue fausse.

## Preuve

| gate | verdict |
|---|---|
| `tsc --noEmit` (gateway) | **vert** |
| `socketio/__tests__/` + `utils/__tests__/socket-rate-limiter*` | **158 suites / 2050 témoins verts** |
| les deux cliquets du limiteur (#22029 + ce lot) | **2 suites / 15 témoins verts** |
| `CallEventsHandler` + `-media-toggle` | **2 suites / 258 témoins verts** |
| `gateway-file-size-budget` | **vert** (les trois règles, dette inchangée) |
| cliquet de dette `any` | **vert** — 481/481, inchangé |
| `claude-md-paths-exist-guard` | **vert** après l'ajout au `CLAUDE.md` |
| `journal-one-file-per-entry` + `lessons-numbering-single-key` | **verts** |
| suite ENTIÈRE du gateway | voir § ci-dessous |

## Suivis ouverts

- **#22161 est fermée par CORRECTION de sa prémisse, pas par exécution de son
  plan.** Les onze conversions qu'elle prescrivait ne doivent PAS être faites, et
  son commentaire de clôture le dit — sans quoi un cycle ultérieur relira son
  corps et les fera.
- **Le cliquet du double ne juge toujours pas les SIGNATURES** (hérité de #22161,
  écrit sur place dans #22029) : il dérive les NOMS, donc une méthode rendue
  `async` en production et restée synchrone dans un double le laisse vert.
  L'étendre demande d'EXÉCUTER le double. Inchangé par ce lot, et le port étroit
  n'y change rien — un port ne contraint la signature que si le double n'est pas
  casté.
- **#22130** — les 118 doubles partiels des quatre autres modules de constantes
  pures (hérité des cycles 239-240). **À relire sous la règle de ce cycle avant
  d'être exécuté** : si l'un de ces quatre modules est consommé par un port
  étroit, le même renversement s'y applique.
- **Suivi S6 du cycle 240** (sans issue) : l'alignement de fenêtre sur l'époque
  corrèle la frontière de tous les sujets de la flotte — à instruire le jour où
  l'on déploie N > 1.
- **La divergence de clé** entre `ReactionHandler` (`userId` résolu) et
  `AttachmentReactionHandler` (`userIdOrToken`) : antérieure, intacte, et son
  commentaire sur place l'assume explicitement.
- **`LOCATION_LIVE_STOP` est idempotent sans le savoir** (cycle 238) : inchangé.
- **`Tests · web`** — vit chez #21984 / #22024 (fuite d'état ENTRE témoins, donc
  invisible à l'exécution d'un sous-ensemble). Hors terrain.
- **#22060**, **#21993**, **#21661**, **#21721**, **#21625 point 2**, **#21683** —
  hérités des cycles 232-240, intacts.
