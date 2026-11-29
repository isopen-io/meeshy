# #20991 — la panne d'une LECTURE n'emporte plus l'entrée de file, et la seconde lecture n'existe plus

**2026-11-29** · branche `claude/exciting-planck-0bn2m5` · issue #20991

Issue ouverte par l'audit de la famille des réactions, **re-mesurée fait par fait
dans la source** avant d'écrire une ligne.

## Ce que l'issue affirmait, et ce que la source dit

| fait | vérifié |
|---|---|
| la réaction est écrite et l'accusé rendu AVANT le bloc fautif | oui — `ReactionHandler.ts`, `callback(successResponse)` précède le `try` |
| le `try` contient DEUX lectures et l'enfilage, et son `catch` ne fait que journaliser | oui, aux deux chemins (ajout, retrait) |
| le témoin de `:219` exerce la bonne mutation et assert la mauvaise conséquence | oui — il n'assert que l'accusé, et son commentaire DÉCLARE la perte acceptable |
| les quatre sites suivent la même forme | oui, mais **le 3ᵉ et le 4ᵉ ne prennent pas le même correctif** — voir ci-dessous |

## Ce que le lot a trouvé et que l'issue ne demandait pas : la seconde lecture était un DOUBLON

L'issue cadrait le problème comme « une lecture non gardée ». Il y en avait
**deux**, et la première n'avait pas besoin d'être gardée — elle avait besoin de
ne pas exister.

`_resolveParticipantId` lit `message.conversationId` **avant l'écriture**, pour
borner sa requête de participation… et le JETAIT, ne rendant que le
`participantId`. Les deux blocs post-accusé relisaient donc la MÊME ligne par un
second `message.findUnique`.

Cette seconde lecture était deux choses à la fois :

- **un aller-retour base de trop** sur le chemin le plus chaud des réactions,
  sur les deux verbes ;
- **un mode de panne** qui emportait l'ADRESSE, donc la diffusion de room ET
  l'entrée de file — alors que l'adresse était déjà en main deux appels plus
  haut.

> **Avant de garder une lecture, demander si le site ne l'a pas déjà faite.** Le
> dépôt écrit cette règle pour le COÛT d'une garde (« avant de conclure qu'une
> garde coûterait une requête, regarder ce que le site lit déjà », cycle 127) ;
> elle vaut identiquement de son EXISTENCE. Ici la réponse n'était pas « la garde
> est gratuite » mais « la lecture est en trop » — un mode de panne supprimé
> plutôt que gardé, ce qui est strictement mieux qu'un `try` bien placé.

`_resolveReactionContext` rend désormais la paire. Trois appelants, dont la
synchronisation, qui ne retient que le participant — elle n'a pas d'adresse à
servir.

## La vraie question du lot : que vaut l'enfilage sans l'agrégation ?

L'issue la posait, et c'est elle qui a coûté le plus à instruire. `createUpdateEvent`
ne CALCULE rien : tout son contenu est déjà en main — `messageId`,
`conversationId`, `participantId`, `userId`, `emoji`, `action`, `timestamp` — sauf
`aggregation`, qui est un `findMany` sur `Reaction`.

Trois réponses possibles, et deux sont des pièges :

| réponse | verdict |
|---|---|
| ne rien enfiler (l'état d'avant) | la réaction est perdue DÉFINITIVEMENT pour les absents |
| enfiler avec `{ count: 0, participantIds: [] }` | **PIRE** — voir ci-dessous |
| enfiler SANS le champ | retenu |

**`participantIds: []` n'est pas un silence, c'est une affirmation, et elle
détruit.** iOS CALE le nombre de lignes d'un emoji sur l'agrégat servi
(`ReactionLedger.calibrated`) :

```swift
let served = aggregate.participantIds.map(Set.init)
let pruned = reactions.filter { row in
    guard row.emoji == emoji, let pid = row.participantId, !isMine(row), let served else { return true }
    return served.contains(pid)
}
```

Une liste **vide mais NON NULLE** rend `served = Set([])`, donc
`served.contains(pid)` est faux pour tout le monde, donc **toutes les lignes
attribuées à autrui sont élaguées**. Le repli « honnête en apparence » corrompait
le cache de chaque lecteur, là où l'absence du champ fait retomber iOS sur son
chemin de delta — celui que son doc-comment décrit pour la reconstruction REST,
qui ne nomme pas ses réacteurs non plus.

## Les trois clients, relevés AVANT de toucher la forme (cycle 128)

| client | déclaration | ce qu'un `aggregation` absent y fait |
|---|---|---|
| iOS | `aggregation: ReactionAggregationEvent?` | delta local, aucun calage (`ReactionLedger`, chemin testé) |
| Android | `aggregation: ReactionEventAggregation? = null` | idem (`ChatReactionController`, `ReactionReadStatusApplier`) |
| web | **requis** par `isMessageReactionUpdate` | charge rejetée ENTIÈRE, « ma réaction » comprise |
| TS (`ReactionUpdateEvent`) | **requis** | — |

**Le décodeur le plus strict de cet événement était celui qui vit côté serveur**,
et la forme dégradée était donc déjà lisible par les deux clients natifs sans
qu'aucun lot ne l'ait prévu. C'est l'inverse du cas du cycle 128, où un décodeur
iOS strict avait INTERDIT l'élargissement : ici le relevé a autorisé le lot, et
il aurait fallu le faire quand même — c'est la mesure qui décide, pas le
pressentiment.

