# Cycle 10 — une réaction posée pendant un appel ne traversait AUCUNE des deux unités partagées (#20982)

Date : 2026-11-29. Branche : `claude/exciting-planck-5wcfae`. Issue : #20982.
Suite ouverte : #21012.

## Le défaut, re-mesuré dans la source avant d'écrire une ligne

`reflectCallReactionOnBubble` (`services/calls/callReactionOnBubble.ts`) écrit
une vraie ligne `Reaction` par `ReactionService.addReaction`, laquelle déplace
`Conversation.lastReactionId`, `lastReactionAt`, `lastReactionTargetKey` et
`lastActivityAt`. Puis il faisait **une** chose :

```ts
deps.io.to(ROOMS.conversation(conversationId)).emit(SERVER_EVENTS.REACTION_ADDED, event);
```

Ni `enqueueOfflineReactionEvent`, ni `emitConversationActivityUpdate` ; ses
dépendances ne portaient même pas de file (`CallReactionOnBubbleDeps` : `prisma`,
`reactions`, `io`). Les deux conséquences sont DISTINCTES :

| canal | effet |
|---|---|
| file hors ligne | **aucune entrée** — et `offlineParticipantQueue` fait `continue` sur une clé exclue, donc le contenu n'est pas DIFFÉRÉ, il n'EXISTE pas. L'emoji est perdu pour toujours pour qui était hors ligne |
| `conversation:updated` | **rien n'est poussé** alors que le rang en base vient de bouger : la ligne ne remonte chez personne, `lastReaction` n'arrive qu'au prochain `GET /conversations` |

## Ce que le lot livre

Le site consomme `broadcastReactionMutation` — la source UNIQUE des trois
audiences, déjà partagée par les quatre routes REST et le chemin d'agent — et
non une copie. Son `io` nu disparaît : il ne pouvait servir qu'une audience sur
trois, et c'est exactement celle que ce site servait.

## L'INSTRUMENT manquait, et c'est la moitié la plus intéressante

