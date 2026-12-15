# Cycle 303 — un arrêt de partage en direct émis hors ligne part à la reconnexion (#23950)

**Date** : 2026-12-14 · **Branche** : `claude/exciting-planck-mnt7hx` ·
**`dev` contenue** : `2fde519f3`, puis `d7a6a4024e` après la fusion du 2026-12-15 · **Issue** : #23950

## D'où vient ce lot

`node scripts/ci/dev-verte.mjs` au démarrage : **`dev` VERTE** — verdict `success`
du 2026-12-14T15:57:06Z, sha `2fde519f`, run 49328337362, **sur la tête de la
branche**. Rien à réparer avant d'écrire.

#23950 est la moitié **CLIENT** laissée ouverte par le cycle 300 (#23885, livré
côté serveur). `node scripts/ci/lot-libre.mjs 23950` : **LIBRE** avant la
première ligne.

## Le défaut, et ce qu'il reste APRÈS la moitié serveur

`MessageSocketManager.emitLiveLocationStop` faisait `socket?.emit(…)` sans
condition. Socket.IO-Swift abandonne un `emit` posé sur une socket qui n'est pas
connectée : l'utilisateur appuie sur « arrêter », l'app ne dit rien, et l'épingle
vit jusqu'à son terme.

La question qui décide de la valeur du lot est : **que reste-t-il que #23885 ne
couvre pas ?** Le serveur ramasse les sessions d'une socket qui MEURT
(`handleSocketDisconnecting`), donc le cas « l'app est tuée » est clos. Ce qui
reste est la fenêtre où **le CLIENT se sait hors ligne pendant que la socket d'en
face est encore tenue pour vivante** — jusqu'à son `pingTimeout`. L'arrêt y est
perdu, et la rétractation n'atteint les pairs que par l'effet de bord d'une
expiration de ping. Sur un geste de confidentialité, **ce délai EST le défaut**,
et il n'est pas borné quand la socket survit à ce que le client croit être une
coupure.

## Les deux choix de conception, et pourquoi ils ne sont pas ceux de la jumelle

Le dépôt portait déjà une file de sortie : `TranslationRequestBuffer`
(`requestTranslation`, rejouée au récepteur `.connect`). Le lot ne la copie pas,
et les deux écarts sont la substance du lot.

### 1. On ne retient que HORS LIGNE — la traduction, elle, se retient toujours

| | ce qu'on retient | pourquoi |
|---|---|---|
| traduction | **TOUJOURS**, connecté compris | le résultat arrive par une diffusion SANS accusé ; une coupure dans la fenêtre Whisper/NLLB le perd |
| arrêt | **hors ligne seulement** | un arrêt parti sur une socket connectée a été APPLIQUÉ ; le rejouer plus tard risquerait d'éteindre un partage ULTÉRIEUR |

### 2. Le déclencheur est `$isConnected`, pas le récepteur `.connect`

**La rétention et le rejeu lisent alors le MÊME discriminant.** Ce qui décide de
retenir est `MessageSocketManager.isConnected` — le drapeau que le manager tient
FAUX pendant toute une coupure de transport (récepteur `.reconnect`), là où
`socket.status` reste `.connected` tant que Socket.IO n'a pas conclu. Brancher le
rejeu sur `.connect` donnerait **deux sources de vérité pour une seule question**,
qui pourraient diverger sans qu'un témoin tombe. Le motif est celui
d'`observeNetworkRecovery`, dans le manager lui-même.

Trois propriétés tiennent par construction, et chacune est écrite sur place :

- **l'ordre** : `isConnected = true` a UN SEUL site d'écriture, et il est posé
  APRÈS la boucle de re-join, dans le `Task { @MainActor }` de
  `handleTransportConnected` — le flux vu par la passerelle reste donc cohérent,
  la même propriété que `flushBufferedTranslationRequests` obtient par sa
  POSITION dans le récepteur ;
- **la synchronicité** : `@Published` publie dans son `willSet`, donc le rejeu
  part dans le même tour que l'assignation — aucun `receive(on:)`, qui le
  repousserait d'un tour sans rien rendre de plus ;
- **l'abonnement ne peut pas manquer** : `.shared` est paresseux, et le SEUL
  producteur d'entrées (`stop(conversationId:)`) passe par `.shared`, donc `init`
  s'achève avant la première rétention. Aucun ordre atteignable ne laisse une
  file non vide sans écouteur.

## Pas de règle « un démarrage retire l'arrêt dû », et c'est une DÉCISION

Le premier jet en portait une : un `start` sur la conversation X retirerait un
arrêt retenu pour X, pour qu'un rejeu tardif n'éteigne pas une session neuve.
Mesuré sur les ordres **atteignables**, elle ne ferme rien :

- un démarrage émis hors ligne **n'ouvre aucune session** (le `startLiveLocationConfirmed`
  rend `.offline`, le fire-and-forget est jeté) ;
- pour qu'un démarrage parte CONNECTÉ, il faut que `isConnected` soit repassé à
  vrai — ce qui a **déjà** vidé la file.

