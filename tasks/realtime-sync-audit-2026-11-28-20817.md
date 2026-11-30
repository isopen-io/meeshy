# 2026-11-28 — Un `try/catch` autour d'un `allSettled` est un no-op (#20817)

**Date** : 2026-11-28 · **Branche** : `claude/exciting-planck-5wcfae` · **Issue** : #20817

**À la suite de** : l'audit adversarial de #20779, qui a trouvé ce défaut en
chemin et l'a ouvert à part — « c'est une autre famille : l'ADMISSION d'une
socket, pas la diffusion ». Ce lot est donc le PREMIER de la série de novembre
qui part d'une issue déjà instruite plutôt que d'un relevé neuf, et c'est
l'essentiel de ce qu'il mesure : **l'issue avait raison sur le défaut, et son
analyse laissait trois arbitrages ouverts dont deux ne se tranchent pas comme
elle le suggérait.**

## Le défaut

`AuthHandler._authenticateJWTUser` joignait les deux rooms personnelles ainsi :

```ts
try {
  if (user.id && typeof user.id === 'string') {
    await Promise.allSettled([
      socket.join(ROOMS.user(user.id)),
      socket.join(ROOMS.feed(user.id)),
    ]);
  }
} catch (error) {
  logger.error('failed to join personal rooms (JWT auth)', { userId: user.id, error });
}
```

**`Promise.allSettled` ne rejette JAMAIS.** Un `socket.join` refusé serait
« settled as rejected », son issue jetée, le `catch` incapable de se déclencher,
et le `logger.error` qu'il porte ne sortirait jamais : la socket entrerait dans
`connectedUsers` **sans sa room `user:` et sans la moindre trace**.

**Au CONDITIONNEL, et c'est l'audit adversarial du lot qui l'a imposé.**
`Socket.join` délègue à `Adapter.addAll`, qui est **SYNCHRONE**, ne rend rien et
ne lève pas (`socket.io-adapter`, in-memory) — et `@socket.io/redis-adapter`
**n'override pas `addAll`** : il n'utilise Redis que pour le pub/sub de
diffusion. Vérifié dans `node_modules`, puis relu par moi. **Avec les
adaptateurs de ce dépôt, `socket.join` ne peut donc pas rejeter**, et ce lot est
un durcissement préventif — pas la fermeture d'une fuite vécue.

L'issue #20817 supposait l'inverse (« sous l'adaptateur Redis, il peut
échouer ») : c'est sa prémisse de MÉCANISME qui est fausse, pas son constat de
code, qui est exact. Et le vrai mode de panne d'un `addAll` asynchrone ne serait
pas une socket sans room : `Socket._onconnect` appelle `this.join(this.id)` sans
`await` ni `.catch`, donc un rejet y tuerait le process (leçon 230) **avant**
qu'`AuthHandler` ait l'occasion de refuser.

> **Annoncer une panne qu'on n'a pas mesurée coûte la confiance dans les cycles
> où il y en a une** (cycle 103). Ce journal l'avait écrite au passé de
> l'indicatif, sur la foi de l'issue, et c'est le seul point sur lequel l'audit
> a dit avoir douté de la sincérité du relevé.

C'est la famille « une garde conditionnée à ce qu'elle garde est un no-op »
(cycle 96), dans la variante qui la rend invisible : **la garde est
syntaxiquement présente, bien placée, et le collaborateur ne lève pas.** Le
dépôt CONNAÎT la propriété et l'écrit — dans le même fichier, 250 lignes plus
bas (« `joinConversationRoomsWithRetry` rend toujours une liste
(`Promise.allSettled` ne rejette pas) ») : la porte invitée en tenait compte pour
ses rooms de CONVERSATION, la porte inscrite pas pour ses rooms PERSONNELLES.

## Ce que la room `user:` décide, et pourquoi le sort des deux rooms diverge

Elle n'est pas une adresse de livraison : c'est **la clé par laquelle on
EXCLUT**. `exceptSeparated` porte sur les rooms `user:` (#20338, #20711), et
c'est ce qui retire un lecteur séparé de TOUTES les adresses d'une émission à la
fois. Une socket qui n'y est pas n'est retirée ni par `separated` ni par
`companionSilenced` : présente dans la room du post via `post:join`, elle reçoit
la charge COMMUNE — contenu du compagnon bloqué compris.

`ROOMS.feed` n'ancre AUCUNE exclusion (mesuré : les `separated` sont composés
par `ROOMS.user`, `separatedRooms.ts`). Les deux rooms ont donc deux sorts, et
le verdict les nomme séparément.

