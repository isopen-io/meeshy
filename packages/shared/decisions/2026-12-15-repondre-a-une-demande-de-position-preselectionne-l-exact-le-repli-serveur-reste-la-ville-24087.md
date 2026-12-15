## 2026-12-15 : Répondre à une demande de position présélectionne l'exact ; le repli du serveur reste la ville (#24087)

**Statut** : Accepté (décision porteur du 2026-12-15). Livré sur le web ; écrit sur iOS et Android, à prouver par leurs CI.

### Contexte

Demande du porteur : « Lorsqu'on demande la position à un utilisateur, par défaut on envoie la position à 1 km près mais lui doit avoir sa validation positionnée par défaut au mètre près, la position la plus précise possible ! Et non à la city près ! »

Mesure du 2026-12-15 :

- « Tu es où ? » (`location:ask` / `location:ask-answer`, #23174) répond déjà en exact, en un geste (« Oui »), mais sa feuille de réponse n'existe que sur iOS (`LocationAskSheet`). Le web et Android savent DEMANDER, pas répondre : la personne sollicitée y répond en partageant sa position depuis la fiche du demandeur.
- « Redemander » et « Demander à prolonger » (`location:share-requested`, #19204) n'ont de feuille de réponse sur aucun client : la personne sollicitée relance elle-même un partage.
- Dans ces deux cas la feuille de partage s'ouvrait sur la ville (`SHARED_LOCATION_DEFAULT_PRECISION`, maille de 0,1°, cercle de 12 km), le quartier étant à 1 200 m. Sur le web, les deux notifications n'ouvraient rien.

### Décision

1. **L'origine d'un partage se déclare côté client** : `spontaneous` ou `request` (`SHARED_LOCATION_SHARE_ORIGINS`). Rien n'en voyage sur le fil.
2. **La précision présélectionnée suit l'origine** : `preselectedSharedLocationPrecision(origin)` rend `exact` pour `request`, la ville sinon. Miroirs : `SharedLocationShareOrigin` (iOS, `apps/ios/Meeshy/Features/SharedLocation/`) et `SharedLocationShareOrigin` (Kotlin, `:core:model`). Le web consomme la fonction partagée.
3. **La notification d'une demande ouvre la fiche du demandeur et y présente la feuille de partage**, exacte présélectionnée (`SHARED_LOCATION_REQUEST_NOTIFICATION_TYPES` : `location_ask`, `location_share_requested`). La personne voit le choix et valide en un geste ; flouter reste à un geste ; fermer n'envoie rien.
4. Aucun texte n'est ajouté à la feuille.

### Ce qui ne change pas

- **Le repli de la passerelle** : une charge sans `precision` reste servie à la ville (`sharedLocationRelay.ts`, fail-closed). Un ancien client garde donc son comportement.
- Le partage spontané (fiche, carte, feuille à plusieurs) garde sa présélection.
- « Tu es où ? » sur iOS : « Oui » envoyait déjà la position exacte, une fois.
- Les gardes serveur : loi `location.temporary` (dès Ami, blocage, bouclier des mineurs), fantôme global, comptes utilisables. Aucune règle ne réserve l'exact au majeur pour le partage temporaire : la demande elle-même est refusée quand le bouclier des mineurs ferme la paire (`REQUEST_FORBIDDEN`).

### Alternatives écartées

- Changer `SHARED_LOCATION_DEFAULT_PRECISION` : il est aussi le repli serveur d'une charge muette ; l'ouvrir servirait l'exact à la place d'un client qui n'a rien choisi.
- Envoyer l'exact sans feuille en réponse à une demande : la personne doit voir ce qui part avant que cela parte.

### Réserve de conformité

Une présélection sur la valeur la plus précise s'écarte de la lecture stricte de la protection des données par défaut (RGPD, art. 25 § 2). Elle repose ici sur trois faits : la demande vient d'un ami nommé, la précision est affichée avant l'envoi, et rien ne part sans le geste de la personne. Ce point, la minimisation, et l'absence du partage temporaire de position dans la politique de confidentialité publiée (`apps/web/src/institutional/privacy.ts`) demandent une relecture juridique ; ce document n'est pas un avis juridique.

### Suites

- Répondre à « Tu es où ? » par sa propre feuille (Oui / Non) sur le web et Android, comme sur iOS.
- Une feuille de réponse à `location:share-requested` reçue en direct (aucun client n'écoute l'événement socket).
