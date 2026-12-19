# 2026-11-28 — L'audit de #20779 avait raison : la prémisse était fausse (#20814)

**Date** : 2026-11-28 · **Branche** : `claude/exciting-planck-cpf8a3` · **Issue** : #20814 · **Corrige** : #20779

Suivi immédiat de #20779, fusionné quelques minutes plus tôt. Son audit
adversarial a été lancé AVANT la fusion et rendu APRÈS : l'auto-merge du dépôt
(#9226 — « toute PR vers `dev` fusionne automatiquement dès la CI verte ») a
fusionné la PR dès que la CI est passée verte. **Le gate existait, l'audit a
tourné, et l'ordonnancement ne l'a pas attendu.**

> **Un gate qui tourne en parallèle d'une fusion automatique n'est pas un gate,
> c'est un avis.** La leçon n'est pas de retirer l'auto-merge — il est voulu et
> il est juste — mais de lancer l'audit AVANT d'ouvrir la PR quand le lot entre
> dans les familles que #9226 soumet à l'audit. Le coût ici a été nul (correction
> en avant, même jour) ; il n'est pas nul en général.

## B1 — la prémisse, et pourquoi elle a tenu si bien

#20779 soustrayait l'audience ENTIÈRE sur cette phrase, qu'il a écrite DEUX fois
(module et décision) :

> « Tout utilisateur connecté se tient dans sa propre `ROOMS.feed(soi)`
> (`feed:subscribe`), donc la boucle de #20711 l'a déjà atteint. »

`feed:unsubscribe` existe — `SocialEventsHandler.handleFeedUnsubscribe` →
`socket.leave(ROOMS.feed(userId))` — et **iOS comme Android l'émettent** en
quittant l'écran du fil. Un lecteur de l'audience qui a quitté le fil puis
ouvert le détail du post n'était atteint par AUCUNE des deux boucles : la charge
commune l'exclut (`companionSilenced`), sa feed room ne le contient plus, et le
nouveau site le soustrait. **Zéro livraison** — le symptôme même de #20779, sur
une population PLUS GRANDE que celle qu'il servait.

Ce qui l'a rendue crédible : elle était VRAIE de ce que `feed:subscribe` fait.
Elle décrivait un verbe sans chercher son jumeau.

> **Une prémisse sur le COMPORTEMENT CLIENT se vérifie dans le client.** C'est
> « cette entité a-t-elle une JUMELLE ? » appliqué à un **verbe de room** —
> cinquième forme de cette question, après la table, le site, le moment et le
> médium. Et le jumeau d'un `subscribe` porte son nom : il n'y avait pas à le
> chercher loin, il y avait à le chercher.

La question juste n'est pas « ce lecteur est-il dans l'audience ? » mais **« CETTE
socket est-elle dans la feed room qui la servirait ? »**. La socket porte ses
rooms : la réponse était déjà en main, et le grain par socket était déjà celui
du module.

## B3 — la table de coût mesurait le petit terme

