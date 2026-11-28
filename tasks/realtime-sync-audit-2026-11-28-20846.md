# 2026-11-28 — Une traduction atteint les lecteurs du message qu'elle traduit (#20846)

**Date** : 2026-11-28 · **Branche** : `claude/exciting-planck-82zn4n` · **Issue** : #20846

**À la suite de** : #20824, qui a trouvé ce défaut dans la famille voisine en
instruisant l'audience de `message:edited`, et qui a refusé de le réparer dans
le même lot pour une raison juste — ce site a une TROISIÈME audience que
l'édition n'a pas, et la mêler aurait livré deux arbitrages sous une seule
preuve.

## Le défaut

`deliverTextTranslation` sert la traduction sur les deux branches du verdict de
`translationReaders`. La branche RESTREINTE adressait déjà les rooms
PERSONNELLES des lecteurs admis — c'est elle qui a servi de précédent à #20824,
et elle est juste. **La branche de ROOM adressait `conversation:<id>` SEULE, et
c'est le cas NOMINAL** : la loi rend `{kind:'room'}` dès que personne n'est sous
plancher d'historique, l'état ordinaire d'une conversation.

Un lecteur revenu sur la LISTE a quitté `conversation:<id>` et garde
`user:<id>`. Il ne recevait donc pas la traduction d'un message dans une
conversation **sans** invité tardif — alors qu'il la recevait dans une
conversation qui en a un.

> **L'audience était plus large quand la loi était plus restrictive.**

C'est la propriété qui a tenu ce défaut hors de portée de la recette, et elle
mérite d'être nommée : on reproduit le cas RARE (un fil avec un invité sans
historique, parce que c'est celui qu'une issue de sécurité décrit), on voit la
traduction arriver sur la liste, et on conclut que le chemin marche. Le cas
NOMINAL n'est jamais celui qu'on va voir — il est celui qu'on suppose couvert
par le cas gardé.

## Ce que #20846 demandait d'instruire, et la réponse mesurée

L'issue refusait d'élargir avant de savoir si l'enfilage hors ligne couvre le
**connecté-hors-room**. Mesuré sur `offlineParticipantQueue` : **non.**

`reachableHere` est vrai pour tout compte présent dans `connectedUsers` dont la
room de cette conversation n'a pas **ÉCHOUÉ** à être rejointe. Les deux drapeaux
qui l'excluent — `allConversationRoomsUnreachable`, `unreachableConversations` —
sont posés par un échec de join au handshake, jamais par un départ. Un
`conversation:leave` volontaire n'en pose aucun.

Ni émission, ni entrée de file : **perte sèche**, et le Prisme redevenait
fonction de l'ÉCRAN où se trouve le lecteur. Ouvrir la conversation traduisait
la bulle ; rester sur la liste la laissait indéfiniment dans la langue de
l'expéditeur, puisqu'aucun client ne refetch spontanément.

C'est cette mesure, et pas l'analogie avec #20824, qui rend l'élargissement
nécessaire.

## Pourquoi élargir ne fuit pas — et pourquoi l'argument de #20824 ne se transpose PAS

Sur `message:edited`, l'argument est l'`except` : `readership` exclut par NOM DE
ROOM, donc la room personnelle d'un lecteur bloqué sort de la même diffusion.
**`message:translation` n'a pas d'`except`.** Recopier l'argument aurait été la
faute du cycle 107 — une symétrie LEXICALE (« c'est le même correctif sur
l'événement d'à côté ») tenue pour une symétrie de propriété.

L'argument juste est propre à ce site, et plus simple : **l'adresse n'est
composée que sur le verdict `{kind:'room'}`**, celui qui AFFIRME que la room
entière peut lire — il n'y a personne à exclure. Sur le verdict restreint
l'audience reste celle de la loi ; sur `unknown` rien ne part, avant même
d'arriver là.

## Le compteur ne peut plus SOMMER, et c'est l'élargissement qui l'exige

`connectedSocketsIn` sommait les tailles des rooms adressées. C'était juste tant
que l'audience était soit la room du fil SEULE, soit des rooms personnelles —
DISJOINTES par lecteur (`userId ?? id`), ce que son doc-comment disait
explicitement. L'audience nominale porte désormais les DEUX : une socket restée
dans le fil est dans `conversation:<id>` **et** dans sa propre `user:<id>`, et
Socket.IO ne lui remet l'événement qu'UNE fois par émission.

