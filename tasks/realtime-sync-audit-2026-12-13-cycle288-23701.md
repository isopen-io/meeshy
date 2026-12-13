# Cycle 288 — les créances d'une socket ne survivent pas à son authentification (#23701)

## D'où vient ce lot

Du suivi nommé par les cycles 286 et 287, qui laissaient DEUX issues ouvertes de
la famille #23599 : **#23699** (la fraîcheur d'un sac sur un nœud bloqué) et
**#23701** (le `handshake` que l'adaptateur publie). Les deux étaient LIBRES
(`node scripts/ci/lot-libre.mjs`).

**#23701 a été pris, et le choix se justifie par l'état des deux issues.**
#23699 est marquée LATENTE par sa propre issue et demande de CONCEVOIR autre
chose — un horodatage par entrée avec sa péremption, ou rendre la file `inOrder`
non bloquante, ce qui touche l'ordre des gestes (#9052). #23701 a une direction
écrite, une surface de sécurité, et un critère de fin vérifiable.

C'est le sixième lot de la famille ouverte par le constat C8 de l'audit de
#21081.

## Le défaut

L'adaptateur Redis répond à `FETCH_SOCKETS` en sérialisant le `handshake`
COMPLET de chaque socket de la room, moins le seul `sessionStore` — et
`handshake.auth` est exactement où les trois clients posent leurs créances.
Chaque lecture de grappe publiait donc le JWT et le jeton de session de chaque
socket de la room lue, en clair sur le pub/sub.

Le détail qui donne sa taille au défaut : `clusterViewersOf` lit la room de
CONVERSATION, celle qui contient à peu près toutes les sockets de la grappe dans
le salon global (#21124).

**LATENT à N = 1** : l'adaptateur s'arrête à `numSub <= 1` et ne publie jamais.
La surface s'ouvre avec la seconde passerelle (#9232).

## Les quatre choses que ce lot a apprises

### 1. Une liste NOIRE de secrets porte l'affirmation que personne ne vérifie

La réparation naturelle est d'énumérer les créances — `token`, `authToken`,
`sessionToken`, `authorization`, `cookie`, `x-session-token`. C'est une liste
noire, et c'est la leçon 261 dans sa forme la plus coûteuse : sa seconde
affirmation (« ce sont LES créances ») devient fausse le jour où un client en
annonce une septième, **et son silence a la forme d'une autorisation**.

La liste BLANCHE énumère ce qui est **LU**, et c'est une affirmation d'une autre
nature : elle est vérifiable par un balayage, parce que les lecteurs sont dans
le dépôt alors que les secrets sont chez les clients.

> **Devant une donnée à retirer, demander qui la LIT, jamais ce qu'elle
> contient.** La première question se répond par une commande et se garde par un
> cliquet ; la seconde se répond par une énumération qui vieillit.

### 2. Les deux raisons de ne pas vider le handshake en bloc ne se devinent pas

Elles ont dû être CHERCHÉES, et chacune aurait rendu une panne muette :

| ce qui doit rester | qui le lit | ce qu'un vidage aurait cassé |
|---|---|---|
| `auth.capabilities` | `callRoomRecipients`, **sur un résultat de `fetchSockets()`** | `call:frame-selected` cesse d'être émis aux clients qui savent le tenir |
| `headers['x-forwarded-for']` | `attestedSocketAddress`, dans l'authentification MANUELLE | le seau d'anti-bourrage recompte toute la planète dans l'adresse de Traefik |

La première est la plus instructive : **un lecteur du handshake peut lire une
socket DISTANTE**, donc lire la charge même qu'on assainit. Chercher « qui lit ce
handshake ? » dans la porte d'authentification seule aurait rendu une réponse
complète et fausse.

### 3. Le retrait ne peut pas JETER, et la raison est à deux fichiers de là

`scrubHandshakeCredentials` est appelé par un `finally`, dans une promesse que
`_setupSocketEvents` lance **sans `await` et sans `.catch`**. Un throw y serait
un rejet SANS ÉCOUTEUR, donc la fin du processus sous Node 22 — **toute la
passerelle tombée pour un champ absent** (leçon 230).

Et le champ absent n'est pas théorique : `handshake.auth` est bâti depuis la
charge CONNECT, donc nullish quand le client n'annonce rien — ce que
`extractJWTToken` dit déjà par son `?.`. **Le premier jet jetait**, et ce sont
52 témoins de sept suites qui l'ont dit, sous la forme d'un double de handshake
partiel (`{ auth: { token } }`, sans `headers` ni `query`).

> Un double partiel a d'abord ressemblé à une dette de harnais. C'était la
> production qui avait raison : les suites modélisaient fidèlement un handshake
> dont les champs peuvent manquer. **Avant de corriger un double qui rougit,
> demander si c'est lui qui se trompe.**

### 4. Un témoin de ce lot ne peut pas vivre sur l'objet en mémoire

La propriété à garder n'est pas « `socket.handshake` est propre » mais « la
charge PUBLIÉE est propre ». Le témoin central recopie donc la ligne de
l'adaptateur et cherche les créances dans le JSON qui en sort — et il est
accompagné d'un témoin qui prouve que, AVANT le retrait, cette même charge LES
PORTE. Sans ce second, le premier n'attesterait rien.

**Et la polarité du cliquet est l'inverse de celle du témoin.** Une liste blanche
trop LARGE se voit : une créance repasse, le témoin tombe. Une liste blanche trop
ÉTROITE ne se voit pas — le lecteur reçoit `undefined`, `readClientCapabilities`
rend l'ensemble VIDE, et la passerelle cesse d'émettre sans une ligne de journal.
**C'est un vert qui ne pose aucune question**, et c'est tout ce pour quoi le
cliquet des lecteurs existe.

## Gates

- `npx tsc --noEmit` : 0.
- Famille `socketio` ENTIÈRE : **387 suites / 4 850 témoins** verts.
- Famille d'authentification et de handshake (`AuthHandler`, `socket-identity`,
  `attested-address`, `call-live-frame`, `handshake`) : **24 suites / 243
  témoins** verts.
