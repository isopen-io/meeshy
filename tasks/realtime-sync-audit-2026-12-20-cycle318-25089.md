## Cycle 318 — la propriété des enums persistés passe la frontière de plateforme, et Android n'avait pas de Room à corriger (#25089)

**Date** : 2026-12-20 · **Branche** : `claude/exciting-planck-on9i5f` ·
**Issues** : #25089 (soldée), suivi ouvert ci-dessous ·
**Lot précédent de la routine** : #25049 (cycle 316, cette même routine), dont
le suivi #25058 a été livré par le cycle 317 (PR #25091), qui a DÉPOSÉ ce lot-ci.

### Le relevé d'entrée

| question | commande | verdict |
|---|---|---|
| `dev` est-elle verte ? | `node scripts/ci/dev-verte.mjs` | **0 — VERT**, verdict `success` du 2026-12-20T07:02:39Z, sha `615c4156`, run 50594257724 (5 commits depuis, dont il ne dit rien) |
| le suivi du cycle 316 est-il pris ? | `lot-libre.mjs 25058 --moi …` | **TU CÈDES** — réclamé par la PR #25091, déclarée 2026-12-20T06:05:05Z |
| le lot retenu est-il pris ? | `lot-libre.mjs 25089 --moi …` | **0 — LIBRE** |
| et ses chemins ? | `lot-libre.mjs 25089 --chemins OutboxModel.kt MessageRecordMapper.kt check-room-enum-column-fallback.mjs android.yml` | **0 — aucune branche vivante n'écrit** (relevé complet, distant rafraîchi) |

Même forme qu'au cycle 316 : le suivi nommé était déjà pris, et le lot retenu est
celui que **la PR qui l'avait pris venait de déposer**. La chaîne de la routine
passe par ce qui est libre, pas par l'issue suivante.

### Le fait, et ce que la mesure a corrigé dans l'énoncé de l'issue

L'issue demandait « toute colonne d'enum non optionnelle d'une **entité Room** a
son repli », en prévenant que « Room a ses propres mécanismes (`@TypeConverter`),
donc la forme du remède n'est pas transposable telle quelle ».

**Mesuré : il n'y a ni l'un ni l'autre.** Zéro `@TypeConverter` dans tout
`apps/android` ; zéro colonne d'enum sur les **32 entités et 198 colonnes** du
corpus — toutes sont scalaires ou optionnelles. Room ne décode AUCUN enum ici.

> **Le risque de l'issue existait pourtant, entier, un cran plus bas : dans les
> MAPPEURS.** Chercher la colonne typée aurait rendu « rien à corriger », et
> cette réponse-là aurait eu la forme d'une autorisation. Ce qui a tranché est
> d'avoir cherché l'OPÉRATION qui lève (`valueOf`) plutôt que la forme que la
> plateforme de référence lui donnait.

### Les deux sites, et pourquoi ce sont les deux qui comptent

