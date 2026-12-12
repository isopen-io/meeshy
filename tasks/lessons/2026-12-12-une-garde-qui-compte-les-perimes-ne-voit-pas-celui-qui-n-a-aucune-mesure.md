## Une garde qui compte les PÉRIMÉS ne voit pas celui qui n'a AUCUNE mesure (2026-12-12, #23535)

*Trouvé en instruisant le coût d'un défaut d'écran, et c'est le coût SERVEUR qui a changé
la sévérité du lot.*

### Ce qui s'est passé

Une réauthentification de socket pendant l'accusé d'une jointure d'appel supplantait le vol
de cette jointure, et le rappel de reconnexion — écrit pour un appel déjà établi — ne
rafraîchissait que les serveurs ICE. Résultat : **aucun battement démarré**, alors que les
deux jointures avaient réussi côté serveur.

Le symptôme visible est un écran bloqué en « connexion ». Le symptôme INVISIBLE est plus
cher : `getStaleHeartbeats` n'itère que les participants qui ONT une entrée de battement,
et le niveau 4 du ramasse-miettes exige *autant de participants périmés que de
participants*. Un participant sans aucune entrée de battement rend cette comparaison
**toujours fausse** : la session survit jusqu'au plafond horaire du niveau au-dessus.

### La règle

**Un participant qui ne bat pas n'est pas « un participant en retard » : il est hors du
domaine de la garde qui juge le retard.** Une garde qui compte les périmés PARMI ceux qui
ont une mesure ne peut rien dire de celui qui n'en a aucune — et c'est le silence, pas le
retard, qui tient la ressource.

La question à poser à toute garde de péremption est donc : **« que fait-elle de celui qui
n'a jamais été mesuré ? »** Trois réponses possibles, et deux d'entre elles sont des
pannes :

| la garde traite l'absence de mesure comme | conséquence |
|---|---|
| « pas périmé » | la ressource ne se libère jamais — **le cas d'ici** |
| « périmé » | on fauche un arrivant qui n'a pas encore eu le temps de battre |
| un TROISIÈME état, nommé | on peut arbitrer (délai de grâce depuis la création, et non depuis le dernier battement) |

C'est la forme, sur une garde de RESSOURCE, de ce que le dépôt écrit déjà d'une garde de
CONTENU : *un verdict de garde a TROIS états, pas deux* — `live`, `gone`, et `unknown`.
Ici le troisième état n'est pas « la lecture n'a rien prouvé » mais « il n'y a rien à
lire », et il se confond avec le premier parce qu'une absence ne produit aucune ligne dans
le relevé qui alimente le compte.

### Et le corollaire de méthode

**La sévérité d'un défaut d'interface se mesure en suivant ce que le serveur en déduit.**
Celui-ci se présentait comme « un écran reste en connexion » — désagréable, contournable
par un raccroché. Il vaut une session d'appel tenue ouverte côté serveur, et c'est ce qui
l'a fait passer devant les deux autres suivis du même audit. La question n'est pas
seulement « qu'est-ce que l'utilisateur voit ? » mais **« qu'est-ce que l'autre bout
croit, et pour combien de temps ? »**.
