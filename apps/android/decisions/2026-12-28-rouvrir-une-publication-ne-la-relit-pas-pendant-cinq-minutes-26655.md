# Rouvrir une publication ne la relit pas pendant cinq minutes (2026-12-28, #26655)

**Décision.** Le détail d'une publication relisait le serveur à chaque ouverture. Rouvert moins de cinq minutes après SA lecture, il se peint désormais de cette lecture et ne demande rien. C'est la règle du web (D-286) et d'iOS, portée par `PublicationReads` (`:core:model`).
- **À une condition : rien n'a pu changer sans se dire.** La connexion temps réel admise (`SocketManager.liveSpan`) est la même qu'au départ de la lecture, comme le compte et ses langues. Une coupure, un `post:updated`, un retrait, une modification faite ici annulent la lecture, même s'ils arrivent pendant l'aller-retour.
- **La première ouverture lit toujours.** La carte du fil tait les mentions silencieuses : elle ne compte jamais pour une lecture, et le détail rouvert se peint de la copie lue (`lastRead`), pas de la carte.
- **La copie suit ce qui lui arrive.** J'aime, favoris, commentaires, réactions et traductions s'y écrivent, qu'ils viennent d'ici ou du temps réel, quel que soit l'écran ouvert (`PostEngagementBinding`). La modification d'un post n'atteignait que le fil, et seulement quand il était à l'écran.
- **Jamais élargi pour un contenu protégé** : servi par référence, copié d'une source éphémère ou qui s'éteint, il se relit à chaque ouverture.
- **Tirer pour rafraîchir relit**, et une reconnexion pendant que le détail est ouvert aussi.

**Coût assumé.** Le retrait ou l'audience resserrée d'un auteur qu'on ne suit pas n'est poussé qu'à la salle ouverte de la publication : le lecteur qui vient de la fermer peut la revoir cinq minutes au plus.

**Preuve.** `PublicationReadsTest` (`:core:model`), `PostRepositoryReopenedTest`, `PostEngagementBindingTest`, `SocketManagerReconnectTest` (`:sdk-core`), `PostDetailCacheFirstTest` (`:feature:feed`).
