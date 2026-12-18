# Cycle 306 — une frappe en vol quand sa socket part laissait une entrée pour la vie du processus (#24541, #24542)

**Date** : 2026-12-18 · **Branche** : `claude/exciting-planck-9b3vnq` ·
**Issues** : #24541 (le défaut), #24542 (le découpage qui lui fait la place) ·
**Suivi ouvert** : #24545 · **Lot précédent** : cycle 305 (#23990, #23991)

## D'où vient le lot

Le cycle 305 a livré la file des verbes de frappe et, dans le même commit, une
justification écrite pour ce qu'il laissait DEHORS :

> *« il balaie `activeTypers` pour CETTE socket, donc un démarrage encore en vol
> qui écrira ensuite laisse une entrée que le prochain arrêt — ou la déconnexion
> suivante — ramasse. Le pire cas est celui d'avant ce lot, borné aux 15 s du
> filet client. »*

**Il n'y a ni prochain arrêt ni déconnexion suivante.** La socket est morte, son
`socket.id` est unique à la connexion, et plus aucun verbe ne portera cette clé.
Les deux seuls effaceurs d'`activeTypers` — `_untrackTyping` et le `finally` du
balayeur — exigent tous deux une socket encore là, et `_evictStale` (30 s) ne
balaie que l'étranglement et le cache d'identité. La carte n'a ni borne ni
balayeur.

Le pire cas n'était donc pas borné à 15 s : **une entrée par socket, pour la vie
du processus**.

Le lot n'a pas été trouvé en relisant ce commentaire par hasard. Il a été trouvé
en posant à tous les verbes de socket la question de **#23885** — *« quel autre
verbe ouvre un état par socket APRÈS ses lectures ? »*. #23885 avait fermé
exactement cette forme pour `handleLiveLocationStart`, dans ces mots : *« une
socket morte PENDANT ces lectures a donc déjà été ramassée quand le verbe
revient »*. Il n'avait pas balayé ses frères.

## Le balayage, et ses TROIS disciplines

Cinq registres par socket vivent dans `socketio/`. Trois disciplines les
tiennent, et une seule ne tenait rien.

| registre | son balayeur de départ | verdict |
|---|---|---|
| `StatusHandler.activeTypers` | async, **hors file par décision** | **le défaut** |
| `ConversationViewingHandler` (`bySocket`, `pendingBySocket`) | async, **même file** que ses verbes | clos par la file |
| `AfterReadDepartureTracker` (`sockets`, `viewStarts`, `pendingOpenings`) | async, même file, **tous** ses points d'entrée | clos par la file |
| `LocationHandler` (sessions de partage) | **synchrone à dessein** | clos par #23885 |
| `PresenceForeground` (`hidden`) | **synchrone de bout en bout** | clos par le synchronisme |

