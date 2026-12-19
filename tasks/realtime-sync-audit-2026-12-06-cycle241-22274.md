# Cycle 241 — Lot CÉDÉ : j'ai narrowé trois ports de limiteur pendant qu'une autre session mesurait que la classe NOMINALE est la forme forte (#22274, cédée à #22161 / PR #22255)

**Date** : 2026-12-06 · **Branche** : `claude/exciting-planck-688e6f` ·
**Issue** : #22274 (fermée, cédée) · **Gagnante** : #22161 via PR #22255 ·
**Instruit par** : #21946, #22029, #6160, #10203, #18654

## Ce que ce cycle livre

**Du code : rien.** Une leçon, ce journal, et trois issues à jour. C'est le
résultat honnête : `dev` portait déjà une réponse meilleure que la mienne, écrite
avec sa mesure et son cliquet, et mon lot l'aurait REGRESSÉE.

## La moitié juste, et la moitié qui a tout retourné

Le cycle 240 désignait #22161 nommément : convertir onze doubles injectés du
limiteur socket et étendre le discriminant du cliquet de #22029.

**La première mesure a fait tomber la prémisse de l'issue, et c'était juste.** Les
dépendances que ces littéraux alimentent ne déclarent pas la classe :

```ts
// src/socketio/call-preview-events.ts:40 — et neuf autres, identiques
readonly rateLimiter: Pick<SocketRateLimiter, 'checkLimit'>;
```

`{ checkLimit: async () => true }` est donc **COMPLET contre son contrat**. Les
convertir aurait élargi onze doubles au-delà de ce que leur production peut
toucher et rendu INERTES leurs témoins de refus, qui pilotent `checkLimit` par
`mockResolvedValueOnce(false)`. Le relevé de l'issue était faux aussi sur sa
PORTÉE : onze sites annoncés, **seize** mesurés par une regex d'une ligne.

**Puis j'en ai tiré la règle inverse, et c'était faux.** « Un port déclare ce
qu'il UTILISE » : j'ai narrowé à `Pick<SocketRateLimiter, 'spend'>` les trois
sites qui déclaraient la classe entière, posé un cliquet à inventaire vide, un
gel de type et une décision écrite.

`SocketRateLimiter` porte quatre membres PRIVÉS (`limits`, `cleanupInterval`,
`localKey`, `cleanup`). Son type est **NOMINAL** : aucun objet littéral ne le
satisfait, même complet sur les sept méthodes publiques. Déclarer la classe EXIGE
la vraie instance. Un `Pick<…, 'spend'>` est STRUCTUREL, et un limiteur MUET
l'habite sans aucun cast :

```ts
const muet: Pick<SocketRateLimiter, 'spend'> = {
  spend: async () => ({ allowed: true, window: 0, resetInMs: 0, clusterCounted: false }),
};            // tsc VERT — un seau de débit qui autorise TOUT
```

> **Un port étroit n'est pas toujours plus fort qu'une surface large.** Le
> narrowing est un resserrement de CONTRAT et un relâchement de GARDE, et sur un
> seau de débit seul le second compte. La question n'était pas « ce champ
> déclare-t-il plus qu'il n'emploie ? » mais **« qu'est-ce que ce type INTERDIT,
> et à qui ? »**.

## L'autre session a parcouru le même arc et fini à l'opposé

PR #22255, branche `claude/limiteur-port-etroit-22161`, fusionnée dans `dev` à
14 h 53 — pendant que je mesurais :

| commit | ce qu'il fait |
|---|---|
| `e73c5feb5` | narrowe les ports — ma conclusion |
| `8d6b49826` | documente « un double se juge contre le port que son appelant déclare » |
| `c30b67b69` | **« le narrowing du limiteur est REVERTI — la classe est NOMINALE, donc la forme FORTE »** |

Son cliquet, `socket-limiter-dependency-port-ratchet.test.ts`, **gèle les trois
sites nominaux et rougit si l'un est affaibli en port structurel** : l'exact
inverse du mien. Et il porte deux règles que je n'avais pas — la publication des
élargissements `indécidable` (sept formes que le balayage ne sait pas résoudre),
et le refus du **CAST**.

Ce dernier point retire le dernier étai de ma thèse. **C'est le cast qui explique
#21946, pas la largeur du port** : le site qui est tombé déclarait déjà la classe
nominale, donc interdisait tout littéral, et son harnais posait
`as unknown as CallClientReportDeps` six lignes plus bas. Mon analyse décrivait un
mécanisme qui n'avait pas joué.

Les deux régimes coexistent chez eux PAR DÉCISION, et c'est la bonne forme :
nominal sur les trois relais de passage (aucun refus à piloter, donc exiger la
vraie instance ne coûte rien), structurel sur les dix surfaces d'appel et la
capture (leurs suites PILOTENT le refus).

## Deux erreurs de MESURE dans le même lot, de la même famille

**Le gel de type a d'abord AJOUTÉ deux erreurs au gate A** (76 → 78), après que
j'avais « vérifié l'instrument dans les deux sens » par un sondage isolé. Le
sondage assignait `{ a }` à `Pick<Full, 'a' | 'b'>` — un `Pick` qui CHEVAUCHE le
double, donc `TS2741` sur la DÉCLARATION. Le site écrivait `{ checkLimit }` à
`Pick<…, 'spend'>`, sans chevauchement : propriété EXCÉDENTAIRE, `TS2353`, posée
sur la ligne de la PROPRIÉTÉ, hors de portée d'une directive posée sur la ligne
suivante.