- **19 témoins neufs** — 13 de comportement, 6 au cliquet des lecteurs.
- **ROUGE PROUVÉ neuf fois, chaque mutation rendant un ensemble DIFFÉRENT** :
  retrait inerte ⇒ 2 · `token` dans la liste blanche ⇒ 1 · muter au lieu de
  remplacer ⇒ 1 · `capabilities` hors liste ⇒ 1 au témoin et 1 au cliquet ·
  `x-forwarded-for` hors liste ⇒ 1 · clé lue non déclarée ⇒ 1 · lecteur neuf dans
  un fichier non inventorié ⇒ 1 · portée du balayage cassée ⇒ 2.
- `AuthHandler.ts` : **1 005 lignes** (999 avant le lot) — et **ce paragraphe
  était FAUX quand il a été écrit.** Il raisonnait depuis la directive du
  `CLAUDE.md` (« sous le plafond dur de 1 200 ») sans voir que
  `src/__tests__/gateway-file-size-budget.test.ts` (#4426) pose `MAX_LINES = 1000`
  et refuse tout fichier hors de la dette héritée au-dessus du seuil. **La CI de
  `dev` est passée au ROUGE sur la fusion de ce lot** (`f16f2f645`, tranche
  gateway 3/3, règles 1 et 3).

  Corrigé le même jour par EXTRACTION — pas par un regel, l'inventaire de la
  dette portant écrit qu'il « ne se regèle PAS à la hausse » : l'étiquette de
  session d'un socket est partie dans `attachSocketSessionId.ts`, et le fichier
  est revenu à **960 lignes**. Le découpage complet reste **#23763**.

  La leçon est écrite, et c'est une RÉCIDIVE de la veille :
  `tasks/lessons/une-directive-dit-l-intention-un-cliquet-dit-la-regle.md`.

## Ce qui reste, nommé

- **La fenêtre de l'authentification** — entre la connexion et la fin de la
  porte, les créances sont encore là. **Aucune écriture ne peut la fermer** :
  elles doivent être là pour être lues, et les déplacer dans `socket.data` serait
  PIRE, l'adaptateur publiant `data` aussi. Bornée désormais par la durée d'une
  porte, là où elle l'était par la vie entière de la socket.
- **#23699** reste ouverte, et reste LATENTE : c'est le dernier suivi de la
  famille #23599, et il demande de concevoir une péremption ou de toucher à
  l'ordre des gestes.
- **#23692** reste ouverte par décision mesurée.
- **Le découpage d'`AuthHandler.ts`** (1 005 lignes) est ouvert : **#23763**.
