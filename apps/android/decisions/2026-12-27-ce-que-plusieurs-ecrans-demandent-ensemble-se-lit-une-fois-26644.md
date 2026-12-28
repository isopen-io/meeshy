# Ce que plusieurs écrans demandent ensemble se lit une fois (2026-12-27, #26644, #26646, #26652, #26653, #26654, #26655, #26656, #26659, #26661)

**Décision.**
- **Trois formes de lecture partagée, et pas une de plus** (`:core:model`) : `SharedRead` (la même réponse pour ceux qui la demandent dans la même fenêtre), `GatheredRead` (les parts d'un même écran en une requête, rien n'est retenu), `RelativeStatesWave` (les états de mes proches à chaque branchement, après avoir relu les liens qui les ouvrent). Une réponse ne passe jamais d'un compte à un autre.
- **Aucun lien n'ouvre un état ou un réglage : aucune requête.** L'équipe (ANALYST et au-dessus) en est dispensée, une élévation de lien relit aussitôt ce qu'elle ouvre. Les positions partagées et mon propre partage n'y sont jamais soumis.
- **Chaque réponse groupée a son repli, bloc par bloc** : bloc absent ou illisible, route unitaire de ce bloc ; 4xx, ancienne passerelle, retenu pour la session ; réseau coupé, 401 ou 429, rien d'autre ne part.
- **Une page suit le curseur SERVI**, jamais un curseur déduit de la dernière ligne ; un aperçu de réponses est un état distinct d'un fil déplié, et un aperçu VIDE est une réponse (rien ne se lit), pas une absence.
- **Vues et impressions partent dans la même file** (`ReaderEvents`) : une vue attend au plus deux secondes, et la mise en arrière-plan vide la file.
- **L'affichage et le préchargement élisent la même image** (`FeedCardImage`) ; le plein écran, l'enregistrement et le Kernel gardent l'original.
- **La passerelle lit les pages des liens.** Le site ne voit plus l'adresse du lecteur ; l'appareil ne les lit lui-même que pour un invité ou une passerelle sans cette route. Rien n'en va sur le disque (#19120). Un lien d'un message de bout en bout n'est demandé à personne.

- **Le fond d'une story est la variante à la largeur de l'écran** (amendé le 2026-12-28, #26656) : l'écart d'abord écrit ici craignait deux adresses pour une image. `StoryScreenImages` l'élit UNE fois, au regroupement ; le plateau, le préchargement, le lecteur et le compte à rebours lisent la même adresse, et l'export reprend l'original.
- **Une page du cercle ne répète pas ses auteurs** (2026-12-28, #26655) : fil, statuts d'amis, profil, communauté, favoris, stories et commentaires annoncent `identity-ref-feed` et `identity-ref-comments` dès que le téléphone connaît quelqu'un (`AuthorCompletingPostApi`, `AuthorCompletingStoryApi`), et se complètent avant tout cache ; une identité qui manque fait relire la page entière. Pages composées, gzip : 10 à 18 % de moins sur le fil, 21 % sur les commentaires, 4 % sur un profil. Le premier lancement lit la page entière, qui enseigne ses auteurs : aucune requête de plus. Les listes de découverte (réels, statuts et lieux publics, hashtags, recherche) restent entières : leurs auteurs, nouveaux à chaque page, coûteraient une requête par page.
- **Une lecture validée survit au redémarrage** (2026-12-28, #26655) : son corps et son `ETag` vont sur un support chiffré, propre au compte, jamais un visiteur ni une publication protégée.

**Ce que cela coûte.**
- Enregistrer ou garder une image vue seulement dans le fil télécharge son original.
- Ce qui est gardé en mémoire (aperçus, photos déjà parties) se relit après une mort du processus.

**Écarté.**
- **Un plancher de temps sur `translation-display`** : la relecture au retour reste (#26310), sous validateur.
- **Un validateur sur les listes d'amis** : la présence change le corps presque à chaque lecture.

**Preuve.** `SharedReadTest`, `GatheredReadTest`, `RelativeStatesTest`, `PersonSettingsTest`, `CommentPagingTest` (`:core:model`) ; `KeptReadInterceptorTest` (`:core:network`) ; `RelativeStatesReaderTest`, `PersonSettingsReaderTest`, `OwnSettingsReaderTest`, `ReaderEventsTest`, `MessagePhotoUploaderTest`, `GatewayLinkPreviewFetcherTest` (`:sdk-core`) ; `FeedCardImageTest`, `FeedMediaPrefetcherTest` (`:feature:feed`). `StoryScreenImagesTest`, `PostIdentityRefsTest`, `AuthorCompletingApisTest`, `KnownSurfaceAuthorsTest`, `SealedKeptReadsTest` (2026-12-28).
