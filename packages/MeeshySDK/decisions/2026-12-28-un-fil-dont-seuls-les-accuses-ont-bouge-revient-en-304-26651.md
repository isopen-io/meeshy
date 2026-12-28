## 2026-12-28 : Un fil dont seuls les accusés ont bougé revient en 304, tant que la socket les tient (#26651)

**Contexte.** Sans la capacité `live-receipts`, l'ETag de la fenêtre de messages compte les accusés : une seule lecture par un pair fait resservir trente messages à la réouverture. La décision du 2026-12-27 écartait la capacité parce qu'un fil fermé ne gravait pas les accusés reçus par la socket : un 304 y aurait figé les coches.

**Décision.**
- `LiveReceiptsContinuity` tient la règle d'Android : la fenêtre récente n'annonce la capacité que si ce fil a été lu en entier pendant la connexion en cours. Une coupure, une nouvelle connexion ou un départ en arrière-plan font relire chaque fil une fois sans elle. Ici, une connexion compte à partir d'`authenticated`, salles rejointes.
- Un fil lu en entier dont aucun accusé n'a bougé n'annonce rien : son ETag fort lui vaut déjà un 304. Sans cette règle, rouvrir deux fois un fil calme aurait payé une page entière de plus par connexion.
- Une page que l'accusé d'un pair a doublée en route ne compte pas comme une lecture entière : écrite après lui, elle décoche la bulle, et un 304 l'aurait laissée décochée jusqu'à la coupure suivante. La page se grave donc DANS `window`, avant d'être jugée, et l'accusé se dit avant d'être écrit.
- Une page que la base n'a pas prise, un fil oublié, un accusé sans dénominateur (chemin d'erreur de la passerelle) : le fil se relit en entier.
- Un fil fermé grave les accusés qu'il reçoit (`RealtimeMessageMutation.receiptsCounted`).
- Un accusé qui compte plus de monde que mon message d'avant dit qu'un lecteur en a lu plusieurs sans les nommer : le fil se relit une fois en entier (`ReadStatusReceipt.leavesOlderBehind`). De même quand le dernier message est celui du pair qui acquitte : son accusé vaut pour les miens, que le résumé ne décrit pas.
- En groupe, un compte ne dit pas QUI a lu : « lu par un » sur mes deux derniers messages peut nommer deux personnes. Celui qui acquitte a lu tout ce qui précède : mon message d'avant doit compter tout le monde, ou ses propres accusés l'avoir déjà compté jusque-là, ce que seul un compte qui monte prouve. L'app retient donc le dernier compte entendu de chaque message, ma propre lecture comprise. Un pair coûte d'ordinaire une relecture par connexion.
- Mes réglages de confidentialité (ici ou sur un autre appareil) et l'effectif d'une conversation changent les compteurs sans qu'aucun accusé ne parte : tous les fils, ou celui-là, se relisent une fois en entier (`LiveReceiptsRecount`). Le réglage d'un PAIR, lui, ne s'annonce à personne : sa coche se corrige à la connexion suivante.
- Toute autre page (préchargement, push, historique, recherche, saut) grave aussi des compteurs. La base constate elle-même qu'une page en a baissé un, et le fil se relit en entier.
- Une page rejouée par un 304 faible marque ses messages `receiptsAreLocal` : la base et le cache gardent leurs compteurs. Une page servie en entier fait autorité, compteurs compris.
- La page validée sans accusés a son entrée à elle dans le cache HTTP, que l'app range en mémoire seule. `URLSession` peut garder la sienne sur le disque sous cette même entrée : reste à le vérifier sur un appareil. Celle de la lecture entière garde son ETag fort : après une coupure, un fil où rien n'a bougé revient toujours en 304.

**Compatibilité.** Une passerelle qui ignore la capacité rend un ETag fort et la page entière, ou aucun ETag : la page se lit comme avant, et un 304 fort confirme aussi les compteurs.

**Écarté.** Garder le plus grand des deux compteurs sur une page rejouée : la valeur de l'appareil vient toujours après celle de la page. Annoncer la capacité sur les autres fenêtres (historique, trou, préchargement) : elles ne savent pas dire que la socket tient leurs accusés.
