# 2026-11-30 — La loi des cercles de la frappe traverse les NŒUDS (#21081, #16800)

**Date** : 2026-11-30 · **Branche** : `claude/exciting-planck-riqxoe` ·
**Issues** : #21081 (constat C1 de l'audit adversarial de #20990), #16800
(l'ombrelle, ouverte le 2026-11-08)

## Le défaut

`StatusHandler._getBlockedSocketIdsInRoom` composait la liste des lecteurs à
TAIRE pour une diffusion de frappe. **Ses deux moitiés lisaient des cartes de
PROCESSUS** : l'énumération des candidats partait de `connectedUsers`,
l'exclusion de `userSockets`. Le dépôt écrit lui-même la portée de ces cartes
(`socket-helpers.ts` : « un compte connecté à un autre nœud n'y a pas
d'entrée »), et l'ÉMISSION, elle, traverse les nœuds —
`attachSocketIORedisAdapter` est posé dès que `REDIS_URL` l'est, ce que fait la
production.

Alice tape sur le nœud **A** ; Bob, qui l'a bloquée ou qui est hors de son cercle
`dm.typing` (#14107, MSG-05), est connecté au nœud **B**. Sur A, Bob n'a d'entrée
dans aucune des deux cartes : l'énumération ne le voit pas, donc l'exclusion est
VIDE, donc `socket.to(ROOMS.conversation(id))` part avec un `except` vide et **le
nœud B remet `typing:start` à Bob**, avec le `userId`, le `username` et le
`displayName` d'Alice. **La loi est contournée par la seule topologie.**

## Le verdict d'état, et sa source — la première chose que l'issue demandait

**LATENT.** L'issue notait que « le `CLAUDE.md` prévient que le compose de
production DIFFÈRE du dépôt, et l'audit n'a pas lu celui du serveur ». Il est
dans le dépôt : `docs/infrastructure/snapshots/20260125-223411/` est un
instantané de l'hôte de production (`/opt/meeshy`, le chemin que le `CLAUDE.md`
nomme), avec son `docker-compose.yml` capturé et l'inventaire de ses conteneurs
VIVANTS.

| mesure | source | résultat |
|---|---|---|
| conteneurs de passerelle en marche | `docker-containers.txt` | **un seul** — `meeshy-gateway`, `Up 7 weeks (healthy)` |
| `replicas` sur le service | `docker-compose.yml` capturé | aucun ; il porte `container_name: meeshy-gateway`, ce qui **interdit à Compose de répliquer** le service |
| adaptateur Redis | même fichier | `REDIS_URL=redis://redis:6379` — il est MONTÉ |

**Limite de cette mesure, et il faut la dire** : l'instantané est daté du
2026-01-25. Il établit la topologie à cette date, pas celle d'aujourd'hui ; une
seconde instance posée depuis ne s'y verrait pas. C'est la meilleure source du
dépôt, ce n'est pas une lecture du serveur vivant.

Le pronostic de #16800 était juste, et c'est lui qui tranche l'urgence : « la
garde s'armerait par une opération d'INFRASTRUCTURE, sans qu'un témoin
rougisse ». Une garde dont la rupture ne produit aucun rouge ne peut pas attendre
la cause de sa rupture — surtout quand #9232 planifie la montée à 100 000.

## Les deux moitiés ne se réparent pas séparément, et c'est MESURÉ

L'issue le disait (« les deux moitiés sont donc à reprendre ensemble ») ; deux
mutations le prouvent plutôt que de le supposer.

| mutation | ce qui tombe |
|---|---|
| exclusion ramenée aux `socket.id` | **les 5 témoins** de `StatusHandler.circleTyping` |
| énumération ramenée à `connectedUsers`, exclusion gardée par room | **1 seul** — « exclut le refusé que les cartes de PROCESSUS ne connaissent pas » |

La seconde est la plus instructive : réparer l'exclusion SEULE laisse le refusé
distant non ÉNUMÉRÉ, donc absent de la liste à exclure. Les deux témoins sont
donc disjoints et chacun discriminant.

## La forme retenue

**L'exclusion** passe aux ROOMS PERSONNELLES — `except(ROOMS.user(clé))`,
l'idiome node-indépendant que `readershipAudienceRooms.ts` a mesuré en
multi-nœuds. Le redis-adapter publie `rooms` ET `except`, et chaque nœud rejoue
le même `apply` local : il résout donc la room CHEZ LUI. Exclure par room sort
tous les appareils du refusé, sur tous les nœuds, et **une room sans socket
n'exclut personne** — l'exclusion peut nommer un refusé hors ligne sans
conséquence, là où un `socket.id` devait être connu pour être cité.

**L'énumération** passe aux OCCUPANTS DE LA ROOM, lus sur la grappe —
`conversationRoomOccupantKeys` (`socketio/conversationRoomOccupants.ts`), une
unité de 163 lignes qui porte la mesure de son coût. Trois bornes étaient
possibles, et elles ne répondent pas à la même question :

| borne | ce qu'elle nomme | sa portée |
|---|---|---|
| `connectedUsers` | les comptes connectés À CE NŒUD | le PROCESSUS — le défaut |
| les participants ACTIFS | les membres, connectés ou non | la grappe, mais CROÎT avec l'appartenance |
| **les sockets de la ROOM** | **ceux qui peuvent RECEVOIR** | la grappe, et croît avec les OCCUPANTS |

La troisième n'est pas une approximation des deux autres : c'est exactement
l'ensemble des destinataires. **Quiconque n'y figure pas ne reçoit RIEN, donc
l'exclure serait sans objet** — c'est une raison de CORRECTION, pas de coût.
Elle garde la propriété que #20990 cherchait (« une quantité que la passerelle
CONTRÔLE au lieu d'une qu'elle ne contrôle pas ») en lui rendant la portée qui
lui manquait, et elle est plus ÉTROITE : les occupants d'UNE room, non toutes
les connexions du nœud. C'est la piste que #21082 instruisait, et elle est
prise.

**La clé se lit dans les ROOMS, pas dans `socket.data`.** Chaque socket admise
se tient dans `ROOMS.user(clé)`, et `admitPersonalRooms` (#20817) **refuse**
celle qui n'a pas pu la rejoindre — « aucune exclusion ne pourrait l'atteindre »,
dit son journal. `fetchSockets()` rend `rooms` sur les sockets DISTANTES comme
sur les locales. Et cela évite de faire voyager un CREDENTIAL : la clé d'un
invité de lien est son `Participant.id`, jamais la valeur de son
`X-Session-Token`, que `socket.data` porterait.

**Une socket SANS room personnelle rend `'unproven'`**, donc tait la frappe.
C'est la RÉCIPROQUE de l'invariant de #20817 : si une telle socket existe, elle
est innommable pour une exclusion, et conclure « personne n'est refusé » lui
servirait la charge que la loi lui refuse peut-être.

## Et la question de la JUMELLE, posée au moment du correctif

Le `CLAUDE.md` du paquet demande « cette entité a-t-elle une JUMELLE ? » et la
dernière leçon du cycle précédent (#21086) disait qu'un lot qui rend une lecture
récupérable « chez un émetteur sur cinq » laisse les autres dans l'état d'avant.
Le relevé — `grep` des composeurs d'exclusion lisant `userSockets` — en a rendu
**trois autres**, toutes de la même loi et toutes node-locales :

| famille | site | charge qui fuyait vers le nœud voisin |
|---|---|---|
| frappe | `StatusHandler` | l'identité du frappeur |
| regard | `ConversationViewingHandler.broadcast` | qui lit la conversation |
| position en direct | `LocationHandler._socketIdsOf` | **une coordonnée GPS vivante** |
| présence | `MeeshySocketIOManager._broadcastUserStatus` | `isOnline` / `lastActiveAt` du sujet |

**#16800 nommait les TROIS premières** — et prescrivait exactement la forme
retenue : « exclure par IDENTITÉ […] un `room`-par-compte », « la seule qui soit
réellement sans état ». Les trois sont closes.

**La QUATRIÈME n'y était pas**, et la raison est la leçon 261 dans sa forme la
plus nette : #16800 énumérait « les TROIS signaux éphémères du salon » et
balayait des HANDLERS. La diffusion de présence n'est pas un signal de salon et
son site n'est pas un handler — elle vit dans le manager. Son `except` lisait
pourtant la même carte.

> **Une énumération de sites porte deux affirmations, et la seconde — « ce sont
> LES sites » — se vérifie sur le MÉCANISME, jamais sur la famille par laquelle
> on les a trouvés.** La question qui attrape la quatrième n'est pas « quels
> signaux de salon filtrent le blocage ? » mais **« qui compose un `except`
> depuis une carte de processus ? »** — et elle se répond par un `grep`, pas par
> une relecture de la famille.

**Pour DEUX des quatre, la réparation est allée plus loin que prévu, et c'est le
compilateur qui l'a dit** : après la substitution, `tsc` a signalé `userSockets`
déclaré et jamais lu dans `ConversationViewingHandler` et `LocationHandler`. La
carte n'avait d'autre usage que cette exclusion. Elle a quitté leurs
dépendances, et leurs deux sites de montage.

> **Une régression retirée vaut mieux qu'une régression interdite.** Un cliquet
> sur `except(…userSockets…)` se contourne en écrivant un site de plus ;
> retirer la dépendance rend la faute inexprimable. Et c'était nécessaire :
> **`except` accepte un nom de room ET un `socket.id`**, donc la substitution
> est invisible au compilateur — le paramètre a changé de SENS sans changer de
> TYPE. Seul un témoin, ou l'absence de la carte, peut le voir.

## Le coût, MESURÉ (critère de fin de #21081, dette de #21082)

`redis-server` réel, sockets réelles, 200 appels par ligne, Node 22.23.5 :

| sockets dans la room | mémoire | Redis 1 nœud | Redis 2 nœuds |
|---|---|---|---|
| 1   | 2,6 µs | 135 µs | 203 µs |
| 10  | 2,1 µs | 65 µs  | 251 µs |
| 50  | 10,6 µs | 63 µs | 400 µs |
| 200 | 25,7 µs | 97 µs | 924 µs |

**Une commande Redis par appel à un nœud (`PUBSUB NUMSUB`), deux à deux.** Trois
lectures, et il faut les trois :

1. **À UN nœud — la production — le coût est PLAT** : la lecture est locale,
   `numSub <= 1` arrête l'adaptateur, et les ~65 µs sont l'aller-retour, non le
   balayage.
2. **À DEUX nœuds, le terme dominant est la TAILLE de la room** (×4,5 de 1 à
   200 sockets). C'est la dépense que ce lot ajoute, et elle est à relire quand
   #9232 montera la seconde passerelle — l'adaptateur attend les `numSub - 1`
   réponses, chacune portant le `handshake` complet de chaque socket, et REJETTE
   après `requestsTimeout` (5 000 ms non configurés). Ce rejet est un
   `'unproven'`, donc un refus de diffuser.
3. **L'appel ne s'ajoute pas à coût constant** : il RÉTRÉCIT le `$in` de la
   lecture Mongo qui le suit, de « toutes les connexions du nœud » à « les
   occupants de CETTE room ».

Et la FRÉQUENCE borne le tout : l'étranglement de `StatusHandler` est de 2 s par
(compte, conversation), et `retractTypingIn` rend la main avant toute E/S sans
entrée de suivi — soit **au plus ~1 appel/s par frappeur et par conversation**,
jamais un appel par frappe de touche.

Le relevé de `separatedCompanionSpectators.ts` (même appel sur la room d'un post)
n'a pas été hérité : il portait sur une seule taille et un autre chemin. Sa
leçon, elle, a servi — « devant une table de coût, demander ce qui CROÎT, pas ce
qui a été chronométré » : d'où la colonne par taille de room, qui est la seule
où la croissance se voit.

## Une conséquence assumée, et écrite sur son témoin

L'exclusion de présence porte désormais sur l'IDENTITÉ **sans condition de
connexion**. Le témoin qui disait « n'appelle pas `except()` quand aucun bloqueur
n'a de socket vivant » attestait l'intersection `bloqués ∩ connectés-ici`, faite
en mémoire — et **cette intersection ÉTAIT le défaut**.

Sans conséquence sur la remise (une room sans socket n'exclut personne, ce que le
commentaire de production affirmait déjà de son côté : « un id en relation de
blocage qui n'a aucun socket vivant n'apporte rien à `.except()` »). Mais la
charge publiée par le redis-adapter porte un nom de room **par relation de
blocage du sujet, connectée ou non** — `|blockedUserIds|`, une quantité que le
sujet contrôle et qui vaut 0 pour la quasi-totalité des comptes — au lieu de
`|bloqués ∩ connectés sur ce nœud|`.

## Ce que le lot a rencontré en chemin

**Le double PARTIEL, cinquième exemplaire.**
`src/__tests__/unit/handlers/StatusHandler.test.ts` doublait
`@meeshy/shared/types/socketio-events` en déclarant `ROOMS.conversation` et pas
`ROOMS.user`. Tant que la production n'adressait les exclusions que par
`socket.id`, la perte ne se voyait pas ; le jour où l'audience a eu besoin de la
room personnelle, `ROOMS.user` a valu `undefined` et **la suite entière a cessé
de se charger**. Le `CLAUDE.md` du paquet énonce déjà le remède pour un module
qui n'expose que des constantes pures : « la bonne réponse n'est même pas
`jest.requireActual` : c'est pas de double du tout ». Le double est retiré.

> Quatre exemplaires étaient déjà documentés (cycles 86, 91, 93, 104) et la règle
> était écrite. Elle n'a pas suffi, et c'est sa nature : **un double partiel ne
> se signale qu'au moment où le module GRANDIT**, donc jamais avant — il n'y a
> pas de relecture qui l'attrape, seulement un lot qui a besoin d'une clé de
> plus.

**Et le lot a commis l'erreur que sa propre leçon venait de nommer.** Le
relevé des harnais à recâbler a été fait sur un motif de NOM DE FICHIER —
`ConversationViewing*.test.ts`, `LocationHandler*.test.ts` — et il a manqué
`src/socketio/__tests__/conversation-viewing-e2e.test.ts`, qui construit le même
handler sous un autre nom. Le site n'a pas rougi en suite (ts-jest ne typeche
plus les tests depuis #10203, et une clé en trop est inerte à l'exécution) : il
est sorti du **cliquet de types** (#6160, gate A), passé de 76 à 77.

> Deux heures après avoir écrit « une énumération se vérifie sur le MÉCANISME,
> pas sur la famille par laquelle on les a trouvés », je l'ai énumérée par la
> famille — et c'est un compilateur, pas une relecture, qui l'a dit. **Écrire
> une règle ne l'applique pas au lot qui l'écrit** (le dépôt le note déjà à
> propos de #20183) ; la relire contre son propre diff est une ÉTAPE, pas une
> évidence. La commande juste était `grep -rn 'userSockets' src/`, sans
> restriction de chemin, et elle rend aussi la bonne réponse pour ce qu'il faut
> LAISSER (`CallEventsHandler`, qui lit déjà `io.in(ROOMS.user(id)).fetchSockets()`
> — l'idiome que ce lot adopte, et un précédent de plus).

Et c'est la seconde fois dans ce lot que le COMPILATEUR tient le rôle du
relevé : il avait déjà dit que `userSockets` était devenu inutile chez deux
handlers (`TS6133`). **Un lot qui retire une dépendance obtient gratuitement
l'inventaire de ses usages**, à condition de jouer le gate qui le voit — pour la
production `tsc -p tsconfig.json`, pour les tests `tsconfig.test.json`, et « la
suite passe » n'est pas la même affirmation que « le fichier typeche ».

**Le budget de taille, et ce qu'il a coûté de juste.** Trois fichiers sont passés
hors budget sur mes seuls doc-comments : `LocationHandler.ts` (999 → 1000, le
seuil), `MeeshySocketIOManager.ts` (3555 → 3561) et
`MeeshySocketIOManager.test.ts` (8158 → 8195). La règle est
« ajouter à un fichier déjà hors budget est interdit ; on extrait d'abord ». Les
deux premiers sont revenus à leur compte exact par compression. Le troisième a
exigé de rendre le bloc **au même nombre de lignes** : le raisonnement est ICI,
les deux témoins n'ont gardé que ce qu'ils assertent, et l'assertion de ceinture
(« aucun `socket.id` dans la liste ») a été retirée de CE fichier — elle vit, en
entier et dédiée, dans `StatusHandler.circleTyping`.

> Extraire du manager un describe de 300 lignes n'était pas ce lot, et le cycle
> précédent avait tranché la même question dans le même fichier (#21086 : « le
> site d'appel est écrit en clés GROUPÉES, et le fichier revient exactement à
> 3 555 »). **Un budget qui force à choisir ce qui vit dans le code et ce qui
> vit dans le journal est un budget qui fait son travail** — à condition de
> déplacer le raisonnement, jamais une propriété.

## L'audit adversarial, et le défaut BLOQUANT qu'il a trouvé

Le `CLAUDE.md` racine exige un audit adversarial avant fusion pour les lots de
contrôle d'accès. Il a confirmé le mécanisme (l'`except` par room traverse bien
le redis-adapter ; la borne par occupants est le sur-ensemble EXACT des
destinataires ; les deux moitiés devaient bouger ensemble) et rien cassé sur
cinq de ses sept angles. **Et il a trouvé un défaut ACTIF que ce lot
INTRODUISAIT.**

### C1 — la lecture ne REJETTE pas quand Redis tombe : elle PEND

`fetchSockets()` attend `serverCount()` — un `PUBSUB NUMSUB` sur le client pub —
**avant** d'armer son propre `requestsTimeout` de 5 s. Et ce client est posé avec
`maxRetriesPerRequest: null` (`redis-adapter.ts`) : avec la file hors-ligne
d'ioredis, une commande émise connexion coupée est mise en file INDÉFINIMENT.

**Mesuré deux fois** — par l'audit, puis indépendamment par moi, sur un vrai
`redis-server` tué en cours de route avec les options exactes de la
production : la commande est encore `pending` à **14 secondes**. Pas de rejet,
pas d'échéance.

Mon `try/catch` ne pouvait donc pas la voir, et le verdict fail-closed ne
s'armait jamais. Les conséquences, pendant toute une coupure Redis :

1. `handleTypingStart` / `handleTypingStop` restent EN VOL ;
2. **`handleSocketDisconnecting` bloque DANS son `try`, donc son `finally` ne
   tourne jamais** — et ce `finally` porte sa propre raison, écrite sur place :
   « a skipped delete leaks the socket's activeTypers entry (memory) while peers
   keep a phantom "typing…" indicator for a user who has left ». Les deux pertes
   qu'il existe pour empêcher sont exactement ce qu'on obtenait.

**Avant ce lot, le chemin de frappe ne touchait AUCUN Redis.** C'est le lot qui
l'y met, donc c'était à lui de borner — et il ne l'avait pas fait.

> **Un verdict fail-closed ne couvre que les issues qu'une promesse A.** La
> question à poser à toute garde bâtie sur un `try/catch` n'est pas « que
> fait-on d'une panne ? » mais **« cette panne se PRÉSENTE-t-elle comme un
> rejet ? »** — une attente infinie n'est ni un succès ni un échec, et c'est le
> seul des trois états qu'aucun `catch` ne nomme. Mon type SOMME séparait bien
> deux phrases (`keys` / `unproven`) ; il lui manquait de savoir que la
> troisième n'arrive jamais jusqu'à lui.

La réparation : `Promise.race` avec une échéance de 1 s et une troisième cause,
`'fetch-timeout'`. Une seconde est très au-dessus de tout ce qui a été mesuré
(924 µs au pire) et très en-dessous du filet de 15 s des trois clients ; elle
plafonne au passage le `requestsTimeout` de 5 s hérité sur un chemin chaud. La
promesse abandonnée par la course est enveloppée pour **ne jamais rejeter** —
un rejet sans écouteur termine le process sous le `--unhandled-rejections=throw`
par défaut de Node 22, et la règle du `void p` du `CLAUDE.md` vaut identiquement
d'une course qui détache.

**La mutation discriminante est directe** : retirer l'échéance fait **expirer
quatre témoins** au lieu de les faire échouer — le symptôme de production exact.

### Ce que l'audit a corrigé d'autre dans le même commit

- **C4 — quatre doc-comments rendus FAUX par le lot**, dont un qui porte la
  justification d'une décision voisine : celui d'`admitPersonalRooms` (#20817)
  citait « cinq endroits » du dépôt qui passent des socketIds à `.except()`, et
  après ce lot il n'en reste **aucun**. Ce même doc-comment écrit la règle qu'il
  venait d'enfreindre — « une justification fausse rend la décision irrévisable
  pour qui vient après ». Plus deux commentaires ORPHELINS, restés collés sur
  `normalizeConversationId` après le retrait de la dépendance qu'ils
  décrivaient, et le doc de `_broadcastUserStatus`, qui décrivait encore des
  socketIds.
- **C7 — `makeHandler` avait perdu son type** (`Record<string, any>`) : une
  option mal orthographiée compilait et retombait en silence sur la topologie
  par défaut, celle que le lot existe à distinguer de la vraie.
- **C2 — mon « sur-ensemble STRICTEMENT plus petit » est MESURÉ FAUX.** Le salon
  global fait de chaque compte un participant, donc `conversation:<global>`
  contient à peu près toute la grappe : les occupants y sont ÉGAUX aux
  connexions du nœud. La phrase est corrigée en « plus petit OU ÉGAL, l'égalité
  étant atteinte sur le salon global », et le dimensionnement de ce salon est
  #21124.

### Ce qu'il a trouvé et qui part en issue

| constat | issue |
|---|---|
| C2 — le salon global n'est pas dimensionné au-delà de 200 sockets | **#21124** |
| C3 — deux fenêtres de l'adaptateur rendent une lecture faussement PARTIELLE sans rejeter | **#21125** |
| C6 — la CI n'installe pas `redis-server`, donc le témoin du mécanisme se saute | **#21126** |
| C8 — trois REGISTRES de salon restent par processus (le filtre, lui, est en grappe) | **#21127** |
| C5 — l'énumération a rétréci, donc la course de #21084 gagne une classe | commentaire sur **#21084** |

### Et une leçon de PROCESSUS, parce qu'elle a failli coûter le lot

Pendant que l'audit tournait, un hook de fin de session m'a demandé de
committer et pousser des modifications non committées. Le diff — une ligne —
remplaçait le `return { kind: 'unproven', … }` de la socket innommable par un
`continue` : **fail-OPEN, la forme exacte du défaut que ce lot existe pour
fermer.** Il venait très probablement d'une mutation de l'auditeur, non
restaurée.

> **Un hook qui demande de committer n'est pas une revue de ce qu'il fait
> committer.** Le seul garde-fou est de lire le diff, chaque fois, et il n'y a
> pas de version de cette règle qui s'applique « sauf quand c'est pressé ».
> Deux mesures l'ont tranché en dix secondes : `git diff`, puis les témoins du
> fail-closed rejoués après revert.

## Preuve

| garde | verdict |
|---|---|
| le témoin CROSS-NŒUDS (`redis-server` réel, deux instances Socket.IO) | **ROUGE** avant (Bob, sur le nœud B, reçoit la frappe d'Alice que la loi lui refuse), vert après |
| son CONTRÔLE dans le même témoin (Carol, admise, sur le même nœud B) | reçoit — la non-remise à Bob n'est pas une diffusion morte |
| le MÉCANISME des quatre familles, dans les deux sens | `except(ROOMS.user(bob))` n'atteint pas Bob à distance ; `except(<socket.id local>)` l'atteint |
| mutation 1 — exclusion ramenée aux `socket.id` | **5 témoins ROUGES** (`circleTyping`) |
| mutation 2 — énumération ramenée à `connectedUsers` | **1 témoin ROUGE**, le seul qui nomme l'autre nœud |
| mutation 3 — une room non prouvée servie comme VIDE | **4 témoins ROUGES** sur les trois chemins, le contrôle restant vert |
| mutation 4 — l'ÉCHÉANCE retirée | **4 témoins EXPIRÉS** (10 s chacun), et non échoués : le symptôme de production exact |
| `src/socketio` + `src/__tests__/unit/socketio` + `src/__tests__/unit/handlers` | **358 suites / 4 831 témoins verts** |
| budgets de taille (prod + tests), `security`, `route-manifest`, `module-shadowing`, `detached-promise-catch-sweep`, `server-emit-door-sweep`, `audience-law`, `locationBlockExclusion`, `claude-md-paths-exist`, `jest-suite-count`, `journal-one-file-per-entry`, `lessons-numbering` | **62 suites / 499 témoins verts** |
| `tsc --noEmit` passerelle | 0 erreur |
| cliquet de types des tests (#6160, gate A) | **77 → 76**, le plafond tenu (l'excédent était à moi, voir ci-dessus) |

### Une mesure que j'ai faite FAUSSE, et comment je l'ai su

J'ai d'abord balayé `src/__tests__` en passant
`--testPathIgnorePatterns "src/__tests__/(integration|performance|e2ee)/"`, et
j'ai lu **six rouges**. Ce drapeau **REMPLACE** la liste du `jest.config.json`,
il ne s'y ajoute pas : il a donc RÉACTIVÉ cinq suites que le dépôt exclut
délibérément (`resilience/`, `password-reset`, `unit/StatusService`,
`unit/MaintenanceService`, `unit/encryption/shared-encryption`,
`dma-interoperability/`). Cinq des six rouges étaient des suites hors gate, et
la sixième est l'un des six `heif-convert` que le `CLAUDE.md` racine documente
comme un manque d'ENVIRONNEMENT.

Je ne l'ai pas vu en lisant les noms : je l'ai su en rejouant les cinq SEULES,
où jest a répondu « No tests found » **en imprimant sa liste d'exclusion** — qui
les contenait toutes les cinq.

> **Un drapeau de portée qui porte le même nom qu'un réglage de config le
> REMPLACE.** Une mesure est une affirmation sur ce qu'on a lancé (leçon du
> cycle #21086) ; celle-ci était une affirmation sur une portée que je croyais
> RESTREINDRE et que j'avais ÉLARGIE. Le tri en trois tas du dépôt — ce que le
> lot casse / ce que l'environnement ne fournit pas / ce que la charge fabrique
> — a besoin d'un quatrième tas quand c'est la COMMANDE qui est fausse, et
> celui-là ne se trie pas, il se relance.

### Le tri des rouges du tronc, sous la config du DÉPÔT

Deux rouges, tous deux triés avec leur discriminant — aucun n'est à ce lot.

| suite | tas | discriminant |
|---|---|---|
| `unit/services/UploadProcessor.heif-conversion` | **ENVIRONNEMENT** | `command -v heif-convert` ⇒ ABSENT (comme `avifenc` et `jpegtran` ; seul `ffmpeg` est là). C'est l'un des six que le `CLAUDE.md` racine documente |
| `tsc-never-loaded-tests-ratchet` | **CONTENTION** | **VERT joué seul** (2 témoins, plafond de 76 tenu). Dans le tronc, c'est son PREMIER témoin qui tombe — « la commande voit bien un corpus substantiel » — sur `Received: 0` : son `tsc` enfant, qui demande un tas de 8 Go, est mort sans rien produire |

Le second mérite d'être dit pour lui-même : **le cliquet a rendu une mesure
FAUSSE (zéro erreur) et son propre garde-fou l'a attrapée plutôt que de
verdir.** C'est exactement ce que le cycle précédent avait consigné de lui, et
c'est la forme qu'on veut d'un instrument : *une commande cassée rendrait zéro
erreur et passerait au vert*, donc le cliquet borne sa propre mesure par un
plancher de bruit attendu.

**Tout rejoué sur l'arbre FUSIONNÉ** (doctrine #18654) : `origin/dev` à
`41a090c11` est fusionnée dans la branche, sans conflit — aucun des 20 fichiers
qu'elle apporte n'est touché par ce lot. Branche partie de `origin/dev` à
`d89ee30bb` et contenant `41a090c11`.

## Suivi

- **#21082 est SOLDÉE dans sa partie « borne »** : la piste qu'elle instruisait
  est prise, et son coût mesuré ci-dessus. Ce qu'elle demandait d'autre — le
  `explain()` du `$in` résiduel sur `Participant` — reste ouvert : le `$in` a
  RÉTRÉCI mais il existe toujours, et aucun plan n'a été lu.
- **Le coût à deux nœuds est à relire avant la seconde passerelle** (#9232) :
  924 µs par appel sur une room de 200 sockets, et un `requestsTimeout` de 5 s
  qui se traduit en refus de diffuser.