> **La discipline qui ferme ce défaut n'est jamais celle du handler voisin.**
> Trois mécanismes différents rendent la même propriété, et aucun n'est
> généralisable aux deux autres : la file de `ConversationViewingHandler` ne
> conviendrait pas à la frappe (elle ferait diffuser la rétractation après la
> sortie des rooms), et le synchronisme de `LocationHandler` ne conviendrait pas
> non plus (la frappe DOIT lire la base pour vérifier l'appartenance). C'est
> pourquoi le balayage ne pouvait pas se faire en cherchant un motif de code.

**Et il en reste un SIXIÈME, plus cher, consigné en #24545** : les cartes de
connexion elles-mêmes. `_registerUser` est synchrone — son doc-comment raisonne
sur la course et il a raison *à l'intérieur du bloc* — mais il est APPELÉ après
les lectures de `handleTokenAuthentication`, et `handleDisconnection` sort tout
de suite quand `socketToUser` est muet, c'est-à-dire exactement l'état d'une
socket pas encore enregistrée. `connectedUsers.has(clé)` étant **la porte de
livraison**, la conséquence n'est pas seulement un compte « en ligne » pour
toujours : c'est un message livré en direct **au lieu d'entrer dans la file
hors-ligne**. Instruit, non mesuré — donc une issue, pas une ligne de ce lot.

## La mesure, et ce que chaque témoin a vu

Le témoin ROUGE a été écrit avant la première ligne de correctif, et il a
confirmé ce que l'issue annonçait comme INSTRUIT. Mais c'est la table des
MUTATIONS qui porte la leçon du cycle :

| mutation | pastille fantôme | **rétention** | fail-closed | socket vivante |
|---|---|---|---|---|
| la garde RETIRÉE (le code de `dev`) | ✕ | ✕ | ✕ | ✓ |
| la garde posée **APRÈS** l'écriture | **✓** | **✕** | ✓ | ✓ |
| la garde défensive (`!== false`) | ✓ | ✓ | **✕** | ✓ |
| l'arbre livré | ✓ | ✓ | ✓ | ✓ |

La deuxième ligne est le cycle entier. **Un correctif qui ne tairait que la
diffusion rendrait le symptôme VISIBLE invisible et laisserait la rétention
intacte** — et le témoin de la pastille, celui qu'on écrit spontanément parce
qu'il décrit ce qu'un utilisateur voit, serait resté VERT en le disant.

C'est la raison d'être du second témoin, et sa forme mérite d'être dite : c'est
une **SONDE**, pas une séquence. On redemande au handler ce qu'il garde de la
socket partie, et sous le défaut il répond en retractant la pastille de
quelqu'un qui est parti depuis longtemps — **la rétention répond elle-même à la
question qu'on lui pose**. Aucune observation des émissions n'aurait pu la voir.

## Deux instruments que le lot a dû faire exister

**`socketStillAlive` est désormais partagé** (`socketio/utils/socketStillAlive.ts`).
Il était `callerSocketStillAlive`, à un seul appelant — et *« un helper à un
appelant ne garde pas une règle : il documente qu'un site l'applique »*. Ce qui a
déménagé est la RÈGLE (la mécanique de `connected` dans `Socket._onclose`, la
polarité fail-closed, la place avant l'écriture) ; ce qui est resté chez
`liveLocationCaller` est ce qui n'appartient qu'à ce verbe-là — ses six lectures,
ses huit heures de position figée, et son ordre de préemption.

**Le cache d'identité est sorti en unité** (#24542), parce que `StatusHandler`
était à 990 lignes pour un plafond dur de 1000 et que le correctif en demandait
quinze : *« on extrait d'abord, on ajoute ensuite »*. **990 → 916 → 935.** C'est
le candidat que le cycle 305 avait nommé, et il répond à une question qui n'a
rien à voir avec les verbes de frappe — deux tables, deux espaces de noms, et un
ordre de nom d'affichage.

## L'erreur de méthode du cycle, et c'est la leçon

Trois témoins de l'ancien cache atteignaient `(handler as any).identityCache`
**comme une `Map` nue**. En les portant sur la porte de l'unité, l'un d'eux s'est
révélé inécrivable par la porte, et pour une raison instructive : `BoundedTtlCache.set`
**balaie déjà les périmées** quand il insère à capacité, et `get` périme à la
lecture.

> **Aucune réponse servie ne distingue une minuterie de ménage BRANCHÉE d'une
> minuterie DÉBRANCHÉE.** Ce que l'éviction périodique rend n'est pas de la
> fraîcheur — la fraîcheur est déjà tenue par deux autres mécanismes — c'est de
> la **MÉMOIRE**. Un témoin qui n'interroge que des valeurs ne peut donc pas
> tomber, et c'est exactement pourquoi l'ancien témoin lisait `cache.size` : il
> n'avait pas le choix, et personne n'avait écrit qu'il ne l'avait pas.

D'où les deux moitiés livrées, chacune chez elle : `TypingIdentityCache.size`,
un diagnostic au même titre que `SocketRateLimiter.getTrackedCount`, qui porte
dans son doc-comment la raison pour laquelle il existe ; et une couture
`identityCache` dans les dépendances du handler, pour que l'APPEL de la minuterie
soit observable là où il est décidé. Les deux tombent sous leur mutation (D et
E), et sans elles la propriété n'était gardée par personne.

## Preuve

| gate | résultat |
|---|---|
| témoins #24541 sur `dev` NU | **3 rouges / 4** — la pastille part dans une room quittée, et le handler garde encore l'entrée |
| témoins #24541 avec le correctif | **4 verts** |
| mutation « la garde retirée » | 3 rouges |
| mutation « la garde APRÈS l'écriture » | **1 rouge** — la rétention, et elle seule |
| mutation « la garde défensive `!== false` » | 1 rouge — le fail-closed, et lui seul |
| mutation « la minuterie ne balaie plus le cache d'identité » | 1 rouge |
| mutation « `evictExpired` ne retire rien » | 1 rouge |
| suite neuve `typingIdentityCache-24542` | **9 verts** |
| familles `StatusHandler\|typing\|LocationHandler\|liveLocation\|serial-queue\|AuthHandler\|presence\|Viewing\|AfterRead\|file-size-budget` | **104/104 suites, 1 243/1 243 témoins** |
| `gateway-file-size-budget` | vert, **sans nouvelle entrée dans la dette héritée** |
| `tsc --noEmit` passerelle | vert |

**Quatre harnais ont dû être complétés**, et c'est la conséquence voulue d'une
garde fail-closed sur la DÉCLARATION de la socket : trois suites écrivaient leur
propre double sans `connected`, la fabrique partagée ne le posait pas. *C'est le
harnais qu'on complète, jamais la garde qu'on relâche.*

## Dimensions (treize)

| dimension | état |
|---|---|
| **Optimisation mémoire** (3) | mûre — plus aucune entrée orpheline d'`activeTypers`, et la seule observation possible de l'éviction périodique est désormais sous témoin |
| **Fluidité** (4) · **Expérience utilisateur** (8) | mûres — aucune pastille « écrit… » ne s'allume dans une room que la socket a quittée |
| **Maintenabilité** (11) | mûre — la règle de la socket vivante est partagée par ses deux appelants, le cache d'identité sort en unité, et trois témoins cessent de lire un champ privé par un cast |
| **Complétude** (13) | **partielle** — cinq registres sur six sont clos ; le sixième (les cartes de connexion) est MESURÉ comme non gardé et ouvert en **#24545**, instruit et non mesuré |
| les huit autres | sans objet — aucune surface, aucune route, aucune donnée, aucun contrat de fil changé |
