# Cycle 299 — un cliquet DÉRIVE les sites capables de déclarer l'adresse de l'émission (#23894)

**Date** : 2026-12-14 · **Branche** : `claude/exciting-planck-tx5gno` · **Issue** : #23894
· **Milestone** : « La file hors ligne arme pour qui l'émission n'a pas atteint, pas pour qui est connecté »

## Relevé de terrain

`node scripts/ci/dev-verte.mjs` : **ROUGE**, verdict `failure` du 2026-12-14T05:36Z
sur `2d9c6751` — **le même verdict que le cycle 298 a déjà instruit**, désormais
périmé de **88 commits**, avec 10 runs évincés depuis. Les quatre suites qu'il
nomme (shared ×2, passerelle tranche 3/3, couverture fusionnée) ont été mesurées
VERTES sur la tête par le cycle 298, qui a identifié les deux PR réparatrices
(#23922, #23912). La tête de `dev` n'est donc pas rouge : elle est **non jugée**,
et ce lot ne rejoue pas ce diagnostic.

`node scripts/ci/lot-libre.mjs 23894 --moi claude/exciting-planck-tx5gno` : **LIBRE**
(0). #23885, #23899 et #23884 l'étaient aussi ; #23894 a été prise parce qu'elle
continue directement le lot du cycle 297 (#23892) dont elle est le suivi écrit.

## Ce que le lot livre

Un cliquet SÉPARÉ — `src/__tests__/live-audience-declaration-sweep.ts` et son
test — qui exige que chaque site **capable** de déclarer `liveAudience` le fasse.
Il ne se greffe pas sur `live-emission-before-enqueue-sweep.ts`, qui garde
l'ORDRE de l'émission et de l'enfilage : un instrument, une question.

### Il DÉRIVE, en trois maillons, et rien n'est énuméré à la main

| maillon | ce qu'il rend | mesuré |
|---|---|---|
| les types dont le corps déclare `liveAudience` | `OfflineParticipantQueueParams`, `MessageMutationQueueParams`, `LinkMessageQueueParams`, `PostMessageSyncFanOutParams` | **4** |
| les noms dont une signature prend un paramètre de ces types, **avec leur arité** | les 6 fonctions et ports d'enfilage, plus `_enqueueOfflineEventForParticipants` (type littéral) | **8** signatures |
| les appels de ces noms | les sites, jugés sur leur littéral | **20** |

### Le verdict du dépôt au 2026-12-14

| verdict | compte |
|---|---|
| `déclare` | **13** |
| `nu` — le défaut | **0** |
| `indécidable` — un relais, publié plutôt que certifié | **7** (5 argument non littéral, 2 littéral composé par spread) |

**Les deux inventaires de dette sont VIDES**, et ils restent DEUX, jamais un :
`ADRESSE_DECIDEE_ROOM_ONLY` (« ce site adresse le salon seul, quelqu'un a lu son
`io.to(...)` ») et `NON_INSTRUIT` (« personne n'a encore lu ce site »). Les
confondre transformerait une dette en autorisation — on lirait toujours
« décidé ». Le troisième inventaire, `RELAIS_RESOLUS`, n'est pas une dette : ses
sept entrées portent chacune la résolution ÉCRITE qui nomme **quel appelant
compose l'objet**, et le cliquet exige la liste dans les DEUX sens (une entrée
périmée rougit autant qu'un indécidable non résolu).

### Et le compte « 14 » de la décision n'est pas celui-ci

`decisions/2026-12-14-…-23892.md` § « Portée mesurée » annonce 14 sites. Ce
cliquet en rend 20, dont 13 composent. **Les deux comptes répondent à deux
questions** : la décision énumérait les ADRESSES, lues sur l'expression
`io.to(...)` ; celui-ci énumère les SITES D'APPEL capables de déclarer, relais
compris. Ni l'un ni l'autre n'est faux, et les aligner par un chiffre aurait été
le vrai défaut (leçon 261) — celui-ci se **remesure par une commande**, l'autre
pas.

## Trois défauts de l'instrument, trouvés en l'écrivant, tous du MÊME genre

Aucun ne rendait un faux vert sur un site présent : les trois faisaient rendre
**un site de MOINS**. C'est la forme la plus coûteuse pour un balayage négatif,
parce qu'un site absent du relevé est indiscernable d'un site conforme.

| défaut | ce qu'il coûtait |
|---|---|
| une regex **globale** réutilisée d'un fichier à l'autre garde son `lastIndex` | le début de chaque fichier après le premier, donc un relevé qui dépend de l'ordre de `readdirSync` |
| la **flèche** `=>` comptée comme un chevron fermant | profondeur sous zéro ⇒ les virgules suivantes cessent d'être de premier niveau ⇒ arité fausse ⇒ site EXCLU (2 sites déclarants) |
| la **comparaison** `sealed.size > 0` comptée de même | idem (2 sites déclarants, dont `broadcastMessageMutation`) |

Et un quatrième, de polarité inverse : la recherche du corps d'une déclaration de
type ne s'arrêtait pas au `;`, si bien qu'un alias d'une ligne
(`type MutationPrisma = Pick<…>;`) **empruntait l'accolade du type suivant** et se
faisait certifier capable de déclarer — d'où deux faux noms d'entrée et, par eux,
195 faux sites.

> **Un balayage ne signale jamais un site de moins.** Un rouge pose une question ;
> un relevé amputé n'en pose aucune, et son vert a exactement la forme d'une
> absence de défaut. D'où le témoin de PORTÉE, et d'où les quatre planchers qu'il
> garde : types, noms d'entrée, sites, **et sites DÉCLARANTS** — ce dernier étant
> le seul qui tombe quand l'instrument cesse de reconnaître une déclaration.

Détail : `tasks/lessons/2026-12-14-un-balayage-negatif-ne-signale-jamais-un-site-de-moins.md`.

## Ce que ce lot n'est PAS

**Une optimisation, pas une garde de correction**, et c'est écrit en tête du
module parce que cela décide de ce qu'on fait quand le cliquet tombe. Le défaut
de #23892 est `'conversation-room'`, la valeur qui ARME : un site qui omet sa
déclaration **sur-enfile**, et les trois clients absorbent le doublon (#16687).
Ce qui se paie est une écriture Redis par événement et par pair ayant fermé son
fil — presque tout le monde presque tout le temps — jamais un message.

**La réparation attendue est donc une déclaration DÉRIVÉE de l'expression qui
compose l'adresse, jamais un `'participant-rooms'` d'habitude de famille.** Une
déclaration fausse est strictement pire que son absence : elle fait TAIRE la file
pour un pair que l'émission n'a pas atteint, et ce qui se perd alors est le
message.

## ROUGE prouvé quatre fois

| mutation | ce qui tombe |
|---|---|
| `broadcastViewOnceFact` perd sa déclaration | **1** — le témoin des sites nus, qui NOMME le site |
| `RELAIS_RESOLUS` vidé | **1** — les sept indécidables non résolus |
| une entrée de `RELAIS_RESOLUS` qui ne correspond à aucun site | **1** — le sens inverse, celui qui empêche l'inventaire de se fossiliser |
| `liveAudience` renommé dans `OfflineParticipantQueueParams` | **2** — la portée s'effondre ET l'inventaire devient faux |

## Gates

| gate | résultat |
|---|---|
| `npx tsc --noEmit` (passerelle) | **0** |
| témoins neufs | **3** (portée, sites nus, indécidables) |
| suites de balayage voisines (`live-emission-before-enqueue`, `live-emission-sweep-traps`, `detached-promise-catch`) + la neuve | **4 suites / 13 témoins verts** |
| `gates-transverses.mjs gateway` | **227 cliquets — 224 verts, 3 rouges**, tous dans la famille des binaires absents (`heif-convert`, `avifenc`, `jpegtran`) ⇒ verdict PARTIEL annoncé par l'outil |
| `gates-transverses.mjs --self-test` | VERT sur les trois zones ; le cliquet neuf est AUTO-DÉRIVÉ (227 = 226 dérivés + 1 déclaré, sur 3 561 suites) |
| `dev` contenue | `7dcb90c06` (fusionnée dans la branche, gates rejoués sur l'arbre FUSIONNÉ) |

## Ce qui reste, nommé

- **Les quatre limites du cliquet sont écrites dans son doc-comment**, avec leur
  conséquence : relais et spread (publiés `indécidable`), le site d'appel jugé et
  jamais la fonction appelée, l'homonymie résolue par l'ARITÉ et non par la
  portée, et un `Omit<…>` qui retirerait `liveAudience` d'un type capable. Les
  trois dernières tombent du côté du FAUX DÉFAUT, jamais de la fausse
  certification.
- **La famille réaction reste hors périmètre, par le TYPE.** Ses six transports
  passent un `ReactionOfflineQueueParams` qui ne déclare pas `liveAudience` :
  `enqueueOfflineReactionEvent` déclare pour eux, comme il porte leur `dedupKey`.
  Un site qui ne PEUT pas déclarer n'est pas en dette, il est hors sujet.
- **`a<b` et `a >b` sans espace** sortent du relevé à une arité fausse. Aucun
  formateur de ce dépôt ne les produit ; la limite est écrite plutôt que gardée.
