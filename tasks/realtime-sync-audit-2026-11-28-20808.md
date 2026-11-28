# 2026-11-28 — Le deux-points rend un littéral auto-identifiant (#20808)

**Date** : 2026-11-28 · **Branche** : `claude/exciting-planck-83i2sm` · **Issue** : #20808
**À la suite de** : #20791, qui a fermé la huitième case de la matrice socket et
a écrit, à voix haute, l'angle mort qu'il laissait : « le corriger déplacerait
les inventaires de l'orphan gate et du parity gate dans le même lot, ce qui est
un autre travail ». Voici cet autre travail — et il rend plus que l'angle mort
annoncé.

## Le point de départ : un suivi qui se mesure avant de se croire

#20791 nommait TROIS noms déclarés que la forme `entity:action` ne couvre pas :
`authenticate`, `heartbeat`, `error`. **Il y en a QUATRE.**

| nom | carte | côté |
|---|---|---|
| `authenticate` | `event-names.ts` | `CLIENT_EVENTS` |
| `heartbeat` | `event-names.ts` | `CLIENT_EVENTS` |
| `error` | `event-names.ts` | `SERVER_EVENTS` |
| **`authenticated`** | **`session-event-names.ts`** | **`SERVER_EVENTS`**, déclaré à `event-maps.ts:373` |

