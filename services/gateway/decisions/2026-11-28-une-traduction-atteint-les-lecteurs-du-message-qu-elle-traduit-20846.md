## Une traduction atteint les lecteurs du message qu'elle traduit, et la branche NOMINALE n'y échappe plus (2026-11-28, #20846)

**Date** : 2026-11-28 · **Issue** : #20846 · **À la suite de** : #20824 (l'audience
de `message:edited`), qui a trouvé ce défaut dans la famille voisine sans le
réparer, et pour une raison instruite ci-dessous.

### La décision

`deliverTextTranslation` adresse, sur le verdict `{kind:'room'}` de
`translationReaders`, **la room du fil SUIVIE des rooms personnelles des
participants VIVANTS** — la même adresse que `message:edited` depuis #20824, et
que les six autres familles d'ids depuis #18556, #19943 et #20007.

Et le compteur `stats.translations_sent` compte désormais, **sur les deux
branches**, les sockets DISTINCTES des rooms adressées.

### Le défaut, et pourquoi il est l'inverse de l'intuition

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

### Ce que l'enfilage hors ligne ne rattrape pas, et c'est la question que #20846 demandait d'instruire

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

### Pourquoi élargir ne fuit pas — et l'argument n'est PAS celui de #20824

Sur `message:edited`, l'argument est l'`except` : `readership` exclut par NOM DE
ROOM, donc la room personnelle d'un lecteur bloqué sort de la même diffusion.
**`message:translation` n'a pas d'`except`**, donc cet argument ne se transpose
pas, et le recopier aurait été la faute de méthode du cycle 107 (une symétrie
LEXICALE tenue pour une symétrie de propriété).

**L'argument juste n'est pas déductif non plus, et c'est le constat F1 de
l'audit adversarial du lot.** Ne pas écrire « le verdict `{kind:'room'}` affirme
que la room entière peut lire » : il n'affirme QUE l'absence de plancher
d'historique — la loi sort sur `suspects.length === 0` puis
`blocked.length === 0` sans rien regarder d'autre — et sa branche RESTREINTE
applique ensuite DEUX filtres que celle-ci n'a jamais, `PARTICIPATION_VIVANTE`
et `withoutExpiredShareLinks`.

Ce qui rend l'élargissement sûr est une **MESURE**, refaite site par site :
**la loi d'appartenance de `conversation:<id>` EST `PARTICIPATION_VIVANTE`**,
celle que `loadLiveAudience` épelle. Les sites de jonction
(`join-user-conversations`) la portent, et les six sites d'éviction y
coïncident — `endConversationMembership` écrit `isActive:false` ou `bannedAt`
sur ses cinq portes, `ConversationViewingHandler` et `StatusHandler` ne partent
que sur une non-appartenance PROUVÉE, et `guestLinkWatch` (lien échu ou révoqué)
coupe la SOCKET, donc la room personnelle est vide.

**Le SECOND filtre, lui, n'est plus une asymétrie** — et la façon dont il a
cessé de l'être mérite d'être écrite. L'audit du lot avait relevé l'écart et
conclu qu'il était inoffensif *par une propriété de `guestLinkWatch`*, pas du
site. Pendant que ce lot se livrait, **#20868 a fusionné dans `dev`** la
réparation de ce même écart sur l'édition : `readershipAudienceRooms` passe de
`loadLiveAudience` à `loadAdmittedAudience`, qui applique
`withoutExpiredShareLinks`. La fusion de `dev` dans cette branche a donc rendu
la phrase de l'audit fausse — dans l'heure — et l'adoption de la correction de
`dev` (jamais son écrasement, directive du 2026-11-15) ferme l'écart pour les
DEUX familles à la fois.

> C'est le mode de panne que ce lot documente par ailleurs, arrivé à ce lot :
> **une prose juste par accident se périme sans prévenir.** Ici elle s'est
> périmée dans le bon sens, par la main de quelqu'un d'autre.

