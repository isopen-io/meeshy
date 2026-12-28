# Ce que plusieurs écrans demandent ensemble se lit une fois (2026-12-27, #26644, #26646, #26652, #26653, #26654, #26655, #26656, #26659, #26661)

**Décision.**
- **Trois formes de lecture partagée, et pas une de plus** (`:core:model`) : `SharedRead` (la même réponse pour ceux qui la demandent dans la même fenêtre), `GatheredRead` (les parts d'un même écran en une requête, rien n'est retenu), `RelativeStatesWave` (les états de mes proches à chaque branchement, après avoir relu les liens qui les ouvrent). Une réponse ne passe jamais d'un compte à un autre.
- **Aucun lien n'ouvre un état ou un réglage : aucune requête.** L'équipe (ANALYST et au-dessus) en est dispensée, une élévation de lien relit aussitôt ce qu'elle ouvre. Les positions partagées et mon propre partage n'y sont jamais soumis.
- **Chaque réponse groupée a son repli, bloc par bloc** : bloc absent ou illisible, route unitaire de ce bloc ; 4xx, ancienne passerelle, retenu pour la session ; réseau coupé, 401 ou 429, rien d'autre ne part.
- **Une page suit le curseur SERVI**, jamais un curseur déduit de la dernière ligne ; un aperçu de réponses est un état distinct d'un fil déplié, et un aperçu VIDE est une réponse (rien ne se lit), pas une absence.
- **Mon compte se relit au plus une fois par minute quand une surface s'ouvre, et toujours après une preuve acceptée** (numéro, adresse e-mail) : `restoreSession` ne sert que la recréation de l'écran d'authentification ; une preuve appelle `refreshAccount` ou `SessionRepository.refresh`, sans condition. Une lecture échouée ou abandonnée par son écran ne compte pas. Quand deux lectures se croisent, la dernière PARTIE gagne : une réponse demandée avant la preuve ne rend jamais l'adresse non prouvée.
- **Une lecture gardée appartient au COMPTE, jamais à son jeton** (`KeptReadMemory`) : le jeton renouvelé présente encore le validateur ; un autre compte, un invité ou la fermeture du compte repart de rien, comme `APIClient.clearHTTPCache` sur iOS.
- **Une page de fil gardée porte l'identifiant de SA lecture** (`X-Feed-Request-Id`), jamais celui du corps d'avant : l'impression d'une carte le recopie, comme sur le web et iOS. Une passerelle qui hache cet identifiant avec le corps ne rend jamais 304 sur ces pages : elles ne sont pas gardées.
- **Vues et impressions partent dans la même file** (`ReaderEvents`) : une vue attend au plus deux secondes, et la mise en arrière-plan vide la file.
- **Une photo emmenée par la requête d'une autre est tenue jusqu'à la fin de cette requête** (`OutboxRepository.takingAlong`, en mémoire). Une autre passe de vidage l'attend, puis la règle ou l'envoie seule. Elle ne la saute pas : le message resterait dû, et la relance qu'il fait planifier couperait l'envoi en cours. Rien n'est écrit en base, donc une annulation ou une mort du processus ne laisse rien à rendre. La photo dont c'est le tour est, elle, réservée en base : une passe coupée la rend aussitôt (`OutboxRepository.giveBack`), sans compter d'essai.
- **L'affichage et le préchargement élisent la même image** (`FeedCardImage`) ; le plein écran, l'enregistrement et le Kernel gardent l'original.
- **La passerelle lit les pages des liens.** Le site ne voit plus l'adresse du lecteur ; l'appareil ne les lit lui-même que pour un invité ou une passerelle sans cette route. Rien n'en va sur le disque (#19120). Un lien d'un message de bout en bout n'est demandé à personne.

**Ce que cela coûte.**
- Enregistrer ou garder une image vue seulement dans le fil télécharge son original.
- Ce qui est gardé en mémoire (aperçus, corps d'un 304, photos déjà parties) se relit après une mort du processus.

**Écarté.**
- **Élire une variante pour le fond d'une story** : le gain n'existe que pour une source plus large que 1080 px, et le fond se cadre et s'agrandit ; le plan de préchargement, le lecteur, le réel, l'export et l'aperçu du compositeur devraient tous recevoir la même largeur, sous peine de deux téléchargements et d'un compte à rebours qui attend une adresse que personne ne charge.
- **Un plancher de temps sur `translation-display`** : la relecture au retour reste (#26310), sous validateur.
- **Un validateur sur les listes d'amis** : la présence change le corps presque à chaque lecture.

**Preuve.** `SharedReadTest`, `GatheredReadTest`, `RelativeStatesTest`, `PersonSettingsTest`, `CommentPagingTest` (`:core:model`) ; `KeptReadInterceptorTest`, `KeptReadMountedClientTest`, `KeptListingPageTest`, `HttpClientContributorOrderTest` (`:core:network`) ; `KeptReadAccountWipeTest` (`:sdk-core`) ; `KeptReadGraphTest` (`:app`) ; `RelativeStatesReaderTest`, `PersonSettingsReaderTest`, `OwnSettingsReaderTest`, `SessionRepositoryTest`, `AuthRepositoryAccountRereadTest`, `ReaderEventsTest`, `MessagePhotoUploaderTest`, `GatewayLinkPreviewFetcherTest` (`:sdk-core`) ; `FeedCardImageTest`, `FeedMediaPrefetcherTest` (`:feature:feed`) ; `EmailVerificationGateViewModelTest`, `ActivationInviteViewModelTest` (`:feature:auth`).