Le quatrième manquait parce qu'il vit dans une carte de DOMAINE, pas dans la
carte générale — exactement le motif que le doc-comment du helper décrit pour
une AUTRE raison (« un client s'abonne par la carte de domaine », #20267).

> C'est la leçon 261 appliquée à l'inventaire d'un ANGLE MORT. Une énumération
> porte deux affirmations ; la seconde — « ce sont LES noms » — n'est presque
> jamais vérifiée, et elle ne l'est pas davantage quand l'énumération décrit la
> limite d'un instrument que lorsqu'elle décrit le dépôt.

## Le défaut, dans ses deux sens

### 1. Fausse ABSENCE — vivante, et elle ORIENTE

`socket-event-platform-parity-gate` inventoriait `error` sous
`absents: ['android', 'ios']`, raison « surfaces que le WEB SEUL porte
aujourd'hui … pour plusieurs, le natif a sa propre voie (REST, notification) ».

```
apps/android/sdk-core/src/main/kotlin/me/meeshy/sdk/socket/SocketManager.kt:567
        private const val EVENT_ERROR = "error"
apps/android/sdk-core/src/main/kotlin/me/meeshy/sdk/socket/SocketManager.kt:265
        socket.on(EVENT_ERROR) { args ->
```

Un gestionnaire **VIVANT**. Et les DEUX chemins du relevé manquaient le même
site, pour deux raisons différentes — ce qui est pourquoi personne ne l'avait
vu : la constante est **LOCALE** au fichier Kotlin (donc hors de la carte
`SocketEventNames` que le helper résout) et sa valeur **n'a pas de deux-points**
(donc hors du balayage littéral). Fermer l'un des deux chemins n'aurait rien
rendu.

Le coût n'est pas l'inexactitude, c'est l'ORIENTATION (cycle 122) : lue par qui
vient porter l'enveloppe d'erreur sur le natif, cette raison dit « Android ne
l'écoute pas, le natif a sa propre voie » — et ce lot-là réécrirait un
gestionnaire qui existe.

### 2. Fausse PRÉSENCE — latente, et elle DÉSARMAIT la garde écrite la veille

Le remède local de #20791 balayait la SOUS-CHAÎNE :
`source.includes("'heartbeat'")`, n'importe où sous n'importe quelle racine
cliente. Or les quatre noms sans deux-points sont des mots **ORDINAIRES** que le
vocabulaire produit emploie déjà pour autre chose :

| nom | ce qui l'épelle SANS être un événement |
|---|---|
| `heartbeat` | `glyph: 'heartbeat'` (icône d'admin web, 2 sites) · `StickerAnimation.HEARTBEAT("heartbeat")` + 5 témoins (autocollants Android) |
| `error` | `tone: 'error'` (web, des dizaines) · `response["error"]` (clé de dictionnaire, `SocketAck.swift:24`) |
| `authenticated` | `session.status === 'authenticated'` (web, des dizaines) · colonne SQLite (`MessageMigrations+PlaintextErasureAuthentication.swift:31`) |

> **Le deux-points n'est pas une convention de forme : c'est ce qui rend un
> littéral AUTO-IDENTIFIANT comme nom d'événement.** Sans lui, un balayage de
> sous-chaîne ne mesure plus « un client cite cet événement » mais « ce mot
> apparaît chez le client ». Le remède troquait un faux NÉGATIF contre un faux
> POSITIF — et dans un cliquet, le second est le pire : il est vert pour la
> mauvaise raison, et l'on compte sur lui.

## La forme retenue

Un nom sans deux-points est crédité depuis une **POSITION** de nom d'événement,
sous deux formes mesurées sur le dépôt :

- **argument d'un verbe de socket** — `safeEmit("heartbeat", …)`, `.on`, `.off`,
  `.once`, `.emit`, `.fire`. Le verbe est l'identifiant **entier** ou son
  **suffixe camelCase**, jamais une sous-chaîne : sinon `section('monitoring', …)`
  compterait, « secti-**on** » finissant par `on` ;
- **valeur d'une constante de nom d'événement** — un identifiant portant `EVENT`
  ou `SOCKET` : `private const val EVENT_ERROR = "error"`.

Le relevé vit dans le helper **PARTAGÉ**, et non dans une des trois gardes : les
trois avaient le même angle mort, et la fausse absence qu'il produisait était
déjà vivante chez le voisin. Le second relevé local de
`socket-event-client-emitter-gate` disparaît — il n'y a plus qu'UN balayage.

**La limite est écrite, et mesurée plutôt que supposée** : un `case` d'énumération
Swift dont la valeur brute serait sans deux-points et dont l'identifiant ne porte
ni `EVENT` ni `SOCKET` (`case authenticated = "authenticated"`) ne serait pas
crédité. Le dépôt n'en a AUCUN — les valeurs de `SocketEvent` portent toutes leur
deux-points —, et c'est pourquoi la forme n'est pas écrite : l'ajouter
demanderait de distinguer une énumération de socket d'une énumération ordinaire.
Elle se trompe du côté PERMISSIF, comme tout ce fichier.

## Preuve

**La mutation qui porte tout le lot.** Les deux émetteurs réels du battement
sont retirés (iOS `safeEmit("heartbeat", …)` → `sendTick`, Android
`EVENT_HEARTBEAT = "heartbeat"` → `TICK_CHANNEL = "tick"`), rien d'autre ne
change, et les deux instruments sont interrogés sur le MÊME arbre cassé :

| instrument | verdict |
|---|---|
| celui d'avant (#20791, balayage de sous-chaîne) | **10/10 VERT** — l'icône d'admin du web suffisait à créditer le canal |
| celui-ci (#20808, position) | **ROUGE**, `heartbeat` nommé dans `muets` |

La garde écrite la veille précisément pour attraper « un canal montant qu'aucun
client n'émet » ne pouvait pas le faire pour ce nom-là, et son propre témoin
passait sur un nom d'icône.

**ROUGE prouvé dans les trois sens :**

| mutation | verdict |
|---|---|
| les deux émetteurs du battement retirés | `names every declared client event…` rouge, `heartbeat` nommé |
| retour au balayage de SOUS-CHAÎNE | 2 rouges : le web crédité par son icône, les trois leurres crédités |
| `error` remis dans la famille « web SEUL » | parity gate rouge **des deux sens** : « cité par 2 client(s) sur 3 ; manque à : ios » **et** « à sortir de l'inventaire : error (android, ios) » |

Les trois leurres du témoin négatif — `pulse` (120 sites), `monitoring` (23),
`wobble` (3) — sont dans les sources clientes et aucun n'est en position de nom
d'événement. Ils voyagent AVEC `heartbeat` dans chaque appel et les témoins
comparent l'ensemble RENDU : un relevé devenu universel ne peut pas passer en
rendant `heartbeat` juste, et un relevé devenu muet ne peut pas passer en rendant
les leurres justes.

```
npx vitest run __tests__/ci (packages/shared)   → 26 fichiers, 229 témoins verts
bun run build (packages/shared)                 → 0
npx tsc --noEmit -p tsconfig.json (passerelle)  → 0 erreur
```

**Et le coût a été mesuré, puis rendu.** Le premier jet construisait dix regexes
(cinq noms × deux formes) et les éprouvait une par une sur chaque fichier
client : le balayage partagé passait de 4 à 8 secondes, et **c'est le témoin de
STRUCTURE du parity gate — « le relevé global est exactement l'UNION des relevés
par plateforme » — qui l'a dit, en dépassant le délai de vitest.** Une alternance
unique par forme rend le même verdict pour le prix d'un passage : le fichier de
garde est passé de 19 s à 10 s, soit MOINS qu'avant le lot.

> Un témoin de structure a rendu un verdict de PERFORMANCE. Il ne mesurait pas
> le temps ; c'est le délai qui a transformé un coût en rouge, et c'est la seule
> raison pour laquelle ce coût n'est pas parti en production.

## Un quatrième site de prose, trouvé en chemin

La raison de `heartbeat:ack` dans le parity gate affirmait «
`CLIENT_EVENTS.HEARTBEAT` ne subsiste que pour iOS, qui en tire son RTT » —
**mesuré faux par #20791** (Android émet le battement à `SocketManager.kt:301` et
écoute son ack l. 257). C'était le **SECOND site** de la phrase que #20791 a
corrigée dans `AuthHandler.handleEnginePong`. L'`absents: ['web']` de l'entrée
était juste ; c'est sa raison qui parlait d'Android, et elle en parlait faux.

> **Corriger une affirmation chez un porteur ne la corrige pas chez les autres.**
> Une phrase fausse se recopie entre fichiers aussi bien qu'une phrase juste, et
> le lot qui la corrige la cherche chez celui qui l'a fait tomber — pas chez les
> voisins qui la répètent. La requête qui attrape le second site est celle du
> contenu de la phrase, jamais celle du défaut.

## Ce que ce lot ne fait pas

**Aucun retrait de `CLIENT_EVENTS` ni de `SERVER_EVENTS`**, et aucun verdict
produit : la rétrocompatibilité (#9223) interdit un retrait sans mesure de parc,
et décider d'écrire un lecteur, de retirer une émission ou de retirer une
déclaration appartient au produit.

**L'enveloppe `error` n'est pas portée sur iOS.** L'asymétrie reste, et sa raison
est désormais écrite avec sa mesure : iOS lit `response["error"]` dans l'accusé
d'un `emit` — le même besoin par un autre canal, l'erreur revenant attachée à la
requête qui l'a causée plutôt qu'en enveloppe libre. C'est une question produit.

**Le palier 2 de #20791 reste ouvert** — « la méthode SDK qui cite ce nom a-t-elle
un appelant HORS du SDK ? » est une question de graphe d'appels, et c'est lui qui
a laissé vivre #20778.
