# Cycle 270 — un cœur, cinq déclarations : le mécanisme du rendu de budget n'a plus de jumelle (#23447)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-u5udmv` ·
**`dev` contenue** : `db1d41ccd` (les cycles 268 et 269, fusionnés) ·
**Issue** : #23447 · **Milestone** : « Un refus d'envoi dit « attends », et le
plafond qu'il annonce est celui de la grappe »

## Comment ce cycle a choisi son lot

Suivi nommé par les deux cycles précédents, LIBRE par issue, et instruit :
l'issue dit ce qui s'extrait, ce qui ne s'extrait pas, et le risque mesuré
(#22029 — « un double complet n'est pas neutre, il REMPLACE ce que la suite
observait »).

## Une prémisse de l'issue était PÉRIMÉE, et c'est le relevé qui l'a dit

L'issue demandait d'instruire : « `capture-budget` est-il de la même forme ? Son
`ReclaimableSpend` gouverne PLUSIEURS débits sous UNE allocation. » **Mesuré :
cet identifiant n'existe plus dans le dépôt** — #23409 a retiré le canal
`extras` en même temps qu'il déplaçait le rendu du jeton horaire au message.
`capture-budget` est donc, aujourd'hui, une copie VERBATIM du cœur, comme
`reaction-budget`.

La seule famille à plusieurs débits est **l'ENVOI** (compte puis conversation),
et c'est elle, pas la capture, qui a exigé la généralisation.

> **Une issue est une affirmation DATÉE.** Celle-ci avait raison le jour de son
> écriture et tort trois lots plus tard, sur le point précis qu'elle demandait
> d'instruire. Le relevé avant la première ligne n'est pas une formalité : il
> aurait fait écrire un cœur à N débits « pour la capture », qui n'en a qu'un.

## Ce que le lot fait

- `spendUndoableChain({ limiter, debits, allowance })` — N débits sous UNE
  allocation, dépensés DANS L'ORDRE. Deux propriétés de `message-send-budget`
  passent de son fichier à la STRUCTURE : l'ordre, et le fait que **le jeton
  pris avant celui qui refuse NE SE REND PAS** (#20795, décision de #21945).
- `spendUndoable` devient le SUCRE d'une chaîne d'un terme, et garde sa forme
  (`allowed` / `resetInMs`) : les deux familles d'appel et leurs témoins sont
  inchangés.
- Les trois aînées délèguent, et `UndoableReactionBudget` est désormais
  `UndoableBudget`.
- **Zéro copie** de `once` ni de `NOTHING_TO_GIVE_BACK` hors du cœur, et un
  **cliquet** qui rougit si un sixième site appelle `x.giveBack(` sans déclarer
  son rôle.

## Le lot a dû se corriger lui-même, DEUX fois, et sur la même leçon

**Premier jet** : les cinq **ports de limiteur** devenaient des alias du port du
cœur (« cinq ports identiques étaient cinq occasions de divergence »). Le
cliquet de #22161 l'a refusé — il lit la DÉCLARATION d'un port pour dire ce
qu'il INTERDIT et à qui, sa carte d'alias est PLATE, et un alias d'alias en sort
`indécidable`. Les ports s'ÉCRIVENT donc, et la raison est sur place.

**Second jet** : le cliquet neuf cherchait `giveBack(` et comptait les
DÉCLARATIONS de ces mêmes ports comme des rendus. Le discriminant est
`\.\s*giveBack\s*\(` — **le point du receveur est ce qui sépare « rend un
jeton » de « nomme la méthode »** — et ce que le balayage ne voit pas est écrit
dans son en-tête.

> Les deux corrections sont la MÊME leçon, et c'est la troisième fois en une
> journée que je la paie : **ce que les balayages du dépôt lisent, ce sont des
> littéraux.** Une loi dans un helper, un port dans un alias, une méthode sans
> son receveur — chaque indirection rend aveugle l'instrument qui garde la
> règle.

## Ce que le lot NE déplace pas, et pourquoi

Les cinq **arbitrages de sévérité** restent dans le module de leur famille
(#23402 se paie en confidentialité, #22036 est un piège armé, #23404 a le no-op
pour cas nominal, #21945 décrit un contrat client, #23405 sépare qui DÉCLARE de
qui APPLIQUE). C'est là qu'un futur lot de cette famille les cherchera, et les
remonter au cœur les rendrait moins probables à relire. Le cœur ne sait rien de
la famille qui l'emploie, et son doc-comment le dit.

## Preuve

| gate | résultat |
|---|---|
| `undoable-socket-budget.test.ts` (neuf) | **6 pass** — la chaîne, son rendu total, l'idempotence, l'allocation épuisée, et le refus qui ne rend rien |
| `undoable-budget-single-core-ratchet.test.ts` (neuf) | **3 pass** ; **prouvé ROUGE** en réécrivant une famille avec sa propre mécanique (2 témoins tombent) |
| les 18 suites de `socketio/utils/__tests__` | **210 pass**, **aucun témoin de famille réécrit** |
| cliquets, balayages et gardes de la passerelle | voir le commit |
| `tsc --noEmit` | vert |
| budgets | cœur 103 → 172 ; envoi 194 → 186 ; réaction 147 → 126 ; capture 234 → 199 — **678 → 683 lignes, soit +5** |

### Le compte de lignes ne baisse pas, et il ne faut pas prétendre qu'il baisse

Un premier jet de ce journal écrivait « le dépôt perd 60 lignes ». **Mesuré : il
en gagne 5** (678 → 683), parce que ce que les trois familles perdent en
mécanique, le cœur le gagne en doc-comment — et c'est le bon échange, mais ce
n'est pas celui qu'on annonçait. Le gain de ce lot n'est pas une taille, c'est
qu'il n'existe plus qu'UN endroit où la mécanique peut dériver. *Un compte est
une affirmation, et celle-là était fausse dans le sens flatteur.*

## Deux choses apprises en écrivant les témoins

- **Le `keyPrefix` est ce qui SÉPARE deux seaux d'un même acteur**
  (`SocketRateLimiter.localKey`). Trois configs de test sans préfixe partagent
  UN seau, et les témoins mesurent la somme — cinq rouges avant de le voir.
- **Un geste REFUSÉ compte quand même** (#20795). Le témoin du refus assert
  donc l'INVARIANCE du compte sous `rendre()`, jamais une valeur qu'on
  croirait savoir.
