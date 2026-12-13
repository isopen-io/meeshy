## Un verdict emprunté à un module voisin s'emprunte par le SENS de sa liste, jamais par sa forme (2026-12-13, #23599)

Deux modules de la passerelle lisent la MÊME room, résolvent la MÊME identité,
rendent le MÊME type somme `{ kind: 'keys' | 'unproven' }`, et doivent échouer à
l'OPPOSÉ.

`conversationRoomOccupantKeys` (#21081) compose une liste de REFUS : devant une
socket sans room personnelle lisible, il rend `unproven`, et sa raison est
écrite chez lui — « aucune `except` ne peut l'atteindre, donc rien ne
garantirait que la loi la tait ». Fail-closed, parce qu'un membre innommable
d'une exclusion est une FUITE.

`clusterViewersOf` (#23599) compose une liste de PRÉSENTS. Le même cas y vaut un
point « ici » qui ne s'allume pas. Emprunter le verdict du voisin aurait jeté
l'instantané ENTIER — tous les présents d'une conversation — pour une socket que
la production rend impossible par ailleurs.

> **La question n'est pas « quel verdict rend le module voisin ? » mais « sa
> liste dit-elle qui RECEVRA, ou qui ne recevra PAS ? »** La première forme
> échoue en montrant MOINS, la seconde en montrant PLUS, et c'est le sens de la
> liste — pas la forme de la lecture — qui décide du sens de l'échec.

Le dépôt portait déjà la moitié amont de cette distinction (#16690 : « qui
REÇOIT » ⇒ la loi la plus étroite, « qui ne doit RIEN recevoir » ⇒ la plus
large). Ce qui manquait est sa conséquence sur les ÉCHECS : la même table décide
aussi de ce qu'une lecture non concluante autorise.

### Le corollaire, et il a sa propre forme

Une valeur d'arbitrage qui se reproduit d'un lot à l'autre **n'a pas forcément
reproduit sa raison.** #23598 arbitre `unproven` en fail-OPEN sur la frappe,
justifié par « les trois clients périment la pastille en 15 s ». #23599 arbitre
pareil sur le regard — et aucun client ne périme un point de présence : taire la
rétractation y laisserait un point allumé SANS RECOURS, l'exact inverse de ce
que l'analogie suggère. Le verdict se trouve identique parce que l'autre branche
est pire des deux côtés, pas parce que les deux situations se ressemblent.

**Et le lot qui a écrit ce corollaire l'a violé dans le même commit** : il a
produit sa propre raison — « un point rétracté en trop se rallume au prochain
pouls, dans les deux secondes » — sans la vérifier. Elle était FAUSSE, et
vérifiable en lisant deux fichiers du client : le pouls n'allume aucun point, il
fait pulser ce qui est déjà là. **Un arbitrage de fail-open se justifie par ce
qui RATTRAPE l'erreur, donc sa prémisse est un comportement CLIENT, pas un
raisonnement serveur.** Écrire une règle ne l'applique pas au lot qui l'écrit.

Ce qui a forcé la vérification est une phrase de la décision de #23598 :
« ils peuvent s'adosser à ce module, **mais pas sans instruire leur propre
arbitrage d'`unproven`** ». Une décision qui nomme ce que son successeur devra
RE-DÉCIDER vaut plus qu'une décision qui lui laisse un modèle à copier — un lot
qui aurait répondu « même famille, même arbitrage » serait arrivé au bon code
avec un commentaire faux, et c'est ce commentaire que le lot SUIVANT aurait cru.
