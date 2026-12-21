# Cycle 293 — la clé de dédup d'un accusé de LECTURE nomme la frontière qu'il écrit (#23831)

## D'où vient ce lot

Pas d'une issue : d'un audit. Les suivis nommés par les cycles 282 à 292 étaient
soit LATENTS (#23699, #23692), soit **inaccessibles** — #23727 demande un
compilateur Kotlin et un compilateur Swift, et la CI des PR est gelée (#23768,
remesurée ce cycle : 100 % de checks `skipped` sur tout événement
`pull_request`, et rien ne tourne non plus sur une poussée de branche). Le lot
devait donc être prouvable en conteneur, c'est-à-dire en TypeScript de la
passerelle.

Trois balayages parallèles sur trois surfaces temps réel disjointes ont rendu
**quatre** défauts prouvables. Celui-ci est livré ; les trois autres sont des
issues (#23832, #23833, #23834), chacune avec sa preuve déjà écrite.

## Le défaut

`markMessagesAsRead` garde ses écritures derrière une fenêtre de 2 s : un second
appel qui retombe sur la **même clé** rend `0` *avant toute écriture*. Sa clé
nommait le dernier message EN BASE ; son écriture, 193 lignes plus bas, visait la
frontière **RAPPORTÉE** :

```ts
dedupKey = `${participantId}:${conversationId}:read:${messageId}`;   // :1022
…
messageId: caughtUpId ?? messageId,                                   // :1217
```

Deux accusés de frontières différentes, sous un même dernier message, se
confondaient. Et la frontière est résolue à `:1095`, c'est-à-dire **après** la
porte : rien dans la clé ne *pouvait* la nommer.

Le chemin est le chemin de lecture **nominal du web** — `pushReadReceipt` poste
`{ type: 'read', caughtUpToMessageId }` sans aucun `messageIds`, donc
`exactMessageIds` est `undefined`, donc la porte est active. iOS et Android
envoient les deux champs et la sautent.

Ce que l'utilisateur voit : à la reconnexion, la file hors ligne rejoue la
frontière ancienne, le fil visible poste la frontière courante dans la même
seconde, le second accusé est jeté. Curseur sur la frontière ANCIENNE, gel
`readAt` perdu — puis `broadcastReadStatus` **remesure** et pousse
`conversation:unread-updated { unreadCount: 35 }` dans la room personnelle : la
pastille retombe à 0 par l'override optimiste et **remonte dans la seconde sur
l'appareil qui vient de lire**. Côté expéditeurs, aucune coche sur l'arriéré.

**Rien ne le rattrape** : la réponse est `200 { markedCount: 0 }`, le client ne
lit pas `markedCount`, le job quitte la file hors ligne et `sentBoundaryRef`
retient la frontière — elle ne sera jamais réémise.

## Les trois choses que ce lot a apprises

### 1. La jumelle portait la règle GÉNÉRALE, et personne ne la lui a demandée

`markMessagesAsReceived` compose depuis #18614
`…:received:${messageId}:${markReceivedScopeKey(options)}`, et le doc-comment de
son discriminant énonce la loi en toutes lettres :

> « deux rejeux qui livrent des ensembles différents sous le même message le plus
> récent sont deux travaux distincts, et aucun ne doit avaler l'autre. »

Côté LECTURE, `caughtUpToMessageId` joue **exactement** le rôle de `messageIds` :
il change le TRAVAIL sans changer la clé. La règle était écrite, juste, et à 275
lignes de l'endroit où elle manquait.

> **Une règle énoncée au-dessus d'une moitié ne traverse pas vers l'autre.** Le
> dépôt connaît cette forme — « un commentaire ne documente que l'exemplaire
> qu'il touche » — et la variante qu'on mesure ici est plus discrète : les deux
> moitiés vivent dans le MÊME fichier, dans la MÊME classe, et la distance
> suffit. Le remède n'est pas de recopier la phrase : c'est de **faire composer
> les deux clés au même endroit**, de sorte qu'aucune ne puisse exister sans
> déclarer son périmètre.

### 2. L'extraction était la condition de l'ajout, et elle a rendu le lot meilleur

`MessageReadStatusService.ts` est à 2 915 lignes — hors budget, donc « on extrait
d'abord, on ajoute ensuite ». La contrainte paraissait un péage ; elle a produit
la seule forme qui ferme la classe. `services/messaging/readStatusDedupKey.ts`
est désormais le site unique, `composeKey` est privé, et **chaque moitié DOIT
passer un `perimeter`** : le type l'exige. Le fichier de service perd 3 lignes.

### 3. Un second mécanisme était tentant, et il était redondant

Le refus fail-closed d'une frontière ÉTRANGÈRE (`:1205`) ne relâche pas la clé —
seul le `catch` le fait, en expliquant pourquoi. Tant que la clé ne portait que
le dernier message, ce refus **empoisonnait l'accusé légitime suivant** pendant
toute la fenêtre. Le premier réflexe était d'ajouter un `delete` sur cette
branche. Inutile : en portant la frontière BRUTE, le refus a sa propre clé et
n'empoisonne plus rien. Un témoin le prouve, et aucun mécanisme n'a été ajouté.

(Inatteignable depuis `/receipts`, qui pré-valide l'appartenance à `:355-363` :
**piège armé, pas panne mesurée** — et fermé par la même clé.)

## Deux décisions de forme, écrites parce qu'elles pourraient se relire comme des oublis

- **Un digest, pas l'identifiant nu.** La porte s'exécute avant toute lecture de
  base, donc avant que l'id rapporté soit validé : une valeur forgée de taille
  arbitraire deviendrait une clé d'un cache de PROCESSUS. Le digest borne la clé
  quelle que soit l'entrée et rend les deux moitiés uniformes. Il n'a pas à
  résister à une collision adverse — deux périmètres qui collisionnent ne font
  que retrouver le comportement d'avant ce lot, sur 2 s. Un témoin fige la borne.
- **Pas de témoin de ROUTE.** L'audit en proposait un, à travers `app.inject()`,
  assertant sur l'`unreadCount` servi. La porte est purement interne et la route
  ne fait que transmettre la frontière ; le témoin de service assert déjà sur
  l'EFFET (la ligne de curseur écrite), qui est le bon niveau. Un témoin de route
  aurait prouvé un câblage que `message-read-status-catch-up-frontier.test.ts`
  prouve déjà.

## Gates

Préconditions rejouées (arbre à jour de `dev`, `c242ee4d1`) :
`prisma generate --generator client`, puis `bun run build` dans
`packages/shared`.

| gate | résultat |
|---|---|
| `npx tsc --noEmit` (passerelle) | **0** |
| suite neuve `message-read-status-dedup-scope` | **9 témoins verts**, 0,9 s |
| famille accusés / non-lus / reçus (37 suites) | **550 témoins verts**, 7,5 s |
| `src/socketio/` (référence prise avant le lot) | **272 suites / 3 769 témoins verts**, 70 s |
| cliquets transverses de la zone `gateway` (225) | voir le commentaire de clôture |

### ROUGE prouvé trois fois, chaque mutation nommant sa propre cause

| mutation | ce qui tombe |
|---|---|
| la clé de LECTURE ignore la frontière (le défaut d'aujourd'hui) | **4** : les deux témoins de service du défaut, et les deux témoins de clé — les **trois** non-régressions restent VERTES, et c'est leur rôle |
| la moitié REÇU perd son périmètre (la régression de #18614) | **1**, et elle seule : le témoin de la jumelle |
| le composeur ne nomme plus la MOITIÉ | **3**, dont « les deux moitiés ne partagent aucune clé » |

Le premier est le plus instructif : les non-régressions **doivent** rester vertes
sous la mutation du défaut. Une clé trop FINE ne déduplique plus rien, et c'est
la panne symétrique — un témoin qui tomberait dans les deux sens ne dirait pas
laquelle des deux est arrivée.

### Un piège de harnais, évité en l'écrivant

Le double de `message.findUnique` **LIT son argument** (`where.id`). Un double
qui rend une valeur constante quelle que soit la clé demandée ne peut pas
distinguer deux frontières, donc ne peut pas faire tomber ces témoins : il
serait resté vert avant le correctif. C'est la forme mesurée au cycle 282 — « un
harnais qui se trompe rend un verdict, pas une erreur » — et le sens qui coûte
cher est le VERT.

Et le cache n'est **pas** vidé entre les deux appels d'un témoin, à l'inverse des
sept harnais voisins qui le vident dans leur `beforeEach` : c'est précisément ce
`clear()` qui rendait la dimension invisible, parce qu'aucun `it` n'y jouait deux
appels sur une même conversation.

## Ce qui reste, nommé

- **#23832** — la sortie d'un invité de lien annonce un effectif PLAFONNÉ
  (« 199+ ») à l'admin d'un groupe à qui les quatre lectures REST et les neuf
  autres portes servent l'effectif ENTIER : un `select` sur dix qui ne projette
  pas les deux titres que l'éventail lit PAR DESTINATAIRE. Le type les déclare
  optionnels, donc `tsc` se tait, et les sept témoins de la porte s'exécutent
  tous **sous** le plafond, où la clause juste et la clause nue rendent le même
  verdict (leçon 261).
- **#23833** — le cœur d'un commentaire posé par le SOCKET n'adresse pas le
  salon de fil de son auteur, là où son jumeau REST l'adresse, et sous un NOM
  d'événement que le web ne déclare pas. Les deux transports écrivent la même
  table et **nomment deux familles différentes**, donc aucun inventaire par
  famille ne les confronte. La famille POST a reçu cette unification ; la
  famille COMMENTAIRE ne l'a jamais eue.
- **#23834** — le plus grave des trois : un message envoyé dans une conversation
  de LIEN n'atteint pas un pair qui a fermé le fil. Son doc-comment porte, mot
  pour mot, la prémisse que #20989 a mesurée FAUSSE (« `AuthHandler` joins every
  conversation room at connection time »), et les DEUX canaux le manquent — hors
  room pour l'émission, `reachableHere` vrai pour la file. Ce n'est pas un
  compteur qui se perd, c'est le message.
- **#23768** reste ouverte et reste le plafond de ce que cette routine peut
  prouver : tant que la CI des PR est gelée, aucun lot Android ni iOS n'est
  livrable avec sa preuve.
- **#23699** (registre de regard périmé) et **#23692** (énumération de
  l'instantané de reconnexion) restent ouvertes, latentes à N = 1.