`unqueued-family-verdict-sweep` (#20045) garde les familles émises hors file. Sa
table est indexée par NOM D'ÉVÉNEMENT et son premier témoin **refuse** qu'on y
déclare une famille que la file sait rejouer. `reaction:added` EST une famille
enfilée.

> **Un balayage par famille ne voit pas un site qui déserte sa famille.** La
> propriété gardée — « cette famille est enfilée » — est vraie, et elle
> n'implique pas celle qu'on croit lire : « chaque producteur de cette famille
> enfile ». C'est la forme jumelle, du côté de l'instrument, de « une règle
> qu'il faut retaper à chaque site est une règle qu'un site finira par ne pas
> avoir ».

Le lot pose donc l'inventaire par SITE pour cette famille :
`socketio/__tests__/reaction-emission-sites-ratchet-20982.test.ts` gèle QUI
nomme `SERVER_EVENTS.REACTION_ADDED` / `REACTION_REMOVED` — deux transports
(`broadcastReactionMutation`, `ReactionHandler`) et deux contrats
(`queuedEventContract`, `serverEmit`), chacun avec sa raison — plus un témoin
que l'inventaire n'a pas POURRI et un témoin de corpus (un balayage vide ne
passe pas au vert). **Mesuré** : rajouter une émission nue dans un sixième site
le fait rougir.

La généralisation aux autres familles enfilées est **#21012** : ce lot ferme la
famille qui a saigné, il ne refait pas l'instrument du dépôt.

## Le plus long du lot n'a pas été le correctif : c'est le CÂBLAGE

`broadcastReactionMutation` exige un `ReactionMutationManager`
(`getIO` + `enqueueOfflineReactionMutation`). Le chemin qui mène à ce site est
manager → `CallEventsHandler.setupCallEvents` → `call-controls` →
`call-reaction-events`, et les **deux premiers sont hors budget de taille** :
`MeeshySocketIOManager.ts` mesurait 3722 pour une entrée gelée à **3722** — zéro
marge, donc une seule ligne ajoutée aurait fait rougir la règle 3 du cliquet.

La règle du dépôt est « on extrait d'abord, on ajoute ensuite », et c'est ce qui
a été fait : les douze lignes du bloc d'arguments de `setupCallEvents` sont
parties vers `socketio/callEventsWiring.ts`, appelé d'UNE ligne — la forme des
trois écouteurs déclarés juste au-dessus (`listenContentCapture`,
`listenE2EEDeviceChannels`, `listenCircleLive`). Le manager mesure **3717**, et
l'entrée gelée descend d'autant : les 5 lignes sont RENDUES au dépôt.

### Trois rouges que le câblage a rendus, et ce qu'ils enseignent

**1. Une suite ENTIÈRE tombée sur un double incomplet.** Le nouvel import a fait
entrer `attachmentIncludes.ts` dans le graphe statique de `CallEventsHandler`,
donc `Prisma.validator` — et le `jest.mock('@meeshy/shared/prisma/client')` de
`CallEventsHandler.test.ts` ne modélisait pas le namespace `Prisma`. « Cannot
read properties of undefined (reading 'validator') », suite non exécutée.

> Un double qui ne modélise que ce que ses appelants d'AUJOURD'HUI lisent garde
> un rouge en réserve pour le prochain import. Le correctif est le double, pas
> l'import : rendre l'import paresseux pour contenter un double, c'est laisser
> la production porter la forme d'un test.

**2. 260 erreurs `TS2554` à deux jobs de là.** Rendre le cinquième paramètre de
`setupCallEvents` REQUIS — ce que la doctrine du dépôt préfère, « un contrat
optionnel ne se mesure pas, il se contente » — casse **44 suites** qui montent
ce gestionnaire avec trois ou quatre arguments : 243 « Expected 5, got 3 » et 17
« Expected 5, got 4 ». `tsc -p tsconfig.json` est VERT (il ne charge pas ces
fichiers) et `jest` est VERT (`ts-jest` ne compile que les fichiers chargés) ;
c'est le cliquet des tests jamais chargés qui l'a dit, **336 contre un plafond
de 76**.

> La préférence « requis plutôt qu'optionnel » tient tant que son PRIX tient.
> Ici il ne tient pas, et la garde du compilateur n'est pas perdue pour autant :
> elle se DÉPLACE d'un cran, sur `CallControlDeps.reactionMutations`, un champ
> requis à valeur nullable. Le site qui monte les contrôles d'appel ne peut pas
> l'oublier ; le gestionnaire monté sans manager rend `undefined`, et
> `broadcastReactionMutation` le traite par un retour silencieux.

**3. Le cliquet des SUITES mord aussi.** Les deux témoins corrigés vivent dans
`MeeshySocketIOManager.test.ts` (8158) et `CallEventsHandler.test.ts` (4650),
tous deux gelés. Mes commentaires les faisaient monter de 8 et 12 lignes. Les
deux fichiers sont donc revenus à un ajustement MINIMAL — une arité, une clé de
double — et la raison de chacun vit là où elle a la place : ce journal, et le
fichier NEUF `socketio/__tests__/callEventsWiring-20982.test.ts`.

> Un cliquet de taille sur un fichier sans marge ne se négocie pas : il choisit
> où le COMMENTAIRE va vivre. C'est une contrainte utile — l'explication finit
> dans un fichier qu'on peut lire, plutôt qu'à la ligne 8160 d'un fichier que
> personne n'ouvre.

## RED prouvé dans les deux sens

Implémentation remise à son état d'avant (émission de room seule), les cinq
témoins de `callReactionOnBubble.troisAudiences-20982.test.ts` rendent :

| témoin | sans le lot |
|---|---|
| enfile l'emoji pour le participant HORS LIGNE, au dedupKey `(message, acteur, emoji)` | **✕** |
| fait remonter la conversation (`listRankAt`, `lastReaction`) | **✕** |
| ne rend rien au participant EN LIGNE | ✓ (borne du correctif, pas témoin de défaut) |
| diffuse toujours `reaction:added` à la room | ✓ (non-régression) |
| un emoji déjà posé n'enfile rien et ne remonte rien | ✓ (non-régression) |

Les deux ✕ sont exactement les deux critères de fin de l'issue. Les trois ✓
passent dans les deux mondes — et le dire est la moitié du RED : un témoin qui
tombe sans qu'on sache lequel devait tenir ne prouve pas la cause.

## Preuve

| garde | résultat |
|---|---|
| `npx tsc --noEmit` (gateway) | 0 erreur |
| `npx jest src/socketio src/services/calls src/validation file-size` | **254/254 suites, 3 639/3 639 témoins** |
| cliquet des tests jamais chargés (plafond 76) | **76**, inchangé |
| `socketio/MeeshySocketIOManager.ts` | 3722 → **3717**, entrée gelée abaissée d'autant |
| `socketio/__tests__/MeeshySocketIOManager.test.ts` | 8158 → **8157** |
| `socketio/__tests__/CallEventsHandler.test.ts` | 4650 → **4649** |

Dimensions mûres : complétude (13), expérience utilisateur (8),
maintenabilité (11). Restante : #21012 (l'inventaire par site des autres
familles enfilées).
