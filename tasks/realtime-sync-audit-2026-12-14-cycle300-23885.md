# Cycle 300 — une session de partage en direct ne s'ouvre pas sur une socket morte (#23885)

**Date** : 2026-12-14 · **Branche** : `claude/exciting-planck-tx5gno` · **Issue** : #23885
· **Milestone** : « Les stickers vivent : horloge, lieu, route, météo et téléphone de l'expéditeur »

## Relevé de terrain

- `dev-verte.mjs` : le verdict du jour reste celui que le cycle 298 a instruit ; la
  tête de `dev` est **non jugée**, pas rouge (PR CI gelée au niveau du dépôt, voir
  § « Ce qui reste »).
- `lot-libre.mjs 23885 --moi …` : **LIBRE**. Et la seconde question, celle des
  CHEMINS : `releve-branches-vivantes.mjs --chemins services/gateway/src/socketio/handlers/LocationHandler.ts`
  rend « aucune branche vivante n'écrit » — la forme que la leçon du 2026-12-13
  prescrit de jouer EN PLUS de la première.

## Le défaut

`handleLiveLocationStart` franchit **six** lectures asynchrones avant d'ouvrir sa
session — débit, normalisation, appartenance, admission, minorité, blocage — et
`handleSocketDisconnecting` est **synchrone** : il se déclenche sur
`disconnecting`, la dernière fenêtre où la socket est encore dans ses rooms.

Une socket morte PENDANT ces lectures a donc déjà été ramassée quand le verbe
revient. La session qu'il ouvre ensuite n'appartient plus à personne :

| fin de vie | l'atteint-elle ? |
|---|---|
| `handleSocketDisconnecting` | **non** — il est déjà passé |
| l'arrêt explicite du client | **non** — sa socket est morte (et Socket.IO-Swift jette l'émission hors ligne) |
| la préemption d'un autre appareil | seulement s'il y en a un |
| sa **MINUTERIE** | oui, à son terme — **jusqu'à huit heures plus tard** |

Ce qui se voit chez les pairs est une épingle **FIGÉE** pendant toute la durée
annoncée, retirée par un `stopped` qui arrive huit heures trop tard.

## Le correctif

`callerSocketStillAlive(socket)` — `socket.connected === true` —, interrogé juste
avant l'ouverture, et deux propriétés qui ne se déduisent pas du code :

1. **FAIL-CLOSED sur la DÉCLARATION de la socket.** Le namespace
   (`io.sockets.sockets`) dirait la même chose, mais un `?.` ou un `!== false`
   défensif ferait disparaître la garde sous un double incomplet **sans qu'un
   témoin rougisse** — ce que `__tests__/location-local-sockets.ts` interdit
   explicitement depuis #23600. **Le remède est dans le HARNAIS** : les
   **dix-huit** suites qui démarrent un partage déclarent désormais
   `...ALIVE_SOCKET_FIELDS`, site unique du champ, et `close()` de la grappe pose
   son miroir `DEAD_SOCKET_FIELDS`.
2. **La PLACE fait partie de la garantie** : AVANT l'ordre de préemption. Le
   `stopped` qu'un démarrage relaie ferme la paire `(fil, compte)` sur toute la
   grappe (#23721) ; refuser APRÈS l'avoir émis couperait le partage VIVANT d'un
   second appareil sans rien ouvrir à la place — un défaut **pire** que celui
   qu'on ferme. C'est aussi pourquoi la garde ne vit pas dans `_openSession`.

## ROUGE prouvé trois fois, et DEUX mutations n'ont d'abord rien discriminé

| mutation | ce qui tombe |
|---|---|
| la garde rend toujours vrai | **6 sur 6** |
| fail-OPEN (`!== false` au lieu de `=== true`) | **1** — la socket qui ne dit RIEN |
| la garde déplacée APRÈS l'ordre de préemption | **1** — le partage vivant d'un second appareil |

Les deux dernières ont d'abord rendu **zéro**, pour deux raisons structurelles
différentes, et c'est la leçon du cycle :

- le témoin de l'annonce lisait le collecteur du **NŒUD** quand `started` part par
  `socket.to(room)` — donc le sac de la **SOCKET**. Il est resté VERT sous la
  mutation qui désarme la garde ;
- la propriété de PLACE n'existe **qu'entre deux nœuds** : `serverSideEmit` ne
  sert jamais son propre émetteur, donc sur un nœud unique déplacer la garde
  n'a aucun effet observable. Les six témoins restaient verts.

Détail : `tasks/lessons/2026-12-14-une-mutation-qui-ne-discrimine-pas-accuse-le-harnais.md`.

## Le budget a mordu, et c'est la récidive annoncée

`LocationHandler.ts` était à **996 lignes** pour un cliquet à **1 000** — à
quatre lignes de refuser le prochain lot, exactement l'état que #16721 avait
prédit pour `AuthHandler` et que le cycle 288 a payé. Le lot l'a fait passer à
1 029, donc ROUGE sur `gateway-file-size-budget` (#4426), et la réparation est
une **EXTRACTION**, jamais un regel :
`handlers/liveLocationCaller.ts` reçoit les deux résolveurs « qui appelle » /
« au nom de quelle participation », plus la garde de liveness — même
responsabilité (*qui est là*), distincte du registre des partages. **1 029 → 990.**

Trois passes ont été nécessaires (1 029 → 1 010 → 1 006 → 990), parce que les
deux premières extractions étaient dimensionnées sur le dépassement et non sur la
cohésion. Le seuil ne se vise pas : on extrait une responsabilité, et la marge
est ce qui reste.

## Gates

| gate | résultat |
|---|---|
| `npx tsc --noEmit` (passerelle) | **0** |
| témoins neufs | **6** |
| suites touchées (famille `LocationHandler`, manager, exclusion multi-nœuds, budget) | **21 suites / 650 témoins verts** |
| `gateway-file-size-budget` (#4426) | **vert** après extraction |
| `gates-transverses.mjs gateway` | **224 / 227**, les 3 rouges étant la famille documentée des binaires absents ⇒ verdict PARTIEL |
| voie de parité `gateway` | **133 / 136 suites, 2 503 témoins**, mêmes 3 rouges |
| `dev` contenue | `252a92737`, fusionnée dans la branche ; arbre préparé (`prisma generate` + `shared build`) et suites rejouées dessus : **24 suites / 691 témoins verts** |

## Ce qui reste, nommé

- **La moitié CLIENT du critère de fin n'est pas livrée**, et le critère dit
  « et/ou » : « le client retient les arrêts dus et les émet à la reconnexion ».
  Elle devient sans objet pour CE scénario — il n'y a plus de session à arrêter —
  mais elle reste la seule réponse à un arrêt perdu sur une session **déjà
  ouverte** et vivante, et aucune session de conteneur ne compile iOS.
- **`handleLiveLocationUpdate` et `handleLiveLocationStop` ne reçoivent pas la
  garde**, et c'est délibéré : leur verbe ARRIVE par la socket, donc sa mort
  pendant leurs lectures ne laisse rien derrière — l'un écrit dans une entrée que
  la déconnexion ramasse, l'autre la retire. Seul le démarrage CRÉE.
- **La PR CI du dépôt est gelée** : tous les runs `pull_request`, toutes branches
  confondues, rendent `skipped` depuis au moins le 2026-12-13 (variable
  `PR_CI_GEL` ou `CI_DEV_SEUL`, illisible depuis un conteneur). Le verdict vient
  donc de `dev` elle-même, poussée et planifiée (#21661).