Elle aurait donc été un mécanisme redondant avec un mécanisme meilleur, c'est-à-dire
le défaut que #23409 a documenté. L'ORDRE entre un arrêt et un démarrage émis à la
suite est **#23880** ; lui poser ici une seconde réponse en ferait deux à tenir
d'accord. La raison est écrite dans le doc-comment de `LiveLocationStopBuffer`,
là où le prochain lot la cherchera.

## Les deux bornes sont DÉRIVÉES de la passerelle, pas choisies

| borne | valeur | d'où elle vient |
|---|---|---|
| plafond de la file | **10** | `SOCKET_RATE_LIMITS.LOCATION_LIVE_STOP.maxRequests` (10/min). Le drain part en RAFALE : au-delà de dix, la passerelle refuserait les suivants **en silence** (ce verbe n'a pas de callback). Retenir plus que ce que le serveur accepte n'ajoute pas un arrêt délivré, seulement une illusion de file. |
| durée de vie | **8 h** | le terme maximal d'une session (`durationMinutes ≤ 480`, `LocationHandler.ts`). Passé huit heures, l'arrêt ne peut plus concerner aucune session vivante. |

## Le cliquet de cohésion a REFUSÉ le premier jet, et il avait raison

Le premier jet posait la file et son drain dans une extension,
`MessageSocketManager+LiveLocation.swift` (75 lignes) :

```
cohesion_budget: la cohésion RÉGRESSE —
  EN HAUSSE type : MeeshySDK::MessageSocketManager 1869 -> 1944
```

Un type se mesure en **UNITÉ** — déclaration plus extensions du module (règle 5,
#10988) — et ce type est déjà à 1 869 lignes pour un plafond de 1 500. Une
extension de plus n'est pas une décomposition : c'est une régression mesurée.

Le remède n'est pas de relever la référence (le script l'interdit en toutes
lettres) : c'est un **vrai type**, `LiveLocationStopEmitter`, dont le dépôt porte
déjà le précédent exact — `LiveLocationStartEmitter`, « un type à part, sur la
socket de messages, **qui n'en grossit pas** ». Le manager n'y gagne **aucune
ligne** : son `emitLiveLocationStop` délègue en une ligne, à la place de celle
qu'il portait, et le déclencheur n'est pas un appel mais un abonnement, ce qui
est précisément ce que le choix 2 ci-dessus rendait déjà préférable.

> **Un cliquet de cohésion qui refuse un lot ne demande pas de couper un fichier,
> il demande de nommer un type.** Et ici les deux contraintes ont convergé : la
> raison de conception (un seul discriminant) et la raison de budget (ne pas
> grossir le god object) désignent la même forme.

## Le critère 2 de l'issue était FAUX, et le vérifier était la moitié prouvable ici

L'issue affirmait : « un arrêt rejoué est idempotent côté serveur — à vérifier,
`LocationHandler.unknownSession.test.ts` couvre déjà le cas, l'y rattacher plutôt
que le réécrire ». **Mesuré faux** : ce fichier compte les LECTURES d'un
`live-update` sur une session inconnue (#16791) et ne touche pas l'arrêt.

Le cas vivait bien ailleurs — `LocationHandler.test.ts`, « broadcasts
LOCATION_LIVE_STOPPED », qui n'ouvre aucun partage — **mais sous un nom qui n'en
parle pas**. La propriété était donc vraie par accident : rien n'aurait rougi le
jour où quelqu'un aurait ajouté une garde de session au verbe, et c'est
exactement ce dont le rejeu client dépend.

> **Une propriété vraie par accident n'est pas gardée.** Un témoin dont le titre
> ne nomme pas la propriété ne la défend pas : il la constate.

Le témoin posé la NOMME, et il tombe sous la mutation qui la retire :

```
+ if (!this.sessions.has(sessionKey(normalizedId, context.userId))) return; // MUTATION
  ● handleLiveLocationStop › un arrêt REJOUÉ sur une session absente … (#23950)
  ● handleLiveLocationStop › broadcasts LOCATION_LIVE_STOPPED
  ● handleLiveLocationStop › includes stoppedAt Date in emitted event
  ● handleLiveLocationStop succeeds for anonymous user …
  ● handleLiveLocationStop › broadcasts live location stop to conversation room
```

Cinq témoins tombent, dont le nouveau — la mutation restaurée aussitôt.

## Le WEB n'est pas dans ce lot, et ce n'est pas un oubli

Le critère 1 de l'issue dit « sur iOS **et** sur le web ». Mesuré :
**`apps/web/src` ne cite aucun `location:live-*`** — il n'y a pas d'arrêt à
retenir, parce qu'il n'y a pas de partage en direct de conversation sur le web.
C'est une absence par PÉRIMÈTRE, déjà instruite et gelée par le cliquet de parité
(`socket-event-platform-parity-gate.test.ts`, entrée `absents: ['web']`, raison
écrite depuis #20287 : le web sert les positions des CERCLES, une autre audience).
Porter la file sur le web supposerait d'y porter la feature — un autre lot, une
autre issue.

## Preuve

| gate | résultat |
|---|---|
| `npx jest --testPathPatterns LocationHandler` (passerelle) | **19/19 suites, 240/240 témoins verts** |
| mutation « l'arrêt exige une session » | **5 témoins ROUGES**, dont le nouveau |
| `bash apps/ios/scripts/check_cohesion_budget.sh` | **vert** (a refusé le premier jet — voir plus haut) |
| `bash apps/ios/scripts/check_house_rules.sh` | vert — 42 règles tenues |
| `node scripts/check-accent-color-hardcoding.mjs` | vert |
| `bun test __tests__/ci/socket-event-platform-parity-gate.test.ts` (shared) | 5/5 verts |
| `node scripts/ci/gates-transverses.mjs gateway` | **VERDICT PARTIEL** (code 3 → 0) — 224/227 suites vertes ; les 3 rouges sont la famille documentée des binaires absents, confirmée par le discriminant (`heif-convert`, `avifenc`, `jpegtran` ABSENTS ; `ffmpeg`, `redis-server` présents) et par le rejeu isolé des sept suites de la table du `CLAUDE.md` racine, toutes rouges pour cette seule raison |
| `node scripts/ci/lot-libre.mjs 23950` | LIBRE avant la première ligne |
| `node scripts/ci/dev-verte.mjs` | VERTE sur la tête, au démarrage |

**Ce que ce conteneur ne peut PAS prouver, et il faut le dire** : il n'a aucun
toolchain Swift (`swift`, `swiftc`, `xcodebuild` absents). La compilation et les
témoins Swift du lot sont prouvés par `sdk-tests.yml` sur la branche, jamais par
un « ça devrait compiler ». Les gardes de texte du SDK qui tournent sous Linux
(cohésion, règles de maison, couleurs) sont jouées ci-dessus, et la garde de
`Sendable` du dossier `Sockets` a été lue avant d'écrire : elle exige que SEULS
les deux managers portent `@unchecked Sendable`, d'où un `Sendable` strict sur le
type neuf.

## Dimensions (treize)

| dimension | état |
|---|---|
| **Sécurité** | mûre — c'est le fond du lot : un arrêt de partage de position est un geste de confidentialité, et il cesse de dépendre d'une expiration de ping |
| **Complétude** | mûre pour iOS ; **sans objet** pour le web et la coque Android (la feature n'y existe pas, absence gelée par le cliquet de parité) |
| **Maintenabilité** | mûre — un type nommé plutôt qu'une extension d'un god object, deux bornes dérivées de la passerelle, un seul discriminant pour retenir et rejouer |
| **Fluidité / UX** | mûre côté intention — l'arrêt n'a plus d'issue silencieuse ; l'app ne REND toujours rien à l'utilisateur pendant la rétention, et ce n'est pas ce lot (l'optimistic update de l'épingle locale est déjà porté par l'app) |
| **Mémoire** | mûre — file bornée (10 entrées, 8 h), vidée à chaque drain, rien de persistant |
| les huit autres | sans objet — aucune route, aucune donnée, aucune surface nouvelle |

## Ce qui reste, nommé

- **#23880 est LIVRÉ, et côté SERVEUR** (cycle 304, `LocationHandler.verbOrdering-23880.test.ts`,
  arrivé par la fusion de `dev` du 2026-12-15) : les verbes `location:live-*`
  d'une socket s'appliquent dans l'ordre d'émission, par une file **par
  socket**. Le report écrit plus haut est donc soldé — et il l'est de la
  manière qui confirme la décision : l'ordre était bien une propriété du
  SERVEUR, pas une règle à réinventer dans le client. Un arrêt rejoué à la
  reconnexion arrive sur la socket NEUVE et entre dans sa file comme n'importe
  quel verbe.
- Aucune issue neuve ouverte : le périmètre web est une absence instruite, pas
  une dette.

## Rejeu sur l'arbre FUSIONNÉ (directive #18654)

`dev` a été fusionnée dans la branche le 2026-12-15 (`bceb6d4545`, qui contient
`d7a6a4024e`), et `dev` portait entre-temps **#23983 — « `LocationHandler` se
découpe : la porte d'écriture du registre quitte le handler »**, c'est-à-dire un
découpage du fichier même que le témoin serveur de ce lot exerce. Les gardes ont
donc été rejouées sur l'arbre fusionné, préconditions comprises
(`prisma generate` puis `bun run build` dans `packages/shared`, dans cet ordre) :

| gate, sur l'arbre fusionné | résultat |
|---|---|
| `npx jest --testPathPatterns LocationHandler` | **20/20 suites, 245/245 témoins verts** (contre 19/240 avant la fusion — la différence est `verbOrdering-23880`, `deviceState-23812` et le découpage de #23983) |
| `bash apps/ios/scripts/check_cohesion_budget.sh` | vert |
| `bash apps/ios/scripts/check_house_rules.sh` | vert — 42 règles |
| `bun test __tests__/ci/socket-event-platform-parity-gate.test.ts` | 5/5 verts |

Le témoin de ce lot survit au découpage : il interroge le VERBE
(`handleLiveLocationStop`), pas la mécanique du registre que #23983 a déplacée.
