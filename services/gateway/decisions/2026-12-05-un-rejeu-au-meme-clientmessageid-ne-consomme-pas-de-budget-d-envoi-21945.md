## Un rejeu au même `clientMessageId` ne consomme pas de budget d'envoi (#21945)

**Date** : 2026-12-05 · **Issue** : #21945 · **Cycle** : 237

### Le défaut

Les deux budgets d'envoi de `MessageHandler` — `MESSAGE_SEND` (20/min par
compte) et `MESSAGE_SEND_PER_CONVERSATION` (10/10 s) — étaient débités **deux
crans au-dessus** de la garde d'idempotence. Le site qui SAIT qu'un envoi est un
rejeu (`MessagingService.handleMessage`, dédup précoce ou rattrapage `P2002`) ne
pouvait rien rendre à un seau situé chez son appelant.

Or « l'écriture n'a pas eu lieu » est ici le cas **NOMINAL** du dédoublonnage, et
le contrat des clients le PRESCRIT : sur un ack perdu, iOS se replie sur REST
puis réémet sur le socket **au même `clientMessageId`**
(`MessageSocketManager+Send.swift` : « le dedup gateway garantit l'absence de
doublon »), et l'outbox SQLite drainera le même message plus tard. Un seul
message pouvait donc payer trois ou quatre jetons pour une seule ligne écrite.

Conséquence mesurable : quatre messages rejoués deux fois chacun saturent la
fenêtre de 10 secondes d'une conversation, et le message **suivant — neuf — est
refusé**, opaquement avant #21944, pendant que le seau a été vidé par des rejeux
de messages que le serveur **possède déjà**.

> L'idempotence garantit « pas de doublon ». Elle ne garantit pas « un rejeu est
> gratuit », et c'est cette seconde moitié qui décide de ce que l'utilisateur
> peut encore envoyer.

### La décision

**Le jeton se REND**, sur le modèle `…Undoable` que le dépôt a déjà instruit
pour les budgets d'admission (`spendCommunitySalonAdmissionUndoable` +
`givenBackOnFailure`, #20740 / #20795).

L'autre réparation possible — déplacer le débit SOUS la garde d'idempotence —
est écartée : elle déplacerait aussi la protection contre une rafale de cids
**NEUFS**, la seule que ces deux seaux existent pour poser, dans une unité qui
ne les connaît pas.

#### Le rendu est BORNÉ, et c'est le cœur de la décision

Un rendu inconditionnel ferait d'un rejeu une **lecture de base gratuite et sans
plafond** : le dédup précoce coûte un `findFirst` par rejeu, et un script qui
réémet le même cid indéfiniment n'aurait plus rien à payer. On aurait ouvert une
surface d'amplification en fermant un défaut de budget.

`SOCKET_RATE_LIMITS.MESSAGE_SEND_REPLAY` la borne : **60 rendus par minute et
par compte**, dimensionnés sur l'enveloppe LÉGITIME de `MESSAGE_SEND` — les 20
messages qu'une minute admet, chacun rejoué trois fois (ack perdu ⇒ repli REST ⇒
réémission socket ⇒ drain de l'outbox). Au-delà, le rendu s'arrête et un rejeu
paie comme tout envoi.

Deux propriétés de cet arbitrage :

- **La dégradation est MONOTONE.** Dans le pire cas — allocation épuisée — le
  comportement redevient exactement celui d'avant ce lot.
- **L'allocation décide du RENDU, jamais de ce qui est SERVI.** Aucun refus neuf
  n'est introduit : un rejeu reste toujours honoré par la ligne existante, et
  aucun client n'a de nouveau code à lire.

#### Ce qui ne se rend PAS, et pourquoi

| cas | rendu ? | raison |
|---|---|---|
| rejeu servi (`isDuplicate`) sous l'allocation | **oui** | l'écriture n'a pas eu lieu |
| rejeu au-delà de l'allocation | non | borne de la surface d'amplification |
| jeton de COMPTE d'un envoi refusé par le seau de CONVERSATION | non | un geste refusé coûte une unité (#20795) — c'est une rafale |
| envoi refusé plus bas (longueur, blocage, permissions, mode lent) | non | idem : sonder une porte fermée ne redevient pas gratuit |
| jeton d'une fenêtre qui a ROULÉ | non | le magasin ne l'a plus ; créditer la suivante lui offrirait un jeton qu'elle n'a jamais chargé |

#### Ce que le lot COÛTE, chiffré

Dispenser un rejeu de payer élève le plafond de requêtes du chemin d'envoi. Le
chiffre, par compte et par minute :

