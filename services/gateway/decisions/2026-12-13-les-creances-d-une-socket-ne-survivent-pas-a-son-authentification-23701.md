## Les créances d'une socket ne survivent pas à son authentification (#23701)

**2026-12-13.** Cycle 288 de l'amélioration continue du temps réel, suite du
cycle 286 (#23700) qui a nommé ce suivi. Le milestone est « Un invariant de salon
dit exactement ce qu'il couvre, filtre et registre distingués ».

### Le fait, mesuré dans la version installée

`@socket.io/redis-adapter@8.3.0` répond à `FETCH_SOCKETS` en sérialisant le
`handshake` COMPLET de chaque socket de la room, moins le seul `sessionStore` :

```js
const { sessionStore, ...handshake } = socket.handshake;
return { id: socket.id, handshake, rooms: [...socket.rooms], data: socket.data };
```

Et `handshake.auth` est exactement où les trois clients posent leurs créances
(`auth: { token, sessionToken }`, mesuré côté web), `handshake.headers` portant
`authorization`, `cookie` et `x-session-token`. **Chaque `fetchSockets()`
inter-nœuds publiait donc, en clair sur le canal pub/sub Redis, le JWT et le
jeton de session de chaque socket de la room lue** — et `clusterViewersOf`
(#23599) lit délibérément la room de CONVERSATION, celle dont le dépôt dit
qu'elle contient à peu près toutes les sockets de la grappe dans le salon global
(#21124).

Le mécanisme est ANTÉRIEUR à tout lot récent ; ce que #23599 a changé est la
FRÉQUENCE et la ROOM. À N = 1, l'adaptateur s'arrête à `numSub <= 1` et ne publie
jamais : **la surface est LATENTE**, et elle s'ouvre le jour où la seconde
passerelle monte (#9232) — c'est-à-dire dans le lot qui aura le moins envie de
s'arrêter pour elle.

### La décision

**La passerelle ne contrôle pas ce que l'adaptateur publie** — cette
sérialisation vit dans son état privé, et la corriger demanderait un correctif
amont ou un fork (même famille que #21507). **Elle contrôle ce que le handshake
CONTIENT au moment où il est lu.**

Les créances n'ont de raison d'être dans le handshake que pendant
l'authentification. Mesuré : les quatre sites qui les extraient
(`extractJWTToken`, `extractSessionToken` et ses deux autres appels) vivent tous
dans la porte d'authentification. Le handshake est donc assaini en SORTANT de
cette porte — site unique `socketio/utils/handshake-credentials.ts`,
`scrubHandshakeCredentials`, appelé par le `finally` de
`AuthHandler.handleTokenAuthentication`.

**Ce `finally` est le seul endroit qui couvre 100 % des sockets** :
`_setupSocketEvents` appelle cette porte inconditionnellement à chaque
`connection`, et c'est son unique appelant de production (mesuré sur tout le
dépôt). Le `finally` couvre ses trois sorties — succès, refus, et la branche
« socket sans token » où il ne retire rien.

### Une liste BLANCHE, et c'est la leçon 261 qui la décide

Retirer `token`, `authToken`, `sessionToken`, `authorization`, `cookie` et
`x-session-token` serait une liste NOIRE. Une liste noire porte la seconde
affirmation que personne ne vérifie — « ce sont LES créances » — et elle devient
fausse le jour où un client en annonce une septième, **en silence, le silence
ayant la forme d'une autorisation**.

Ce module énumère donc ce qui est **LU**, jamais ce qui est secret :

| ce qui reste | qui le lit | quand |
|---|---|---|
| `auth.client` | `readClientSessionAuth`, `readSocketVersionClaim` | pendant l'authentification |
| `auth.capabilities` | `readClientCapabilities` | **APRÈS**, sur une socket DISTANTE |
| `headers['x-forwarded-for']` | `attestedSocketAddress` | **APRÈS** |

Les deux lignes `APRÈS` sont les deux raisons pour lesquelles le handshake ne
peut pas être vidé en bloc, et aucune ne se devine :

- **`auth.capabilities` est lu sur le RÉSULTAT d'un `fetchSockets()`**
  (`callRoomRecipients`, `socketio/call-live-frame-events.ts`) — donc sur la
  charge même que ce lot assainit. Le vider ferait cesser l'émission de
  `call:frame-selected` vers les clients qui savent la tenir.
- **`headers['x-forwarded-for']` est lu par l'authentification MANUELLE**, qui
  arrive APRÈS la porte automatique : sans lui, le seau d'anti-bourrage de
  créances recompterait toute la planète dans l'adresse de Traefik (#9608, P3).

`query` n'a AUCUN lecteur (mesuré dans la passerelle et dans `packages/shared`,
et Socket.IO n'en relit rien après avoir bâti le handshake) : il part en entier,
un client pouvant y écrire `?token=`.

### Le retrait REMPLACE, il ne mute pas

`buildHandshake` pose `headers: this.request?.headers || {}` : **le handshake
PARTAGE la référence des en-têtes de la requête HTTP.** Supprimer des clés
muterait la requête elle-même. Chaque champ reçoit donc une COPIE filtrée, et un
témoin le garde.

### Le retrait ne JETTE jamais, et ce n'est pas une politesse

Son unique appelant est un `finally` dans une promesse que `_setupSocketEvents`
lance **sans `await` et sans `.catch`**. Un throw y deviendrait un rejet SANS
ÉCOUTEUR, donc la fin du processus sous le `--unhandled-rejections=throw` par
défaut de Node 22 — **toute la passerelle tombée pour un champ absent**
(leçon 230). D'où la totalité de `onlyServed` : un champ qui n'est pas un objet
est laissé TEL QUEL, jamais remplacé.

Et le cas n'est pas théorique : `handshake.auth` est bâti depuis la charge CONNECT
du client, donc il est nullish quand le client n'annonce rien — ce que
`extractJWTToken` dit déjà par son `?.`.

### Ce que ce lot ne ferme PAS, nommé

- **La fenêtre de l'authentification.** Entre la connexion et la fin de la porte,
  les créances sont encore dans le handshake, et un `fetchSockets()` concurrent
  venu d'un autre nœud les publierait. **Aucune écriture ne peut la fermer** :
  les créances doivent être LÀ pour être lues, et les déplacer dans `socket.data`
  serait PIRE — l'adaptateur publie `data` aussi. La fenêtre est désormais bornée
  par la durée d'une porte d'authentification, là où elle était bornée par la vie
  entière de la socket.
- **Ce que l'adaptateur ajoute de son propre chef.** Ce lot borne la part du
  handshake que le dépôt CONTRÔLE ; `rooms` et `data` voyagent toujours, et le
  reste du handshake (`address`, `url`, `time`) aussi. Ce sont des métadonnées,
  pas des créances.
- **La confidentialité du canal lui-même** reste une décision d'exploitation —
  TLS, `requirepass`, isolation réseau. #9232 déclare déjà « ni base, ni Redis,
  ni réseau, ni secrets » partagés entre staging et production ; ce lot ne la
  remplace pas, il retire ce qui n'a pas à être sur le canal même protégé.

### Preuve

- `socketio/utils/__tests__/handshake-credentials.test.ts` — **13 témoins**. Le
  témoin central ne regarde pas l'objet en mémoire mais **ce que l'adaptateur
  PUBLIE** : il recopie la ligne de l'adaptateur et cherche les créances dans le
  JSON qui en sort. Un témoin l'accompagne qui prouve que, AVANT le retrait, cette
  même charge LES PORTE — sans quoi le premier ne prouverait rien.
- `__tests__/security/handshake-served-keys-sweep.test.ts` — **6 témoins**, le
  cliquet des LECTEURS. Une liste blanche trop large se voit (une créance
  repasse) ; une liste blanche trop ÉTROITE ne se voit pas — le lecteur reçoit
  `undefined`, et `readClientCapabilities` rend l'ensemble VIDE sans une ligne de
  journal. **C'est un vert qui ne pose aucune question**, et c'est la raison
  d'être du cliquet. Chaque site déclare ses CLÉS et QUAND il lit ; un site
  `apres-auth` dont une clé n'est pas servie rougit.
- **ROUGE PROUVÉ neuf fois**, chaque mutation rendant un ensemble différent :
  retrait inerte ⇒ 2 ; `token` dans la liste blanche ⇒ 1 ; muter au lieu de
  remplacer ⇒ 1 ; `capabilities` hors liste ⇒ 1 (puis 1 au cliquet) ;
  `x-forwarded-for` hors liste ⇒ 1 ; clé lue non déclarée ⇒ 1 ; lecteur neuf dans
  un fichier non inventorié ⇒ 1 ; portée du balayage cassée ⇒ 2.