## Le point que l'issue laissait ouvert, et qui ne se tranche pas comme elle le suggérait

L'issue proposait trois formes, dont « réessayer, comme
`joinConversationRoomsWithRetry` le fait déjà » et « refuser la connexion ».
Elle ne disait pas laquelle, et c'est bien : la réponse dépend d'un fait qu'il
fallait aller chercher.

**Un MARQUEUR — la réponse de #16687 pour une room de conversation — est un
arbitrage de COÛT perdant, et non, comme ce journal l'a d'abord écrit, une
impossibilité mécanique.** La première rédaction affirmait qu'« `except()` opère
sur des NOMS DE ROOM, donc un marqueur porté par la socket n'est lisible par
aucune exclusion ». **Mesuré FAUX par l'audit** : Socket.IO met chaque socket
dans une room portant son propre id (`Socket._onconnect` → `this.join(this.id)`),
donc un `socket.id` EST un nom de room valide pour `except()` — et le dépôt
s'en sert déjà en cinq endroits (`StatusHandler` ×2,
`ConversationViewingHandler`, `MeeshySocketIOManager` ×2, dont un commentaire
qui l'écrit noir sur blanc : « un socket.id est aussi une room »).

Ce qui rend le marqueur perdant est le COÛT : il faudrait apprendre la
soustraction aux **24 sites d'`except`** du paquet, et il ne couvrirait toujours
pas les exclusions qui ne sont pas encore écrites. Le refus les ferme toutes,
d'un endroit. La décision ne change pas ; sa justification, si.

> **Une justification fausse rend la décision irrévisable pour qui vient
> après** — et celle-ci citait une propriété de `except()` que le dépôt
> contredit à cinq endroits. C'est exactement la forme contre laquelle
> `services/gateway/CLAUDE.md` met en garde deux fois : « un commentaire qui
> ÉNONCE une contrainte est une AFFIRMATION, et se vérifie comme telle ».

#16687 avait écrit,
à juste titre, que retenir l'inscription « troquerait un défaut contre trois »
(présence, `user:status`, nettoyage à la déconnexion) — mais cette phrase porte
sur une socket inscrite À MOITIÉ, pas sur une socket REFUSÉE, qui ne laisse rien
à nettoyer.

> **Deux défauts de la même forme — « une room n'a pas pu être rejointe » — ont
> des réparations OPPOSÉES, et ce qui les sépare n'est ni la gravité ni la
> population : c'est ce que le reste du système sait LIRE.** Une room de
> conversation décide d'une LIVRAISON, que la file hors ligne peut rattraper si
> on lui dit ; une room personnelle décide d'une EXCLUSION, que rien ne peut
> rattraper, parce que la mécanique de confidentialité ne connaît que des noms
> de rooms. Transposer la réponse de la jumelle aurait rendu un lot vert et une
> fuite intacte.

D'où l'arbitrage, écrit sur les deux sites :

| room | sort | pourquoi |
|---|---|---|
| `ROOMS.user` | **refus** (fail-closed), après réessais | seule forme qui EMPÊCHE la fuite au lieu de la signaler — et elle la ferme pour toute exclusion ancrée sur `user:`, y compris celles qui ne sont pas encore écrites |
| `ROOMS.feed` | **admission**, avec trace | aucune exclusion ne s'y ancre ; son échec coûte la fraîcheur du fil, qu'une lecture REST sert |

Le refus précède `_registerUser`, `markConnected`, `_attachSessionId`, la room
E2EE et l'annonce de présence : **aucun état de connexion n'est posé**. Il est
prouvé par un témoin qui assert ces absences, pas seulement la fermeture.

**« Rien à défaire » tout court serait faux, et l'audit l'a relevé** : une
écriture précède le refus sur la porte inscrite — `recordSessionClientInfo`,
détachée plus haut, qui range l'inventaire d'appareil (`appVersion`,
`platform`, `deviceName`, `osVersion`) sur la ligne de session. Elle n'est pas
défaite : idempotente, de même nature qu'au rafraîchissement de jeton, et sans
rapport avec l'état de connexion. Elle est **nommée** sur le site, parce qu'une
énumération de trois effets d'état ne conclut pas sur la charge entière.

## Ce que le refus coûte, mesuré AVANT de le choisir

