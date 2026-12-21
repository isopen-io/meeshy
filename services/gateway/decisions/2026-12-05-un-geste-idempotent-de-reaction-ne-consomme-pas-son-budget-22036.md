## Un geste idempotent de réaction ne consomme pas son budget (#22036)

**Date** : 2026-12-05 · **Issue** : #22036 · **Cycle** : 238 · **Instruit par** : #21945

### Le défaut

Les quatre handlers de réaction du temps réel — message, pièce jointe,
publication, commentaire — débitaient leur seau **au-dessus** de leur garde
d'idempotence. Huit branches déclarent « rien n'a changé dans la base » et
rendent `success` ; dans les huit, le jeton restait consommé.

C'est la forme que #21945 a fermée pour l'ENVOI, posée à la question qui le
généralise : *quel autre budget du temps réel est débité au-dessus d'une garde
qui rend l'écriture inutile ?*

| handler | seau | branches no-op |
|---|---|---|
| `ReactionHandler` | `REACTION_ADD` / `REACTION_REMOVE` (30/min) | `addResult.unchanged`, « already absent » |
| `AttachmentReactionHandler` | les mêmes configs, clé `userIdOrToken` | `!changed`, `!removed` |
| `PostReactionHandler` | `POST_REACTION_RATE_LIMIT` (30/min) | `reaction.unchanged`, `!removed` |
| `CommentReactionHandler` | `COMMENT_REACTION_RATE_LIMIT` (30/min) | `reaction.unchanged`, `!removed` |

Ce qui rend le constat réel et non théorique : **le dépôt NOMME la population
concernée sur le site même de chaque garde** — « optimistic-UI double-fire, *a
socket retry after a lost ACK*, or a second device echoing the same tap » — et
le rejeu n'est pas une hypothèse, l'outbox iOS portant une sorte
`.sendReaction` avec sa politique de réessai aux côtés de `.sendMessage`. La
garde d'idempotence a été écrite EN CONNAISSANCE du rejeu ; c'est le budget,
une dizaine de lignes plus haut, qui l'ignore.

### Sévérité, dite plutôt que tue

Les quatre seaux sont à 30 par minute, contre 10 par 10 s pour
`MESSAGE_SEND_PER_CONVERSATION` : la saturation par rejeux est bien plus dure à
atteindre que celle de #21945. **Piège armé et imprécision de budget, pas panne
mesurée.**

### La forme : un rendu BORNÉ, à un site unique

`socketio/utils/reaction-budget.ts` — `spendReactionBudget({ limiter, actorKey,
budget, replayAllowance })` rend `{ allowed, resetInMs, rendre }`, et `rendre()`
n'est appelé que par une branche qui SAIT que la base n'a pas bougé. Un geste
REFUSÉ rend un budget dont `rendre` est un no-op : la structure interdit le
rendu d'un refus au lieu de le déconseiller (#20795 — sonder une porte fermée
reste payant).

Quatre allocations, dimensionnées sur l'enveloppe LÉGITIME du seau qu'elles
dispensent (ses 30 gestes, chacun rejoué trois fois) : `REACTION_ADD_REPLAY` et
`REACTION_REMOVE_REPLAY` (90/min), plus les deux locales
`POST_REACTION_REPLAY_ALLOWANCE` et `COMMENT_REACTION_REPLAY_ALLOWANCE`. Un seau
par SENS : saturer les rejeux d'ajout ne doit pas fermer le rendu d'un retrait,
qui est l'autre moitié du double-tap.

**Ce que le lot OUVRE**, et le dire en fait partie : le plafond du chemin de
réaction passe, par compte et par minute, de **30 à 120** — 30 gestes écrivants
plus 90 no-op dispensés. Borné, par compte, et sous le limiteur global de
300 req/min par IP. Même forme que le 20 → 80 de #21945.

Deux propriétés rendent le lot livrable seul : la dégradation est **MONOTONE**
(allocation épuisée ⇒ comportement d'avant le lot) et l'allocation décide du
RENDU, jamais de ce qui est SERVI — aucun refus neuf, aucune moitié cliente.

### Ce que le rendu dispense n'est pas du gâchis, et ce n'est pas uniforme

La question de #21945 — *que devient GRATUIT quand je le rends ?* — n'a pas la
même réponse selon la famille. Sur la publication et le commentaire, la garde
no-op est **sous** l'agrégation (`createUpdateEvent`), donc un no-op dispensé a
déjà payé une lecture d'agrégat ; sur le message, la garde est au-dessus.

**Et cette agrégation ne peut pas passer sous la garde** : elle compose le
`data` de l'accusé, qu'un accusé nu fait rejeter au décodeur iOS
(`malformedResponse`, écrit sur les deux sites). Ce n'est donc pas une lecture
gâchée qu'on dispenserait, c'est une lecture dont le client REÇOIT le résultat
et qu'il lui faut — ce qui affaiblit l'argument d'amplification au lieu de le
renforcer, et que la borne tient de toute façon.

### `ReactionHandler` perd sa seconde lecture

Le refus se composait par `getRateLimitInfo` appelé APRÈS le débit. `spend`
rendant déjà le reste de fenêtre, cette seconde lecture disparaît : elle ne peut
pas DIRE si elle regarde la même fenêtre, et son `resetTime` fabriqué (branche
« entrée absente ») ressemble trait pour trait à celui d'une entrée vivante.

### Les trois gestes voisins, et pourquoi aucun n'a de jeton à rendre

Le critère de fin de l'issue demandait la réponse ÉCRITE, même quand elle est
« rien ».

| geste | ce que fait un rejeu | verdict |
|---|---|---|
| `MESSAGE_DELETE` | la relecture porte `deletedAt: null`, donc une seconde suppression ne trouve rien et répond « Message not found » | **REFUS**, pas un geste déjà satisfait — un refus coûte une unité (#20795). Aucune branche d'idempotence à doter |
| `CONVERSATION_JOIN` | rejoindre un fil déjà rejoint LIT l'appartenance, rejoue les épingles en direct, émet `CONVERSATION_JOINED` et calcule la pastille | le geste FAIT et SERT à chaque fois : le débit paie des lectures qui ont lieu |
| `LOCATION_LIVE_START` | `_openSession` REMPLACE l'entrée (nouvelle échéance, nouvelles coordonnées) et rediffuse | une écriture à chaque fois, jamais un no-op |

Aucun des trois ne porte de branche nommée « idempotent » ou « unchanged » — ce
que l'issue avait mesuré, et qui est la raison de ne pas deviner.

### Ce que le lot ne corrige PAS

Le magasin reste une `Map` d'INSTANCE : le plafond comme l'allocation sont ceux
du PROCESSUS, et `#21946` les porte dans Redis. `giveBack` est `async` par
contrat pour que ce portage ne change pas la forme de ses appelants.

La divergence de clé entre `ReactionHandler` (`userId` résolu) et
`AttachmentReactionHandler` (`userIdOrToken`), qui partagent pourtant les mêmes
configs, est antérieure à ce lot et hors de son ressort : ce que le lot garantit
est que le rendu RESPECTE la clé qui a été débitée.

### Preuve

Neuf mutations, neuf témoins qui tombent — un par propriété, et aucune n'en fait
tomber deux au même endroit, ce qui atteste que les témoins pinnent des
propriétés distinctes et non une implémentation. Témoins contre le VRAI
`SocketRateLimiter` : un double qui rend ce qu'on lui dit rendrait `allowed` au
geste n° 31 avec ou sans rendu, et les quatre témoins de handler seraient verts
sur le défaut.