**Ce qui change de NATURE** : avant ce lot, l'audience nominale était décidée
par QUI A REJOINT la room — une autorisation MISE EN CACHE, qu'une
non-appartenance PROUVÉE expire (#5947). Elle est désormais décidée par une
lecture Prisma qui ignore chacune de ces évictions. Les deux ensembles
coïncident aujourd'hui ; la prochaine éviction adossée à autre chose
qu'`isActive`/`bannedAt` serait une fuite sans témoin, et c'est la garde de
source que **#20893** porte.

### L'adresse ne suffit pas : la composition rend AUSSI qui taire (#20855, volet traduction)

Au second rapprochement de `dev`, **#20855** a fait rendre à la composition
**deux moitiés** — `{ rooms, blocked }` — pour une raison qui vaut mot pour mot
de ce site : **rétrécir la liste des rooms ne ferme pas la room de
conversation**, toujours amorcée et jointe sans regarder les liens. Un invité au
lien ÉCHU recevait donc le texte dès qu'il avait le fil OUVERT, soit le cas le
plus probable.

Le titre de #20855 nomme explicitement le volet traduction — « la branche
`kind: 'room'` de `translationReaders` n'interroge pas la porte des LIENS ».
`dev` l'a fermé sur l'édition ; ce lot le ferme ici, par le MÊME mécanisme et sur
la MÊME lecture :

- l'émission pose `except([...blocked].map(ROOMS.user))` ;
- **fail-closed** : quand la cible ne sait pas exclure et qu'il y a quelqu'un à
  taire, RIEN ne part — retomber sur l'adresse nue servirait précisément
  l'invité qu'on vient d'exclure ;
- le compteur **soustrait** les sockets taires, sans quoi il affirmerait avoir
  servi quelqu'un qu'on exclut explicitement — la même dérive de sur-compte que
  ce lot a fermée sur le dédoublonnage.

`readerBlocked` est passé depuis la LOI (`blockedReaderKeys(readers)`) plutôt que
fabriqué vide : sur le verdict `{kind:'room'}` il est vide par construction, mais
**un site qui code en dur l'ensemble vide d'une loi cesse de suivre la loi le
jour où elle change d'avis.**

> **C'est le COMPILATEUR qui a nommé ce site**, `readerBlocked` étant devenu
> requis — la leçon de #20824 : *la forme d'un correctif décide de ce qu'il
> attrape*. Un paramètre optionnel à repli « comme avant » aurait corrigé
> l'édition et laissé la traduction en angle mort, **en restant vert**.

### Un message PROTÉGÉ n'élargit pas, et ce n'est pas la réparation de ce défaut-là

`message:translation` n'est gardé sur AUCUNE des trois protections de message
(`isViewOnce`, `isBlurred`, `expiresAt`) — mesuré, et le patron juste vit à une
unité de là (`ArrivalHistoryBackfill.PROTECTION_SELECT`). **Ce lot ne le répare
pas** : le défaut préexiste sur toute la population restée dans la room du fil,
et le corriger exige de décider si un message ÉPHÉMÈRE a droit à sa traduction —
une question de PRODUIT, pas d'audience. C'est **#20892**.

Ce qu'il fait, c'est ne pas l'AGGRAVER. Sur un message protégé,
`messageNewEmission` n'adresse que la room du fil, celle de l'expéditeur et
celles des masqués : un lecteur parti n'a pas même reçu le `message:new`, et lui
servir la traduction serait le texte d'un message qui ne lui a jamais été remis
— que le cache iOS persiste **sur disque** sans condition. La surface neuve
reste donc fermée (`protectedMessage`, trois colonnes sur une lecture déjà
payée).

> C'est la question quadruple du cycle 124 appliquée à un lot d'AUDIENCE : *le
> texte qu'il reçoit a-t-il le droit d'être là ?* — et la réponse honnête, quand
> on ne l'a pas instruite, est de ne pas élargir.

### Le compteur ne peut plus SOMMER, et c'est l'élargissement qui l'exige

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

Il compte des sockets, par union — **bornée**. L'audit adversarial a mesuré le
coût de l'union à 50 000 participants : 12,5 ms contre 3,5 ms pour la somme,
**par message ET par langue cible**, soit ~125 ms de boucle d'événements bloquée
pour une conversation à dix langues, afin d'alimenter une statistique. Au-delà
de `DISTINCT_COUNT_ROOM_BOUND` rooms adressées, le compteur se replie donc sur
la taille de la room du fil : un SOUS-compte, **le même sens que celui qu'il a
déjà** — `io.sockets.adapter.rooms` est NODE-LOCAL alors que l'émission traverse
l'adaptateur Redis. Sur-compter était la seule dérive inacceptable.

Un lecteur à trois appareils compte toujours trois fois : ce sont trois sockets.

### Le helper cesse de s'appeler « edited »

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

### Ce que ce lot ne fait pas

- **L'enfilage hors ligne n'est pas changé.** Son périmètre est désormais ÉCRIT
  (ci-dessus, et sur le site) : il ne rattrape pas le partant VOLONTAIRE, et
  c'est l'émission élargie qui couvre ce lecteur. **Du lecteur à jonction
  ÉCHOUÉE, l'inverse est vrai** — il est enfilé ET sa room personnelle est
  désormais adressée, donc les deux audiences se recouvrent pour cette
  population ; les trois clients dédoublonnent. Le rendre capable de le
  rattraper serait une autre décision, sur un autre arbitrage (une entrée de
  file persiste 48 h), et elle n'est pas nécessaire ici.
- **Les trois autres canaux porteurs de TEXTE restés en room seule** (#20857)
  ne sont pas touchés : ce lot ferme `message:translation`, nommément. La note de
  `flooredAudience` qui les y tient est désormais en contradiction ouverte avec
  la doctrine du dépôt — elle dit qu'`emitToConversationParticipants`
  « ÉLARGIRAIT l'audience », ce que six lots ont fait exprès — et ne porte aucun
  marqueur le disant.
- **Le SYMPTÔME est plus étroit que la première rédaction ne le disait.** La
  ligne d'APERÇU du lecteur parti était déjà servie : `emitConversationPreviewUpdate`
  adresse sa room personnelle, et le web la consomme (#7547). Ce que ce lot
  répare est la BULLE du fil encore en cache, **et** toute traduction d'un
  message qui n'est plus le DERNIER — où `onlyIfLatestIs` abandonne tout le
  fan-out d'aperçu, donc où aucun canal n'atteignait ce lecteur.
- **Le bénéfice n'est pas chiffré** : la population « lecteurs ayant quitté la
  room » n'est mesurée ni par le lot ni par son audit.