> Une somme aurait fait dire au compteur qu'on sert **plus de monde** en
> corrigeant un défaut de portée — un chiffre faux dans le sens flatteur, sur la
> seule mesure qui dit ce qu'une remise a servi.

Il compte des sockets, par union.

**Et c'est une forme à retenir** : #20222 avait établi « rien émis ⇒ rien
compté » comme une propriété de la FORME. Ce lot montre que la forme d'un
compteur dépend aussi de la **topologie** de l'audience qu'il mesure — élargir
une adresse peut invalider un compteur qui n'a pas changé d'une ligne, et dont
le doc-comment continue de justifier correctement ce qu'il faisait AVANT.

## Le helper cesse de s'appeler « edited »

`editedAudienceRooms` → `readershipAudienceRooms`. Le nom était faux avant de
l'être : rien dedans n'est propre à l'édition, c'est la dérivation d'audience de
la loi `translationReaders`. Même correction que la loi elle-même, qui a cessé
de s'appeler `editReadership` (#18613) pour la même raison — **un nom qui
désigne un seul appelant rend la règle invisible depuis les autres**, et le
second appelant a été l'événement d'à côté, qu'on ne cherche pas sous « edited ».

Son paramètre de PARESSE devient POSITIF — `roomBranchServes` plutôt que
`perReaderPlan` — parce que les quatre appelants décident maintenant pour deux
raisons différentes : un plan par lecteur gouverne l'émission (les trois
transports d'édition), ou la loi a rendu un verdict RESTREINT qui porte déjà ses
adresses (la traduction). **Un paramètre qui nomme la CAUSE d'un seul appelant
ne se partage pas ; un booléen qui dit la CONSÉQUENCE, oui.** Et il échoue du
bon côté : l'oublier fait servir la room seule, soit le défaut que le module
existe pour fermer, donc visible à ses témoins.

## Les trois témoins qui GELAIENT le défaut

`deliverTextTranslation-readers.test.ts` portait trois assertions
`expect(m.to).toHaveBeenCalledWith(ROOMS.conversation(CONV))` — une ÉGALITÉ.
Elles disaient « la room entière est servie » et mesuraient « RIEN D'AUTRE
n'est servi », ce que le verdict `{kind:'room'}` n'a jamais affirmé. Elles sont
tombées au correctif, et c'est la bonne nouvelle : la propriété qu'elles veulent
est l'APPARTENANCE (`sertLaRoomDuFil()`), qui tombe toujours si la branche
nominale cesse de servir le fil, et ne gèle plus la portée.

> **Une assertion d'ÉGALITÉ sur une adresse de diffusion gèle la portée en
> croyant garder la loi.** La question à poser à un tel témoin : *affirme-t-il
> que ces lecteurs sont servis, ou que personne d'autre ne l'est — et la loi
> dit-elle la seconde chose ?*

## La preuve

- **RED** : 4 des 7 témoins du lot tombent avant le correctif
  (`deliverTextTranslation.roomAudience-20846.test.ts`), plus les 3 témoins
  d'égalité ci-dessus qui tombent APRÈS et sont corrigés dans le même lot.
- **Quatre mutations, chacune rejetée par le témoin qui la nomme** :

  | mutation | témoins qui tombent |
  |---|---|
  | la branche nominale retombe sur la room du fil seule | audience élargie · lecteur de la liste · compteur |
  | l'audience lit les ACTIFS (sans la clause de bannissement) | audience élargie · parti/banni |
  | le compteur SOMME les tailles de rooms | compteur de sockets distinctes |
  | la lecture d'audience est payée sur TOUTES les branches | paresse |

- `tsc --noEmit` : 0 erreur.

## Ce que ce lot ouvre

- **#20857** — les trois autres canaux porteurs de TEXTE restés en room seule,
  et la note de `flooredAudience` qui les y tient, périmée. Non touchés ici : ce
  lot ferme `message:translation`, nommément.
- **L'enfilage hors ligne n'est pas changé**, et son périmètre est désormais
  ÉCRIT sur le site : il ne rattrape pas le connecté-hors-room. Le rendre
  capable de le faire serait une autre décision, sur un autre arbitrage (une
  entrée de file persiste 48 h), et elle n'est pas nécessaire une fois
  l'émission élargie.