« Une commande, indépendante du nombre de sockets », « ~70 µs », « c'est du
bruit ». La partie Redis était exacte, vérifiée dans la source de l'adaptateur,
**et décrivait le terme qui ne domine pas** : `fetchSockets` parcourt tous les
sockets de la room (O(N)), la boucle les apparie room par room, et un socket
porte une room `conversation:` par participation vivante **sans plafond**
(`join-user-conversations.ts` n'a aucun `take`).

| room | boucle livrée par #20779 | boucle qui prend le plus petit |
|---|---|---|
| 500 sockets × 44 rooms | 753 µs | 200 µs |
| 2 000 × 124 | 2 544 µs | 247 µs |
| 5 000 × 204 | **12 375 µs** | 1 724 µs |

35× à 175× le chiffre publié, synchrone sur la boucle d'événements, à chaque
édition — et le banc de #20779 tenait dans 1 à 25 sockets.

> **Un banc qui mesure la DÉPENDANCE ne mesure pas le DÉPÔT.** Devant une table
> de coût, demander **ce qui CROÎT**, pas ce qui a été chronométré.

Et c'était la **troisième** affirmation de coût de ce lot à ne pas tenir sur le
chemin — après la couche de court-circuit dupliquée et le spread
`[...recipients, authorId]`, tous deux corrigés par le lot lui-même. Les deux
premières étaient des broutilles ; la troisième est d'un ordre de grandeur.
**Trois fois la même erreur dans un cycle dit que ce n'est pas l'inattention :
c'est que l'affirmation de coût était rédigée depuis l'UNITÉ et jamais relue
depuis le CHEMIN.**

`lecteursSeparesDe` prend désormais le plus petit des deux ensembles **par
socket**, sur deux lectures de `.size` en O(1) : aucun des deux n'est « le
petit » par nature, leurs tailles suivant des causes indépendantes (les
conversations d'un socket, les blocages de la plateforme autour des compagnons).

## B2 — la cinquième nature était un libellé

#20779 a ajouté `'lecture-de-room'` au cliquet de la room du post sans toucher
au discriminant. Les deux seules occurrences de `ROOMS.post(` du module étaient
des **doc-comments** — il RECEVAIT la room composée — donc l'entrée de
l'inventaire était tenue par de la PROSE, et un site neuf de cette nature
passait **7/7 verts**.

**Réparé par la CONCEPTION, pas par l'outil** : le module reçoit `postId` et
compose `ROOMS.post(postId)` lui-même, après son court-circuit. L'entrée repose
donc sur du code, la composition est gratuite dans le cas nominal, et tout
lecteur futur qui compose son adresse de la même façon est relevé par la clause
qui existait déjà.

**L'élargissement du discriminant a été ESSAYÉ et REJETÉ sur mesure**, et c'est
la partie réutilisable : conjoint à une mention de room il est **subsumé** (les
22 appelants de `fetchSockets` du dépôt ont été relevés — un seul mentionne une
room de post) ; conjoint au littéral `post:` il rend un **faux positif**,
`MeeshySocketIOManager` lisant `ROOMS.user(` avec pour seule mention un
commentaire sur le nom d'événement `post:liked`.

> C'est « un balayage qui cherche UN idiome mesure sa popularité, pas une
> propriété » (cycle 107) **rencontré en voulant appliquer la leçon du cycle
> 107**. L'ajouter aurait été du théâtre, et le quatrième trou du balayage est
> désormais ÉCRIT : un lecteur qui reçoit la room en paramètre opaque reste
> invisible, et aucun discriminant textuel ne peut l'attraper.

## N1 — et le témoin qui devait tenir les `await` était lui-même une décoration

Les huit `await` de `emitPostToAudience` n'étaient tenus par rien (mutation :
**0 rouge**). Un neuvième site qui l'oublierait produirait une promesse détachée
**sans `.catch`** — interdit du dépôt, leçons 230 et 307.

Le témoin écrit pour les tenir a d'abord été **vert sous sa propre mutation**. Il
vidait vingt tours de micro-tâches puis assertait : sous la mutation, `rendue`
restait faux parce que la chaîne de lectures AMONT n'avait pas fini de se
dérouler, pas parce que le site d'appel attendait. Les deux cas rendaient le même
verdict.

> **Un témoin d'ORDONNANCEMENT s'ancre sur un SIGNAL, jamais sur un nombre de
> tours de micro-tâches.** Attendre l'ENTRÉE dans l'énumération prouve que tout
> l'amont est passé, et ne laisse à décider que ce que fait le site d'appel. Un
> budget de tours mesure la longueur de la chaîne, pas la présence de l'`await`.

## Preuve

| mutation | rouges |
|---|---|
| **N2** adresse énumérée faussée (`ROOMS.post` → `ROOMS.feed`) | **10** (0 avant) |
| court-circuit du cas nominal retiré | 3 |
| **B1** soustraction aveugle de l'audience rétablie | **2** (0 avant) |
| rooms fermées par l'axe AUTEUR non soustraites | 2 |
| **N1** les huit `await` retirés | **1** (0 avant, et 0 avec la première rédaction du témoin) |
| auteur non soustrait | 1 |
| axe AUTEUR illisible énuméré | 1 |
| `tsc --noEmit` (passerelle) | **0** |
| `src/socketio` + `src/services/posts` | **276 suites, 4 343 verts** |

**Trois mutations étaient VERTES avant ce lot** — deux que l'audit a trouvées,
une que ce lot a trouvée sur son propre témoin. C'est le troisième cycle de
suite où la mesure la plus utile est « combien de gardes n'étaient tenues par
rien », et le premier où la réponse inclut un témoin écrit pour répondre à un
audit.