**Et j'ai publié une table fausse de deux crans.** Elle annonçait « 4 méthodes
manquantes et plus ⇒ `TS2740`, muselé par le gate A ». Mesuré :

| manquantes | code | muselé |
|---|---|---|
| 1 | `TS2741` | non |
| 2 à **5** | `TS2739` | non |
| **6** et plus | `TS2740` | oui |

Mon sondage avait testé 1, 2, 3 et 6 ; j'avais **interpolé** le milieu et écrit
le résultat comme une mesure. L'écart retournait le verdict : au site nominal, un
littéral complet manque les **quatre** privés, donc `TS2739`, donc **VU** par le
gate A — la conception de `dev` est gardée par le compilateur, là où ma table la
donnait pour aveugle.

> **Une mesure a une portée, et une mesure JUSTE sur une forme voisine est le
> pire des cas** : elle donne la confiance sans la couverture, quand une mesure
> absente laisse au moins la question ouverte.

## Ce qui a empêché le lot d'atterrir — deux instruments, aucune relecture

- **Le compte écrit avec sa PORTÉE.** La suite complète rendait **7 suites rouges
  pour 18 témoins** là où le `CLAUDE.md` en documente **6 pour 17** (binaires
  `heif-convert` / `avifenc` / `jpegtran` absents du conteneur) ; les six
  rejouées seules rendent exactement 17. **C'est l'écart d'UN qui a nommé le gel
  de type fautif.** Sans ce compte, et sans sa portée — « mesuré sur la suite
  ENTIÈRE », que le cycle 240 avait pris la peine de remesurer — le septième
  rouge se serait fondu dans « les rouges connus du conteneur ».
- **La fusion de `dev` AVANT la PR** (#18654). C'est elle, et rien d'autre, qui a
  mis les deux conclusions face à face : trois conflits, dont deux portaient le
  revert d'autrui avec sa raison écrite.

**Et un corollaire qui a failli coûter le revert de quelqu'un d'autre :**
`socket-rate-limiter.ts` a fusionné **sans conflit**, et mon narrowing a gagné en
silence sur le `c30b67b69` qui le revertait — leur changement touchait le
doc-comment au-dessus, le mien la ligne du paramètre. Deux sessions en désaccord
sur une DÉCISION produisent un conflit là où elles se chevauchent et un merge
propre partout ailleurs. **Après une fusion qui touche un fichier disputé, relire
le fichier ENTIER, pas le diff**, qui montre deux changements légitimes — même
famille que le cycle 231 (« deux sessions qui ajoutent le même délégué fusionnent
sans conflit, et la seconde gagne en silence »).

## Ce que le cycle a décidé de garder, et ce qu'il a jeté

| artefact | sort |
|---|---|
| `socket-limiter-port-sweep.ts` + `socket-limiter-wide-port-ratchet.test.ts` | **supprimés** — ils déclarent défectueux les trois sites que `dev` gèle |
| la décision « un port déclare ce qu'il utilise » | **supprimée** — `dev` a tranché l'inverse, avec sa mesure |
| le § ajouté au `CLAUDE.md` de la passerelle | **remplacé** par celui de `dev`, qui dit juste |
| le narrowing des trois ports | **reverti** à la version de `dev` |
| la leçon | **gardée**, réécrite sur ce qui est vrai |

## Suivis ouverts

- **#22161** est traitée par PR #22255, déjà dans `dev`. Mon commentaire de
  clôture de #22161 (posté avant la fusion) affirme que le défaut est la largeur
  du port : **il est faux et a été corrigé par un second commentaire.**
- **#22130** — les 118 doubles partiels des quatre autres modules de constantes
  pures (hérité des cycles 239-240, intact).
- **#21984** — la garde structurelle de la pollution inter-fichiers de
  `Tests · web` (intacte).
- **Suivi de l'audit de #21946, point S6** : l'alignement de la fenêtre sur
  l'époque corrèle la frontière de TOUS les sujets de la flotte, ce que la
  décision ne traite pas. À instruire le jour où l'on déploie N > 1.
- **La divergence de clé** entre `ReactionHandler` (`userId` résolu) et
  `AttachmentReactionHandler` (`userIdOrToken`) : antérieure, intacte.
- **`LOCATION_LIVE_STOP` est idempotent sans le savoir** (cycle 238) : inchangé.
- **#22060**, **#21993**, **#21661**, **#21625 point 2**, **#21683** — hérités
  des cycles 232-240, intacts.
- **Pour le cycle 242** : ne pas reprendre un lot désigné sans relever d'abord
  les branches distantes vivantes sur ses chemins. `git ls-remote --heads origin
  'claude/*'` filtré sur les mots de l'issue aurait rendu
  `claude/limiteur-port-etroit-22161` avant la première ligne de code — c'est la
  règle de la branche poussée tôt (#5243) lue du côté de celui qui ARRIVE, et
  elle n'était pas appliquée.