| site | ce que la valeur inconnue coûtait | repli |
|---|---|---|
| `MessageRecordMapper.decode` (`sendState`) | le **FIL ENTIER** : le mappeur décode une LISTE (`MessageCacheSource:122` la projette d'un coup, sans `runCatching` par ligne), et l'écran retombait alors sur le réseau pour un contenu déjà en cache | `SYNCED` |
| `OutboxEntity.stateEnum` (`state`) | **TOUTE SA LANE** : `OutboxDrainer.drainLane` lit `stateEnum` dans le `filter` qui PRÉCÈDE sa boucle, et une lane de messages porte les envois d'une conversation, en FIFO strict | `EXHAUSTED` |

**Et la valeur du repli n'est pas la même parce que l'enum ne gouverne pas la
même chose** (ADR du cycle 317) : `sendState` DÉCORE une bulle, donc il se replie
sur ce qui affirme le moins — `SYNCED`, ce que `null` signifiait déjà ; `SENDING`
ferait tourner la bulle sans fin et `FAILED` inviterait à RENVOYER, un doublon
payé pour une décoration. `state` GOUVERNE une dépêche, donc il se replie sur ce
qui ne prend aucune initiative — `EXHAUSTED` ; `PENDING` ferait dépêcher une
ligne sous une sémantique illisible et `INFLIGHT` la ferait remettre à `PENDING`
par le balayage des lignes rassises.

**Le voisin immédiat était déjà protégé, dans les deux cas.** `kindEnum` rend
`null` et porte, deux lignes au-dessus de `stateEnum`, le commentaire « Never
`OutboxKind.valueOf`, which throws » ; `LocalMessageHydration` enveloppe son
`toLocalMessage` dans un `runCatching` que `MessageCacheSource` n'a pas.

> **C'est la signature d'un défaut qu'on ne trouve pas en cherchant « qui
> applique la règle ? »** — la règle est écrite, à côté, par la même main. On le
> trouve en cherchant « où la même opération se fait-elle SANS elle ? », ce qui
> n'est pas une lecture mais un balayage.

### Le lot

- `OutboxState.fromDiskValue` / `LocalSendState.fromDiskValue` + les deux replis,
  chacun avec ses raisons écrites à la déclaration. **Le repli ne RÉÉCRIT rien** :
  la valeur reste sur le disque, donc réinstaller le build qui la connaît la
  retrouve intacte — un repli de lecture n'est pas une migration (ADR du cycle 316).
- `scripts/check-room-enum-column-fallback.mjs` — la propriété DÉRIVÉE : corpus =
  les entités `@Entity` et leurs colonnes (`@ColumnInfo(name = …)` fait foi) ;
  sites = les déclarations dont le receveur ou un paramètre est une entité ;
  interdit = les quatre conversions qui LÈVENT (`valueOf`, `enumValueOf`,
  `entries.first`, `values().first`). Aucune colonne n'est nommée dans la garde.
- `android.yml` — jouée par le job « Graphe des modules Android » (pur Node), et
  le script est dans les `paths` des DEUX déclencheurs : une garde qu'un
  changement d'elle-même ne déclenche pas ne garde rien.
- `MessageUnknownSendStateTest`, `OutboxUnknownStateTest` (`:sdk-core`).
- ADR-047 d'`apps/android/decisions.md`.

### Mesures (arbre contenant `dev` `74cd01cd7`, directive #18654)

| gate | résultat |
|---|---|
| `check-room-enum-column-fallback.mjs` | **vert** — 7 433 fichiers, 32 entités, 198 colonnes, 232 sites |
| `check-room-enum-column-fallback.mjs --self-test` | **vert** — 14 propriétés (dérivation, non-vacuité, exemptions) |
| critère de fin, prouvé en l'introduisant | **ROUGE** sur une colonne d'enum neuve lue sans repli, la garde nommant « lane » |
| `check-feature-edges.sh`, `check-verbosity-native.mjs` | **verts** |
| `check-ci-summary-coverage`, `check-ci-build-order`, `check-tracked-symlinks`, `check-beta-skip-conflict` | **verts** |
| compilation Kotlin + `testDebugUnitTest` | **VERTS** — run 50605212775 (`workflow_dispatch` sur la tête de la branche, `dev` `74cd01cd7` contenu) : « Android (assemble + unit tests) », « Release minifiée (R8) », « Graphe des modules Android » (qui joue la garde neuve), « Room schema lock », et les trois cliquets de génération |

La CI des PR est gelée (`PR_CI_GEL` : le run `pull_request` du même sha a conclu
`skipped`, comme sur les autres PR ouvertes), donc la preuve passe par un
`workflow_dispatch` — **une seule fois, sur un arbre qui CONTIENT déjà la tête de
`dev`** (leçon du 2026-12-20, lot #24770 et son correctif d'ordre) : le groupe de
concurrence porte `cancel-in-progress` hors de `dev`, donc une poussée pendant le
run détruirait le verdict. Les seules poussées faites après ce verdict sont des
DOCUMENTS (`tasks/`), que les `paths` d'`android.yml` ne déclenchent pas : l'arbre
de code jugé est celui qui fusionne.

**La non-vacuité a failli être prouvée à l'envers.** Le premier auto-test
attendait qu'une conversion « hors de tout site de lecture » rende VERT ; elle le
rendait ROUGE — non pas parce que la règle la refusait, mais parce que ce corpus
de témoin n'avait AUCUN site de lecture, donc c'était la sonde de vacuité qui
parlait. Le témoin a été corrigé en lui adjoignant un site conforme, et un témoin
de plus affirme désormais que ce corpus-là a bien un site : sans lui, le vert
serait venu de la vacuité, c'est-à-dire de rien.

### Dimensions

**9** (compatibilité — un appareil qui a gravé une valeur partie reste
utilisable, et la valeur survit pour le build qui la connaît), **11**
(maintenabilité — la propriété est dérivée, pas listée), **13** (complétude —
elle cesse de valoir pour une plateforme sur deux), **1** (sécurité — un fil
illisible pousse l'app à retomber sur le réseau pour du contenu qu'elle a déjà).

**Non mûre, et c'est le suivi** : le Kotlin se replie, mais **le SQL ne sait pas
qu'il se replie**. Les requêtes de l'outbox disent « vivante » par
`state != 'EXHAUSTED'` : une ligne dont l'état est inconnu reste donc comptée
dans la pastille de synchronisation et hors de toute purge, pendant que
`stateEnum` la dit épuisée. Les deux lectures d'une même colonne divergent, et
le remède (`state IN ('PENDING','INFLIGHT')`, qui ne réécrit rien et dit la même
chose pour toute valeur connue) touche une quinzaine de requêtes d'un DAO qu'un
conteneur ne compile pas — il se livre seul. **C'est #25109.**

Deux autres issues sont nées du même relevé, en balayant les autres clients :
**#25110** (le web — une entrée illisible du coffre de comptes effaçait TOUS les
comptes de l'appareil et leurs sessions gardées ; prolongement direct de cette
propriété sur le troisième client) et la leçon
`tasks/lessons/2026-12-20-chercher-la-forme-que-la-plateforme-de-reference-donne-au-risque-rend-rien-a-corriger.md`,
qui dit pourquoi un relevé mené sur la FORME du risque rend « rien à corriger ».