Un refus n'est tenable que si le client rouvre. **Les trois clients ne se
valent pas**, et c'est une mesure, pas une supposition :

- iOS et Android portent la loi, en deux miroirs explicites —
  `SocketDisconnectPolicy.swift` / `.kt` : « une coupure décidée par le SERVEUR
  se rattrape ; Socket.IO ne relance rien, c'est à l'app de réarmer l'échelle ».
- **Le web n'a pas ce miroir** (`grep -rn "io server disconnect" apps/web/src`
  rend RIEN) : `reconnection: true` ne s'applique pas à une fermeture décidée
  par le serveur, et l'onglet ne rouvre qu'au prochain retour au premier plan ou
  réseau.

C'est une dette RÉELLE, trouvée en instruisant ce lot et ouverte comme telle
(**#20823**) : une loi à trois miroirs qui n'en a que deux, dont le troisième
est juste par accident pour deux motifs sur trois et faux pour le nôtre.
**L'audit demande qu'elle soit préalable à toute promotion en production**, pas
seulement ouverte, et c'est écrit sur le site du refus.

**Et le réessai n'absorbe PAS le cas fréquent** : la première rédaction de ce
journal et du doc-comment l'affirmait, sans l'étayer. Il est **sans délai** —
trois tentatives consécutives, hérité de `joinConversationRoomsWithRetry` — donc
il ne couvre qu'un refus qui cesse d'un appel à l'autre, jamais un creux de
quelques millisecondes. La constante est partagée, ce qui reste juste ; la
promesse qu'on lui prêtait, non.

**Une seconde réserve, mesurée par l'audit et ouverte en #20836** : le refus
étant POST-connexion, les deux clients natifs ont déjà remis leur plancher de
backoff à zéro (`backoff.reset()` au `connect`) quand il arrive — l'échelle ne
peut donc jamais monter, et il n'y a aucun limiteur de débit sur le chemin du
handshake. Soit ~1 Hz par appareil, trois lectures Mongo chacune, corrélé sur
toute la population. Latent pour la même raison que tout le lot : un `join` ne
peut pas échouer aujourd'hui.

Le refus porte un code — `ROOMS_UNAVAILABLE` — et il est mesuré INERTE chez les
trois clients : ils ne traitent que `ACCOUNT_DELETED`, `UPGRADE_REQUIRED`,
`SHARE_LINK_EXPIRED` et `GUEST_ACCESS_REVOKED` (`SessionRefusalSocketGuard` et
son miroir iOS). Il n'ordonne donc ni purge ni déconnexion de compte. Vérifier
cela AVANT d'émettre était la moitié du travail : un code mal choisi aurait
déconnecté un compte pour un accroc d'adaptateur.

## Le verdict a TROIS états, et le troisième n'est pas décoratif

La porte invitée ne demande pas de room de fil. Un booléen l'aurait dite
`false` — donc échouée, donc **tout invité refusé** — ou `true`, ce qui
affirmerait une jonction qui n'a pas eu lieu. `'not-requested'` est le `[]`
contre `undefined` de `joinUserConversations` (#16687) rejoué sur une room.

Et une clé VIDE **ou absente** est désormais un REFUS, pas une jonction :
`ROOMS.user('')` rend `'user:'` et `ROOMS.user(undefined)` rend
`'user:undefined'`, **une room PARTAGÉE par toutes les sockets dans ce cas, donc
une diffusion croisée**. C'est le risque réel, et il est plus simple que celui
que ce journal avait d'abord dramatisé (« le préfixe dont
`separatedCompanionSpectators` dérive l'identité d'un lecteur » : vrai, mais il
en tirerait un `readerId` vide que nul jeu de séparation ne contient, donc la
socket ne serait servie par personne).

La garde teste la forme FALSY, pas `=== ''` : l'ancien code portait
`if (user.id && typeof user.id === 'string')`, et la rétrécir aurait perdu
`undefined` pour économiser un `if`. Les deux portes tirent leur clé d'un
`select` Prisma qui projette `id`, donc le cas est inatteignable — c'est un
piège qu'on désarme, pas une panne qu'on répare.

## Le quatrième critère de l'issue, et ce qu'il a rendu

« Les autres `Promise.allSettled` enveloppés d'un `try/catch` du paquet sont
relevés — c'est un idiome, pas un site isolé, et un balayage le dira. »
`src/__tests__/allsettled-swallowed-failure-sweep.ts` en rend **deux**, et
**aucun des deux n'est le défaut** — ce qui ne les rend pas identiques :

| site | verdict | raison |
|---|---|---|
| `offlineParticipantQueue.ts` | **DÉCIDÉ** | chaque promesse porte son PROPRE `.catch` qui journalise ; le `catch` englobant NOMME ce qu'il garde (`Failed to fetch participants`), la lecture Prisma, qui rejette pour de bon |
| `MessageHandler.ts` | **PAS ENCORE INSTRUIT** (#20822) | le `try` est le corps du HANDLER, l'intention best-effort est écrite — mais aucun rejet n'est LU, donc une suppression d'octets qui échoue ne laisse AUCUNE trace |

Les deux inventaires sont SÉPARÉS, et ce n'est pas cosmétique : dans un
inventaire unique on lit toujours « décidé », et une dette y devient une
autorisation.

**Le discriminant retient DEUX conditions, et aucune ne suffit seule** —
l'issue est jetée (l'appel est l'expression entière de son instruction) ET le
`catch` contient du code. Sans la première, le balayage rendrait les dizaines de
sites qui LISENT leur tableau ; sans la seconde, les dizaines qui n'ont aucun
`try`. Dans les deux cas il mesurerait la POPULARITÉ de `allSettled` — l'erreur
du cycle 107, dont le balayage fut JETÉ plutôt que gelé. Six fixtures le
prouvent dans les deux sens, dont la forme CITÉE dans un commentaire.

**Ce qu'il ne voit pas est ÉCRIT** : un `allSettled` dont le tableau est lu mais
dont les `rejected` ne sont pas REGARDÉS (`results.map(r => r.value)`) porte le
même défaut, et aucune forme textuelle ne l'en distingue.

**Et « approximation par le bas » était faux — l'audit l'a mesuré en fabriquant
huit fixtures.** Le discriminant se trompait dans les DEUX sens :

| forme | verdict d'avant | cause |
|---|---|---|
| `if (x) await Promise.allSettled(jobs);` | faux NÉGATIF | un en-tête d'instruction sur la même ligne désarmait la remontée à `;{}\n` |
| `… else await Promise.allSettled(jobs);` | faux NÉGATIF | idem |
| `for (const g of groups) await Promise.allSettled(g);` | faux NÉGATIF | idem |
| `Promise.allSettled([a]),` sur sa ligne dans un `Promise.all([…])` | faux POSITIF | position d'ARGUMENT prise pour une instruction |

Les quatre sont fermées — en-têtes d'instruction dépouillés en amont, fin
d'instruction (`;` ou `}`) exigée en aval — et vivent en fixtures. **Le faux
POSITIF était le plus coûteux** : le cliquet interdisant d'inventorier sans
raison écrite, son auteur n'aurait eu AUCUNE réparation correcte à sa
disposition.

**Fait notable : l'élargissement n'a ajouté AUCUNE entrée à l'inventaire** (il
en rend toujours deux). La faille était donc dans la GARANTIE, pas dans
l'inventaire — le genre de trou qu'un cliquet vert ne signale jamais, et
qu'aucune relecture du dépôt n'aurait trouvé, puisqu'il n'y a rien à y voir.

> **« Approximation par le bas » est une AFFIRMATION, et elle se mesure.** Un
> doc-comment qui borne la portée d'un instrument se vérifie comme un compte ou
> un tri (cycle 94) — par des fixtures qui attaquent la borne, jamais en
> relisant l'intention.

## Deux frais payés en chemin, tous deux documentés par le dépôt

- **`npx tsc … | tail -5` a rendu `exit 0` sur un `tsc` qui ÉCHOUAIT** (un
  `TS6133` sur l'import devenu inutile). `services/gateway/CLAUDE.md` § « Un gate
  rend DEUX verdicts » le dit mot pour mot — « le code de retour d'un pipeline
  est celui de sa DERNIÈRE commande » — et le gate a été relancé sans pipe.
- **Le cliquet de la room du post (#20430) relève `ROOMS.post(` sur la source
  BRUTE, commentaires compris** : deux doc-comments de ce lot, qui CITENT la room
  pour expliquer la fuite, lui demandaient une entrée d'inventaire. La prose a
  été reformulée (la room se nomme sans sa parenthèse) plutôt que les fichiers
  déclarés — ils n'adressent pas cette room, et les y inscrire aurait pollué un
  inventaire d'ADRESSEURS. C'est l'exact symétrique de #20814 B2, où l'entrée
  d'un fichier était tenue par de la PROSE : ici c'est la prose qui FABRIQUE
  l'entrée. Noté sur place, dans les deux commentaires.

## Preuve

| gate | verdict |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` (sans pipe) | **0 erreur** |
| `join-personal-rooms.test.ts` | 7 verts |
| `AuthHandler.personal-rooms.test.ts` | 7 verts |
| `allsettled-swallowed-failure-sweep.test.ts` | 8 verts (2 cliquets + 6 fixtures) |
| `src/socketio` + `src/__tests__` | voir le commentaire de livraison de la PR |

**Le ROUGE est prouvé dans les deux sens** : 6/6 au module avant
implémentation, 4/7 sur `AuthHandler` (les trois verts étant les cas nominaux,
qui DOIVENT passer avant), et le cliquet du balayage devient **rouge sur l'arbre
réel** quand on y réintroduit la forme d'origine — mesuré, pas supposé.

**Deux témoins de #16687 ont dû être NARROWÉS, et il faut le dire** :
`porte_le_marqueur_quand_la_room_echoue_definitivement` et
`marque_aussi_la_porte_invitee` refusaient TOUTE room. Leur sujet est le
marqueur de CONVERSATION ; sous la règle neuve, un double aveugle fait REFUSER
la socket, et ces témoins mesureraient le refus au lieu du marqueur qu'ils
nomment. Le troisième témoin du même fichier filtrait déjà par room — c'est la
forme juste, généralisée.

## Les deux gates que la suite large a attrapés APRÈS l'audit

Ils sont la preuve de la leçon ci-dessous, et ils méritent d'être nommés : tous
deux ont été trouvés en rejouant la suite large **sur l'arbre final**, c'est-à-dire
après l'écriture du journal — exactement l'étape que l'ordre naturel du travail
saute.

**1. `AuthHandler.ts` est passé hors budget** (1 066 lignes), et le dépôt
interdit d'ajouter à un fichier hors budget : on extrait d'abord. L'extraction
suit la RESPONSABILITÉ — `admitPersonalRooms` rejoint le module qui porte déjà
la loi des deux rooms, et **le module qui DÉCIDE est celui qui REFUSE**. Les
deux portes n'en gardent que la question (`if (!(await admitPersonalRooms(…))) return;`).
Gain au-delà du budget : elles portaient la même réponse EN DOUBLE, doctrine
comprise. `AuthHandler.ts` repasse à 991 lignes.

**2. `server-emit-door-sweep` a refusé le module neuf**, et il avait raison :
il ÉMET, et il prenait le `Socket` NU de socket.io — la **CINQUIÈME forme** de
porte d'émission que `services/gateway/CLAUDE.md` documente, celle qui retombe
sur `DefaultEventsMap` et dont l'`emit` accepte n'importe quel nom sous
n'importe quelle charge. La réparation est de DÉRIVER, jamais de caster :
`PersonalRoomsSocket = ServerEmitSocket & { id, join, disconnect }`, une surface
structurelle que le `Socket` de production satisfait — c'est `tsc` au site
d'appel qui le prouve.

> **Un module extrait hérite des cliquets de sa NOUVELLE nature.** Tant que le
> refus vivait dans `AuthHandler`, il émettait à travers un socket que le
> fichier détenait déjà ; extrait, il devient un ÉMETTEUR à part entière, donc
> justiciable de la porte d'émission. Le cliquet n'a pas changé d'avis : c'est
> le lot qui a changé de forme, et il l'a fait au dernier moment, pour une
> raison (le budget) qui n'a rien à voir avec l'émission.

Le ROUGE de la porte neuve est prouvé : un champ mal orthographié dans la charge
du refus rend **`TS2345`** au compilateur (mesuré, puis restauré).

## Ce que ce lot ouvre

- **#20822** — une suppression de pièce jointe qui échoue ne laisse aucune trace
  (entrée `MEASURED_NOT_INSTRUCTED` du balayage).
- **#20823** — le web ne réarme pas sa reconnexion après une coupure décidée par
  le serveur, contrairement à ses deux miroirs natifs.
- **#20824** — l'audience de `message:edited` dépend du TRANSPORT : une édition
  REST n'atteint pas les lecteurs hors de la room de conversation (audit).
- **#20825** — un compteur de non-lus FAIL-OPEN est servi comme une vérité :
  un incident base pousse « 0 non lu, aucun pont » et efface la pastille (audit).