Le web a donc reçu sa garde dans le MÊME lot, parce qu'un correctif dont la
valeur n'atteint pas un lecteur n'a corrigé personne (cycle 122) : absence ⇒ la
charge passe, « ma réaction » bascule, **et le compte est laissé tel quel**.
Poser `0` dessus serait le même piège qu'au serveur, un étage plus bas.

## Ce que le lot NE fait PAS, et pourquoi c'est une mesure et non un périmètre

Les 3ᵉ et 4ᵉ sites (`AttachmentReactionHandler._afterApplied`, un seul bloc pour
les deux verbes) **ne prennent pas ce correctif**, et la raison est mesurée :
`ConversationEventDeltas.attachmentReactions(summary = null)` fait
`attachment.copy(reactionSummary = null)` — Android **EFFACE** les comptes. Le
champ est nullable au DÉCODEUR et autoritaire à l'APPLICATION : absent, il dit
« cette pièce n'a plus aucune réaction ».

Servir la forme dégradée là troquerait une perte pour un effacement — un défaut
**pire** que celui qu'on corrige, et exactement ce que ce lot refuse de faire
avec `participantIds: []`. Cette famille a besoin des trois états du pont ✦
(`bridgeComputed` / `bridgeComputed(null)` / `bridgeNotComputed`), clients
d'abord. **Issue : #21047.**

## La troisième puce du critère de fin : la limitation 4 porte sa TAILLE

`live-emission-before-enqueue-sweep` déclare ne pas voir la moitié « LECTURE non
gardée ». Mesurée, au discriminant « un appel AWAITÉ dans un `try` qui ABSORBE
l'enfilage, en amont de lui » : **11 sites, 6 fichiers** (`MessageHandler` 3,
`ReactionHandler` 2, `MeeshySocketIOManager` 2, `starred-messages` 2,
`AttachmentReactionHandler` 1, `deliverTextTranslation` 1).

Et la mesure a rendu la raison de ne PAS poser le cliquet : **ce discriminant ne
distingue pas une lecture qui lève d'une lecture qui s'attrape elle-même.** Les
deux sites `ReactionHandler` du relevé sont la RÉPARATION de ce lot. Un cliquet
posé là désignerait le correctif comme le défaut — le piège que le doc-comment du
balayage nomme déjà pour la moitié ÉMISSION. Suivi : **#21046**.

> **Écrire le chiffre d'une limite en révèle la nature.** « Je ne vois pas cette
> moitié » et « je ne peux pas la voir sans résoudre le callee » sont deux
> phrases, et seule la seconde dit s'il faut un meilleur outil ou un autre outil.
> Le chiffre ne s'est pas contenté de dimensionner la dette : il a tranché la
> question que l'issue laissait ouverte.

## Preuve

| gate | verdict |
|---|---|
| `packages/shared` : `bun run build` | **0 erreur** |
| `services/gateway` : `npx tsc -p tsconfig.json --noEmit` (sans pipe) | **0 erreur** |
| `services/gateway` : `jest --testPathPatterns=eaction` | **65 suites, 969 témoins verts** |
| `services/gateway` : les 4 cliquets voisins (promesses détachées, porte d'émission, émission-avant-enfilage, loi d'audience) | **5 suites, 47 verts** |
| `apps/web` : `bun test` (suite ENTIÈRE) | **35 686 / 35 688** — les 2 rouges sont confrontés à l'arbre, voir ci-dessous |
| `apps/web` : `bun test src/lib/api/realtime-message-reactions.test.ts` | **25 verts** (19 d'avant + 6 neufs) |

**Les deux rouges web ne sont pas de ce lot, et c'est MESURÉ, pas supposé** :
`git stash` du lot ⇒ `act-leak-guard.test.ts` reste rouge sur l'arbre `dev` NU
(issue #21048, avec la piste bun 1.4.4 du conteneur contre 1.3.14 de la CI) ;
`conversation-viewing.test.ts` › « une nouvelle activité prolonge la pulsation »
passe en isolation et tombe sous charge — deux exécutions complètes du même arbre
ont rendu 2 puis 1 échec.

### Mutations prouvées — chacune nomme ce qui tombe

| mutation | ce qui tombe |
|---|---|
| la lecture d'agrégation n'est plus récupérable (`throw error`) | les 3 témoins d'enfilage (ajout, retrait, charge) |
| une agrégation de SUBSTITUTION est fabriquée (`{ count: 0, participantIds: [] }`) | « aucune agrégation INVENTÉE » + l'enfilage du retrait |
| le message est RELU après l'accusé | « le `conversationId` ne se relit PAS » |
| web : la garde refuse de nouveau l'absence | 4 des 6 témoins neufs |
| web : l'absence est posée comme `0` | « le compte en cache est LAISSÉ TEL QUEL » + le retrait |

Les 5 témoins neufs du gateway étaient **rouges avant le correctif**, et les 3
autres du même fichier verts — ils gardent le chemin nominal, sans quoi « ne
jamais inventer d'agrégation » se satisferait en n'en servant jamais aucune.
