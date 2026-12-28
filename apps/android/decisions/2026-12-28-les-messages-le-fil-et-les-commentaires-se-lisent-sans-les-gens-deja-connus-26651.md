# Les messages, le fil et les commentaires se lisent sans les gens déjà connus (2026-12-28, #26651)

**Contexte.** Chaque page de messages, du fil ou de commentaires reservait le nom, le pseudo, la photo et le contour de ses auteurs, alors que l'appareil garde les personnes depuis #23241 et que la liste des conversations s'en passe depuis #23275. iOS et le web annoncent déjà ces surfaces.

**Décision.** Trois capacités de plus, une par surface (`identity-ref-messages`, `identity-ref-feed`, `identity-ref-comments`), sur les seules lectures qui complètent ce qu'elles reçoivent.
- **L'annonce est portée par la coroutine, jamais par la signature.** `announcing(capacité) { … }` (`:core:network`) étiquette chaque appel que sa lecture construit, là où `X-Client-Mutation-Id` se pose déjà. Une page se lit donc par la même méthode Retrofit avec ou sans l'annonce, et sa relecture est la même requête. Aucune des trois n'entre dans `ClientCapabilities.declared`.
- **`SurfaceIdentities` (`:sdk-core`) entoure la lecture dans le dépôt**, avant Room et avant tout écran : `messages`, `messagePage`, `messageWindow`, `posts`, `comments`. Aucune surface en aval ne sait qu'une page était réduite.
- **Même repli que la liste** : une passerelle qui ignore l'annonce sert la page entière, lue telle quelle. Une personne qui ne se complète pas (`429` ou `503` du budget, réseau, personne absente) fait relire la MÊME page sans l'annonce. Une page réduite sans avoir été demandée est un échec réseau, jamais une liste sans noms.
- **Une identité d'une autre version ne vaut que si la route d'identités a répondu.** Après son échec, l'ancien nom serait écrit dans Room avec le validateur de la page : chaque 304 le confirmerait, alors que la page entière sert le nouveau. C'est la règle du web ; l'iPhone et la liste d'Android gardent, eux, l'ancien nom. Le prix est une lecture, et seulement quand cette route échoue.
- **Un auteur de message n'apprend rien au cache de personnes** : le nom servi peut être son surnom dans CETTE conversation, sous la version de son compte. L'auteur d'une publication ou d'un commentaire porte toujours l'identité de son compte : servi entier, il s'apprend.

**Ce que ça retire** (pages sérialisées puis réduites par la passerelle, octets bruts, puis compressés) : vingt messages de trois auteurs 26 315 → 22 695 (1 013 → 867), trente publications de dix auteurs 27 581 → 16 715 (1 310 → 918), vingt commentaires de douze auteurs 12 599 → 8 975 (912 → 653). Une requête dans les deux cas ; une personne inconnue coûte un lot d'identités, une fois.

**Ce qui n'annonce rien, et pourquoi.** Une publication seule, l'écho d'une création, la recherche et la socket : la passerelle ne les réduit pas. La carte des publications proches : elle se lit sur le document brut, sans modèle à compléter.

**Preuve.** `SurfaceIdentityRefsTest` (`:core:model`), `SurfaceIdentityAnnouncementTest` (`:core:network`), `SurfaceIdentitiesTest`, `SurfaceIdentityReadsTest`, `MessageIdentityRefReadsTest`, `StoryIdentityRefReadsTest` (`:sdk-core`), sur des pages relevées à travers la passerelle (`sdk-core/src/test/resources/identity-ref/`).