| | avant | après |
|---|---|---|
| envois admis (écriture) | 20 | 20 |
| rejeux admis (lecture de dédup seule) | 0 au-delà des 20 | **60** |
| **total chemin d'envoi** | **20** | **80** |

Soit un plafond **quadruplé** sur les lectures de dédup — c'est le prix de
l'enveloppe légitime, et il est **borné, par compte, et sous le limiteur global
de 300 req/min par IP** qui garde déjà `POST /messages`. Le dire est le seul
moyen de le juger : un lot de budget qui annonce ce qu'il rend sans annoncer ce
qu'il ouvre ne se relit pas.

### La forme

- `SocketRateLimiter.spend()` est `checkLimit` qui **DIT en plus quelle fenêtre
  il vient de charger**. `checkLimit` en devient la projection booléenne, pour la
  douzaine de gestes qui n'ont rien à rendre. L'identité de la fenêtre est la
  seule chose qu'une seconde lecture ne peut pas reconstituer honnêtement :
  `getRateLimitInfo` appelé juste après un débit ne peut pas DIRE s'il regarde la
  même entrée, et son `resetTime` fabriqué (branche « entrée absente »)
  ressemble à celui d'une entrée vivante.
- `SocketRateLimiter.giveBack(key, config, spentWindow)` est un **NO-OP** dès que
  `spentWindow` ne correspond plus à l'entrée vivante. Un rendu échoue en rendant
  MOINS, jamais en rendant plus.
- `socketio/utils/message-send-budget.ts` est le **site unique** du débit et du
  rendu. Les deux transports socket portaient la même paire de gardes COPIÉE,
  sous deux noms de variable (`convRateLimitKey`, `convRateLimitKeyWA`) : c'est
  cette duplication qui a laissé le rendu manquer aux deux à la fois.
- `giveBackMessageSendBudgetOnReplay(budget, response)` lit le verdict là où il
  est : sur la réponse. Le drapeau `isDuplicate` est déjà posé par les DEUX
  chemins de dédup.

### Ce que #21946 change, et ce qu'il ne change pas

`giveBack` est `async` **par contrat, non par besoin** : le magasin est une `Map`
d'instance aujourd'hui, et #21946 le porte dans Redis. Un appelant qui attend
déjà `spend` ne doit pas changer de forme ce jour-là.

Le plafond reste donc celui du PROCESSUS tant que #21946 n'est pas livré — ce
lot ne corrige pas ce défaut-là et ne le masque pas : il le laisse exactement où
il est, sous son issue.

### Preuve

| porte | mesure |
|---|---|
| `message-send-budget.test.ts` | 8 témoins (neufs) |
| `socket-rate-limiter.test.ts` | 26 témoins (5 neufs) |
| `MessageHandler.test.ts` | 150 témoins, dont 4 neufs sur le rendu |
| `tsc --noEmit` (passerelle) | 0 |

**Six mutations, six témoins qui tombent** — un par propriété :

| mutation | ce qui tombe |
|---|---|
| aucun rendu | « un rejeu rend les deux jetons », « rendu deux fois », « seau séparé » |
| rendu qui ignore l'identité de la fenêtre | « une fenêtre roulée ne reçoit pas le jeton » |
| rendu non borné | « le rendu est borné par l'allocation » |
| handler : rendu retiré du transport TEXTE | « un rejeu rend les deux jetons » |
| rendu qui ignore `isDuplicate` | « un envoi neuf ne rend rien » |
| handler : rendu retiré du transport PIÈCES JOINTES | « le transport des pièces jointes rend aussi » |

### Et un double PARTIEL aurait tenu le rendu fermé en silence

Deux harnais énuméraient `SOCKET_RATE_LIMITS` **à la main**, deux budgets sur
les trente-cinq. `MESSAGE_SEND_REPLAY` y serait arrivé `undefined`, et le seul
symptôme aurait été **un rendu qui ne se produit jamais** — vert. C'est le
quatrième exemplaire de cette famille dans le dépôt (§ « un double PARTIEL d'un
module perd en silence tout ce que le module GAGNE »), et la forme juste reste
celle que la règle prescrit : `jest.requireActual` + surcharge ciblée.

**Soixante-deux autres harnais portent encore ce double partiel** (mesuré :
`CallEventsHandler`, `ReactionHandler`, `PostReactionHandler`). Aucun n'exerce le
chemin d'envoi, donc aucun ne rougit aujourd'hui — ce sont des **pièges armés**,
pas des pannes, et ils relèvent de leur propre lot.
