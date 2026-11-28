# Une traduction atteint les lecteurs du message qu'elle traduit, et la branche NOMINALE n'y échappe plus

**Date** : 2026-11-28 · **Issue** : #20846 · **À la suite de** : #20824 (l'audience
de `message:edited`), qui a trouvé ce défaut dans la famille voisine sans le
réparer, et pour une raison instruite ci-dessous.

## La décision

`deliverTextTranslation` adresse, sur le verdict `{kind:'room'}` de
`translationReaders`, **la room du fil SUIVIE des rooms personnelles des
participants VIVANTS** — la même adresse que `message:edited` depuis #20824, et
que les six autres familles d'ids depuis #18556, #19943 et #20007.

Et le compteur `stats.translations_sent` compte désormais, **sur les deux
branches**, les sockets DISTINCTES des rooms adressées.

## Le défaut, et pourquoi il est l'inverse de l'intuition

La branche RESTREINTE (`{kind:'readers'}`) adressait déjà les rooms
personnelles des lecteurs admis : c'est elle qui a servi de précédent à #20824,
et elle était juste. La branche de ROOM adressait `ROOMS.conversation(id)`
**seule** — et c'est le cas **NOMINAL** : la loi rend `{kind:'room'}` dès que
personne n'est sous plancher d'historique, ce qui est l'état ordinaire d'une
conversation.

Un lecteur revenu sur la LISTE a quitté `conversation:<id>`
(`handleConversationLeave` fait `socket.leave`, et iOS l'émet en sortant de
l'écran) et GARDE `user:<id>`. Il ne recevait donc pas la traduction d'un
message dans une conversation **sans** invité tardif, alors qu'il la recevait
dans une conversation qui en a un.

> **L'audience était plus large quand la loi était plus restrictive.** C'est ce
> qui rend le défaut invisible en recette : on reproduit le cas rare — un fil
> avec un invité sans historique — on voit la traduction arriver, et on conclut
> que le chemin marche.

## Ce que l'enfilage hors ligne ne rattrape pas, et c'est la question que #20846 demandait d'instruire

Ce site a une TROISIÈME audience que `message:edited` n'a pas : l'enfilage des
participants hors ligne à l'instant où NLLB répond. #20846 refusait d'élargir
avant de savoir si elle couvre le **connecté-hors-room**. Mesuré :
**elle ne le couvre pas.**

`offlineParticipantQueue` tient pour joignable (`reachableHere`) tout compte
présent dans `connectedUsers` dont la room de CETTE conversation n'a pas
**échoué** à être rejointe — les deux drapeaux qui l'excluent
(`allConversationRoomsUnreachable`, `unreachableConversations`) sont posés par un
ÉCHEC de join au handshake, jamais par un départ. Un `conversation:leave`
volontaire n'en pose aucun.

Ni émission, ni entrée de file : la traduction était **perdue sèchement**, et le
Prisme redevenait fonction de l'ÉCRAN où se trouve le lecteur — ouvrir la
conversation la traduisait, rester sur la liste la laissait indéfiniment dans la
langue de l'expéditeur. C'est exactement la « perte sèche » que #20824 a mesurée
sur l'édition, et c'est elle qui rend l'élargissement nécessaire plutôt que
cosmétique.

## Pourquoi élargir ne fuit pas — et l'argument n'est PAS celui de #20824

Sur `message:edited`, l'argument est l'`except` : `readership` exclut par NOM DE
ROOM, donc la room personnelle d'un lecteur bloqué sort de la même diffusion.
**`message:translation` n'a pas d'`except`**, donc cet argument ne se transpose
pas, et le recopier aurait été la faute de méthode du cycle 107 (une symétrie
LEXICALE tenue pour une symétrie de propriété).

L'argument juste est plus simple, et il est propre à ce site : **l'adresse n'est
composée que sur le verdict `{kind:'room'}`**, celui qui AFFIRME que la room
ENTIÈRE peut lire — il n'y a personne à exclure. Sur le verdict restreint
l'audience reste celle de la loi ; sur `unknown` rien ne part, avant même
d'arriver là. Ajouter les rooms personnelles des participants vivants n'y ajoute
aucun lecteur que `conversation:<id>` n'aurait pas servi s'il y était resté.

## Le compteur ne peut plus SOMMER, et c'est l'élargissement qui l'exige

`connectedSocketsIn` sommait les tailles des rooms adressées, ce qui était juste
tant que l'audience était soit la room du fil SEULE, soit des rooms personnelles
— **disjointes** par lecteur (`userId ?? id`). L'audience nominale porte
désormais les deux ensemble : une socket restée dans le fil est dans
`conversation:<id>` **et** dans sa propre `user:<id>`, et Socket.IO ne lui remet
l'événement qu'UNE fois par émission.

> Une somme aurait donc fait dire au compteur qu'on sert **plus de monde** en
> corrigeant un défaut de portée — un chiffre faux dans le sens flatteur, sur la
> seule mesure qui dit ce qu'une remise a servi (#20222, « rien émis ⇒ rien
> compté » est une propriété de la FORME).

Il compte des sockets, par union. Un lecteur à trois appareils compte toujours
trois fois : ce sont trois sockets.

## Le helper cesse de s'appeler « edited »

`editedAudienceRooms` (#20824) devient `readershipAudienceRooms`, et le nom était
faux avant de l'être : rien dedans n'est propre à l'édition, c'est la dérivation
d'audience de la loi `translationReaders`. Même correction que la loi elle-même,
qui a cessé de s'appeler `editReadership` pour la même raison (#18613) —
**un nom qui désigne un seul appelant rend la règle invisible depuis les
autres**, et le second appelant a précisément été l'événement d'à côté, qu'on ne
cherche pas sous « edited ».

Son paramètre de PARESSE devient POSITIF (`roomBranchServes` au lieu de
`perReaderPlan`), parce que les quatre appelants décident maintenant pour deux
raisons différentes : un plan par lecteur gouverne l'émission (les trois
transports d'édition), ou la loi a rendu un verdict RESTREINT qui porte déjà ses
adresses (la traduction). Un booléen qui dit la CONSÉQUENCE se partage ; un
paramètre qui nomme la cause d'un seul appelant, non. Et il échoue du bon côté :
l'oublier fait servir la room seule, c'est-à-dire le défaut que ce module existe
pour fermer, donc visible à ses témoins.

## Ce que ce lot ne fait pas

- **L'enfilage hors ligne n'est pas changé.** Son périmètre est désormais ÉCRIT
  (ci-dessus, et sur le site) : il ne rattrape pas le connecté-hors-room, et
  c'est l'émission élargie qui couvre ce lecteur. Le rendre capable de le
  rattraper serait une autre décision, sur un autre arbitrage (une entrée de
  file persiste 48 h), et elle n'est pas nécessaire ici.
- **Les trois autres canaux porteurs de TEXTE restés en room seule** (#20857)
  ne sont pas touchés : ce lot ferme `message:translation`, nommément.
