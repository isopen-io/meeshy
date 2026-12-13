## « Une seule source de vérité » ne tranche pas une question de DISPONIBILITÉ (cycle 282, #23598)

**Date** : 2026-12-13 · **Issue** : #23598 · **Cycle** : 282

### Le fait

#23598 demandait de faire traverser les nœuds à la suppression multi-appareil de
la frappe : les deux `anotherIsTyping` de `StatusHandler` lisaient `userSockets`
et `activeTypers`, deux `Map` d'INSTANCE.

Le lot a ajouté un registre jumeau dans `socket.data`, lisible de toute la
grappe par `fetchSockets()`. La carte d'instance **reste**, et la question se
pose aux deux savoirs, dans cet ordre : le local d'abord, la grappe ensuite.

Deux exemplaires de la même information, dans un dépôt dont la règle est « UNE
source de vérité » (§ *Single Source of Truth*, et § *Maintenabilité* des treize
dimensions). La forme « propre » était de retirer la carte : la lecture de
grappe rend déjà les sockets LOCALES, donc elle répond seule.

### Pourquoi c'était faux

Les deux savoirs répondent à la même question avec des **modes de panne
différents** :

| savoir | ce qu'il sait | ce qu'une panne de Redis lui fait |
|---|---|---|
| la carte d'instance | les sockets de CE processus | rien |
| la lecture de grappe | toutes les sockets | `unproven` — elle ne sait plus rien |

La production ne déploie qu'une passerelle (`container_name` fixe, aucun
`replicas` — le compte de #21946 : **N = 1**). Sur cette topologie, la carte
d'instance est COMPLÈTE, et la lecture de grappe n'ajoute rien… sauf un mode de
panne. Fondre les deux aurait donc **régressé la seule topologie déployée**, au
moment précis où la passerelle est déjà fragile : Redis muet, et une pastille
qui se rétracte alors qu'un appareil local écrit encore.

> **Fondre deux savoirs choisit le mode de panne du plus fragile.** La règle
> « une seule source de vérité » garde la MAINTENABILITÉ — qu'une règle ne
> dérive pas en deux exemplaires. Elle ne dit rien de la DISPONIBILITÉ, et la
> question « que reste-t-il quand l'un des deux se tait ? » ne lui est pas
> posable.

### Ce qui rend la dualité acceptable

La règle n'est pas « on garde les deux quand ça arrange » : ce qui la sauve ici
est qu'**un SEUL site écrit les deux exemplaires** (`_trackTyping`, plus son
jumeau `_untrackTyping`). Leur divergence est structurellement impossible, donc
la dette de maintenabilité que la règle existe à prévenir n'est pas contractée.

Le discriminant à poser devant deux exemplaires d'une même donnée :

1. **Combien de sites les écrivent ?** Un seul ⇒ pas de divergence possible.
2. **Répondent-ils à la même question avec les mêmes pannes ?** Si oui, en
   retirer un ; si non, dire lequel décide quand, et pourquoi.
3. **Lequel est interrogé d'ABORD ?** Celui qui survit à la panne de l'autre.

### La forme générale

La même question se pose à tout portage d'un état de processus vers un magasin
partagé, et le dépôt en a déjà deux exemplaires qui l'ont arbitrée autrement :

- **#21078** (budget d'anti-spam des notifications) : la `Map` d'instance a été
  RETIRÉE, et le magasin partagé est fail-OPEN. Juste : laisser passer coûte une
  bannière.
- **#21946** (les 56 budgets Socket.IO) : les DEUX couches comptent, et un geste
  est refusé dès que l'une est pleine. Juste aussi, et c'est écrit sur place :
  « un seau qui borne l'ÉPUISEMENT DE RESSOURCE ne peut pas être fail-open comme
  celui qui borne le SPAM d'une notification ».
- **#23598** (ce lot) : les deux couches, le local décidant seul de son
  « oui ». Même structure que #21946, polarité opposée — ici le savoir partagé
  ne sait que RESTREINDRE la rétraction, donc son silence la laisse partir.

> Les trois lots portent la même phrase — « porter un état de processus dans un
> magasin partagé » — et rendent trois arbitrages différents. **Ce qui décide
> n'est pas le mécanisme mais ce que coûte le silence du magasin**, et cela se
> répond en nommant le pire cas de chaque polarité, jamais en recopiant le lot
> voisin.

### Le corollaire, trouvé dans le même lot

**Un verdict qui s'enrichit hérite des cas que son ancienne pauvreté rendait
impossibles.** « On rétracte toujours » n'a pas de cas d'interblocage ; « on se
tait quand un pair frappe » en a un dès que deux pairs se lisent mutuellement
dans un état transitoire — deux appareils du même compte qui se déconnectent en
même temps se voient frapper l'un l'autre, et se taisent tous les deux.

S'exclure soi-même de la lecture n'y suffit pas : **c'est le pair qui nous lit.**

La question à poser à tout verdict neuf : *deux instances de ce verdict
peuvent-elles se répondre l'une à l'autre ?*
