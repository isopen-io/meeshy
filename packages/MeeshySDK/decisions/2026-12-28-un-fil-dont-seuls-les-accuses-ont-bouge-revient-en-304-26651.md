## 2026-12-28 : Un fil dont seuls les accusés ont bougé revient en 304, tant que la socket les tient (#26651)

**Contexte.** Sans la capacité `live-receipts`, l'ETag de la fenêtre de messages compte les accusés : une seule lecture par un pair fait resservir trente messages à la réouverture. La décision du 2026-12-27 écartait la capacité parce qu'un fil fermé ne gravait pas les accusés reçus par la socket : un 304 y aurait figé les coches.

**Décision.**
- `LiveReceiptsContinuity` tient la règle d'Android : la fenêtre récente n'annonce la capacité que si ce fil a été lu en entier pendant la connexion en cours. Une coupure, une nouvelle connexion ou un départ en arrière-plan font relire chaque fil une fois sans elle. Ici, une connexion compte à partir d'`authenticated`, salles rejointes.
- Un fil fermé grave les accusés qu'il reçoit (`RealtimeMessageMutation.receiptsCounted`).
- Un accusé qui compte plus de monde que mon message d'avant dit qu'un lecteur en a lu plusieurs sans les nommer : le fil se relit une fois en entier (`ReadStatusReceipt.leavesOlderBehind`).
- Une page rejouée par un 304 faible marque ses messages `receiptsAreLocal` : la base et le cache gardent leurs compteurs. Une page servie en entier fait autorité, compteurs compris.
- La page validée sans accusés a son entrée à elle dans le cache HTTP. Celle de la lecture entière garde son ETag fort : après une coupure, un fil où rien n'a bougé revient toujours en 304.

**Compatibilité.** Une passerelle qui ignore la capacité rend un ETag fort et la page entière, ou aucun ETag : la page se lit comme avant, et un 304 fort confirme aussi les compteurs.

**Écarté.** Garder le plus grand des deux compteurs sur une page rejouée : la valeur de l'appareil vient toujours après celle de la page. Annoncer la capacité sur les autres fenêtres (historique, trou, préchargement) : elles ne savent pas dire que la socket tient leurs accusés.
