# Cycle 251 — la rejointe de reconnexion ne passait pas par le registre des vols (#23459)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-vlzxx9` ·
**`dev` contenue** : `5796ff46` · **Issue** : #23459 · **Milestone** : à poser ·
**Instruit par** : cycle 249 (le même jour, deux lots de `dev` rouge), #22196 (la course
qu'il a fermée sur trois chemins), #23429 et #23443 (`joinFlights`, `admitted`, la dette
qui survit à `finish`), l'audit adversarial de ces deux lots (constat 4), leçon 261

## Comment ce cycle a choisi son lot

Le cycle 249 venait de rendre `dev` fusionnable ; son lot suivant s'est pris dans les
**suivis que l'audit adversarial du lot précédent avait laissés ouverts** — #23447,
#23458, #23459, #23460, #23461. Tous LIBRES (`lot-libre.mjs`, par issue et par chemins).

#23459 a été retenue parce qu'elle est la seule des cinq à porter sur **le chemin qui
s'exécute à CHAQUE reconnexion** : son coût n'attend pas un cas limite, il attend une
coupure de réseau.

## Le défaut

`apps/web/src/lib/calls/engine.ts` — le rappel de `listenCallEvents`, qui rejoint l'appel
courant quand la socket se réauthentifie — réémettait `call:join` par `request()` en
direct, **sans `joinFlights.begin`**. Conséquence : un raccroché pendant cet accusé prend
`leaveServer`, `abandon` rend `false` faute de vol courant, et le `call:end` part
IMMÉDIATEMENT — exactement la course que #22196 a fermée partout ailleurs.

Et l'ordre socket ne protège pas : le gestionnaire de `call:join` de la passerelle n'est
pas attendu par Socket.IO, donc le `call:end` peut être traité PENDANT que la jointure
est suspendue sur ses `await`. `resolveActiveCallParticipantDetailed` ne trouve alors
aucune ligne active, rend `NOT_A_PARTICIPANT`, le départ est jeté, puis la jointure crée
la ligne. **Un fantôme** — une participation que les autres voient et qu'aucun des quatre
niveaux de `CallCleanupService` ne balaie, parce qu'ils terminent une SESSION et jamais
un PARTICIPANT.

## Pourquoi ce chemin était dehors, et ce n'est pas un oubli

`requestJoin` prenait un `MediaStream`, dont il ne lisait que les pistes pour composer
deux booléens. La rejointe de reconnexion **n'a pas de flux sous la main** : ses réglages
viennent de l'état de l'appel (`call.micMuted`, `call.cameraOn`). Elle ne POUVAIT pas
appeler `requestJoin`, et elle a fait la seule chose qui restait.

> **Un paramètre plus étroit que ce que la fonction utilise est une barrière à l'entrée
> de sa propre loi.** Et l'exclusion qu'il produit ne ressemble pas à une violation —
> elle ressemble à « ce chemin-là est différent ».

Le correctif tient en un type : `JoinSettings` passe tel quel, et chaque appelant dit
d'où il le tire. `requestJoin` devient **le seul site qui émet `call:join`**.

## Pourquoi la table de #22196 ne pouvait pas l'attraper

`engine-hangup-before-join-ack.test.ts` énumère les chemins de jointure dans une table —
`joinExisting`, `joinLive`, `accept` — et joue trois témoins sur chacun. Aucun de ses
trois chemins n'a de PROLOGUE : ils partent d'un moteur au repos. Le quatrième exige un
appel **déjà joint** avant que la reconnexion puisse le rejoindre. La table ne pouvait
littéralement pas l'accueillir.

> **La forme d'un témoin table-driven définit la population qu'il peut juger.** Avant de
> lire une telle table comme une couverture, demander : *quel chemin ne RENTRE pas dans
> cette forme ?*

D'où un fichier à part, avec son prologue, plutôt qu'une quatrième ligne forcée.

## Ce que la mesure a changé au lot

**Un des quatre témoins ne discriminait rien.** Celui de l'accusé PERDU (`NO_ACK`)
n'attendait qu'un départ à la fin — or le défaut produit justement un départ, trop tôt.
Il était VERT sur le code cassé. Il juge désormais zéro départ AVANT la résolution, puis
un seul après. Sans cette ligne, le témoin aurait certifié le fantôme.

**Et les quatre ensemble ne gardent pas la propriété.** Aucun ne tomberait si un
cinquième émetteur de `call:join` apparaissait demain : c'est la seconde affirmation de
toute énumération (leçon 261). D'où un cliquet de SOURCE — `engine.ts` ne nomme
`CLIENT_EVENTS.CALL_JOIN` qu'une fois, et cette fois-là est dans `requestJoin`. Mesuré :
**2** sites avant le lot, **1** après.

## Preuve

| gate | résultat |
|---|---|
| `bun test src/lib/calls/engine-rejoin-reconnexion-join-ack.test.ts` | **5 pass, 0 fail** — et **3 des 4 témoins de comportement étaient ROUGES** avant le correctif |
| le cliquet contre la source d'avant | ROUGE (2 sites) |
| `bun test src/lib/calls/` | **2 697 pass, 0 fail** (178 fichiers) |
| `npx tsc --noEmit -p apps/web/tsconfig.json` | aucune erreur |

## Ce qui est mûr, ce qui reste

| dimension | état |
|---|---|
| 1 Sécurité | **mûre** — un fantôme est une présence que la loi des cercles n'a pas autorisée ; il n'est plus créé sur ce chemin |
| 11 Maintenabilité | **mûre** — un seul émetteur de `call:join`, gardé par un cliquet de source |
| 13 Complétude | **partielle** — #23458, #23460, #23461 et #23447 restent du même audit, chacune avec son issue |

**Ce que le miroir Kotlin n'a pas reçu** : #23461 porte explicitement la même règle pour
iOS et Android, et reste ouverte — la dette est consignée, pas soldée.
