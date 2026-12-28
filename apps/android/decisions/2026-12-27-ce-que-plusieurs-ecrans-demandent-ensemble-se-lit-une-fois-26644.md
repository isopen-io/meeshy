# Ce que plusieurs écrans demandent ensemble se lit une fois (2026-12-27, #26644, #26646, #26652, #26653, #26654, #26655, #26656, #26659, #26661)

**Décision.**
- **Trois formes de lecture partagée, et pas une de plus** (`:core:model`) : `SharedRead` (la même réponse pour ceux qui la demandent dans la même fenêtre), `GatheredRead` (les parts d'un même écran en une requête, rien n'est retenu), `RelativeStatesWave` (les états de mes proches à chaque branchement, après avoir relu les liens qui les ouvrent). Une réponse ne passe jamais d'un compte à un autre.
- **Aucun lien n'ouvre un état ou un réglage : aucune requête.** L'équipe (ANALYST et au-dessus) en est dispensée, une élévation de lien relit aussitôt ce qu'elle ouvre. Les positions partagées et mon propre partage n'y sont jamais soumis.
- **Chaque réponse groupée a son repli, bloc par bloc** : bloc absent ou illisible, route unitaire de ce bloc ; 4xx, ancienne passerelle, retenu pour la session ; réseau coupé, 401 ou 429, rien d'autre ne part.
- **Une page suit le curseur SERVI**, jamais un curseur déduit de la dernière ligne ; un aperçu de réponses est un état distinct d'un fil déplié, et un aperçu VIDE est une réponse (rien ne se lit), pas une absence.
- **Mon compte se relit au plus une fois par minute quand une surface s'ouvre, et toujours après une preuve acceptée** (numéro, adresse e-mail) : `restoreSession` ne sert que la recréation de l'écran d'authentification ; une preuve appelle `refreshAccount` ou `SessionRepository.refresh`, sans condition. La minute court du DÉPART de la lecture ; une lecture échouée ou abandonnée par son écran ne la laisse pas courir.
- **Le verdict d'une preuve d'adresse n'attend pas cette relecture** : l'action qui attendait repart dès que la passerelle accepte le code, la session de preuve se referme et le compte se relit ensuite, feuille ouverte ou non (iOS `onProven()`, web `settleEmailGate`).
- **Quand deux lectures se croisent, la dernière PARTIE gagne** : une réponse demandée avant la preuve ne rend jamais l'adresse non prouvée. Seule une session qui s'ouvre (`adopt`) écarte aussi les lectures en vol. Une écriture d'un seul champ ne prend pas rang : envoyer une photo ne touche que l'image, laisse passer la lecture en cours, et cette lecture garde l'image peinte depuis son départ. Une image que la passerelle a servie entre-temps se départage par `updatedAt` : la plus récente gagne.
- **Vues et impressions partent dans la même file** (`ReaderEvents`) : une vue attend au plus deux secondes, et la mise en arrière-plan vide la file.
- **L'affichage et le préchargement élisent la même image** (`FeedCardImage`) ; le plein écran, l'enregistrement et le Kernel gardent l'original.
- **La passerelle lit les pages des liens.** Le site ne voit plus l'adresse du lecteur ; l'appareil ne les lit lui-même que pour un invité ou une passerelle sans cette route. Rien n'en va sur le disque (#19120). Un lien d'un message de bout en bout n'est demandé à personne.

**Ce que cela coûte.**
- Enregistrer ou garder une image vue seulement dans le fil télécharge son original.
- Ce qui est gardé en mémoire (aperçus, corps d'un 304, photos déjà parties) se relit après une mort du processus.
- Après un numéro ou une adresse AJOUTÉS ou CHANGÉS, la relecture du compte peut encore rendre ceux d'avant pendant une minute : la passerelle sert la ligne du compte depuis un cache de 60 secondes que les routes de changement de contact ne vident pas (`services/gateway/src/routes/users/contact-change.ts`, `contact-changes.ts`). La preuve de l'adresse du compte, elle, le vide.

**Écarté.**
- **Élire une variante pour le fond d'une story** : le gain n'existe que pour une source plus large que 1080 px, et le fond se cadre et s'agrandit ; le plan de préchargement, le lecteur, le réel, l'export et l'aperçu du compositeur devraient tous recevoir la même largeur, sous peine de deux téléchargements et d'un compte à rebours qui attend une adresse que personne ne charge.
- **Un plancher de temps sur `translation-display`** : la relecture au retour reste (#26310), sous validateur.
- **Un validateur sur les listes d'amis** : la présence change le corps presque à chaque lecture.

**Preuve.** `SharedReadTest`, `GatheredReadTest`, `RelativeStatesTest`, `PersonSettingsTest`, `CommentPagingTest` (`:core:model`) ; `KeptReadInterceptorTest` (`:core:network`) ; `RelativeStatesReaderTest`, `PersonSettingsReaderTest`, `OwnSettingsReaderTest`, `SessionRepositoryTest`, `AuthRepositoryAccountRereadTest`, `ReaderEventsTest`, `MessagePhotoUploaderTest`, `GatewayLinkPreviewFetcherTest`, `ProfileImageUploaderTest` (`:sdk-core`) ; `FeedCardImageTest`, `FeedMediaPrefetcherTest` (`:feature:feed`) ; `EmailVerificationGateViewModelTest`, `ActivationInviteViewModelTest` (`:feature:auth`) ; `AvatarBannerUploadViewModelTest` (`:feature:profile`).
