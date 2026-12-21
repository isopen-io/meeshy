## Une clé composée par une fonction se DEMANDE à cette fonction, jamais réécrite dans un témoin (cycle 304, #23983)

**Date** : 2026-12-14 · **Lot** : #23983 (cycle 304) · **Domaine** : témoins de
registre, clés composées

### Ce qui s'est passé

#23983 sort la porte d'écriture du registre des partages en direct de
`LocationHandler` vers une unité, `liveLocationRegistry.ts`. Son témoin exerce
l'unité DIRECTEMENT — c'est tout l'intérêt de l'extraction : à travers les
verbes du handler, une écriture qui saute le miroir de la socket est
indiscernable d'une écriture qui le republie.

Le premier jet composait la clé de session à la main : `'conv-1:user-1'`. Trois
témoins sur neuf sont tombés, et le plus bavard des trois rendait un message
trompeur — le sac de la socket portait une session **à l'ancien terme**, ce qui
se lit immédiatement comme « `expireNow` n'a pas republié la projection ».

Il avait republié. `sessionKey` préfixe la LONGUEUR du fil
(`${conversationId.length}:${conversationId}:${userId}`, soit `6:conv-1:user-1`)
pour que deux identifiants concaténés ne puissent pas collisionner. La clé
maison désignait donc une entrée que le registre ne tenait pas : `expireNow` y
écrivait une SECONDE entrée, pendant que la première — celle qu'`open` avait
posée — restait intacte dans le sac.

### La leçon

> **Une clé composée par une fonction se demande à cette fonction.** Une clé
> réécrite dans un témoin ne rate pas bruyamment : elle vise À CÔTÉ de l'entrée
> visée, et le symptôme se présente comme un défaut du code sous test — ici
> « la porte ne republie pas », alors que la porte faisait exactement son
> travail sur une autre entrée. On débogue la production pendant que l'erreur
> est dans le harnais.
>
> Et **ce sens-là est le moins cher des deux.** Un témoin qui ÉCRIT par une clé
> maison et LIT par la vraie fonction tombe, donc il se corrige. Un témoin qui
> fait les DEUX par la clé maison reste **VERT** : il exerce un registre
> parallèle, parfaitement cohérent avec lui-même, pendant que la porte réelle
> n'est gardée par personne. Même famille que « un témoin qui n'exerce pas la
> SÉRIALISATION atteste un contrat que personne ne respecte » — le harnais se
> construit un monde fermé où la propriété tient, et c'est la frontière avec le
> monde réel qui n'est pas franchie.
>
> Corollaire opératoire, et c'est le seul qu'on retient sous pression : **tout
> ce qu'une unité sous test DÉRIVE d'une entrée — clé, empreinte, nom de room,
> nom d'événement, chemin de cache — s'importe depuis son producteur.** Si le
> producteur n'est pas importable depuis le témoin, c'est le découpage qui est à
> revoir, pas la clé à recopier.
