# Les images hors du fil se chargent à leur taille (2026-12-28, #26656)

**Contexte.** La photo seule d'une bulle, l'aperçu d'une pièce (appui long), la carte « Imager », les photos d'un réel, le fond de conversation et la lecture d'un post sans compte téléchargeaient le fichier d'origine, plusieurs mégaoctets, pour une case de 252 dp ou une page d'écran. Les grilles, la rangée plate et la médiathèque choisissaient déjà une variante.

**Décision.** Une image servie se décrit par `SizedImage` (`:core:model`) : son original, ses variantes, la largeur en pixels de sa case. `ImageRequest.Builder.sized()` (`:sdk-ui`) la demande.
- **La règle est celle d'iOS et du web** : la plus petite variante qui couvre la case, sinon l'original. Sans variante servie, l'original.
- **L'appareil d'abord** (iOS `ImageVariantSelector.displayedURL`) : la variante élue si le disque la tient, sinon une variante déjà là qui couvre la case, sinon l'original déjà là, sinon le réseau. L'auteur revoit donc la photo qu'il vient d'envoyer sans la télécharger, et une photo reçue en entier se revoit hors ligne.
- **Le plein écran charge l'original.** Pendant l'attente, il montre la variante la plus nette que la mémoire tient. Si l'original n'arrive pas, elle reste, ou celle que le disque tient d'une session passée : hors ligne, une photo déjà vue se revoit. Rien de lisible sur l'appareil : « Réessayer ». La vignette de 300 px ne s'affiche jamais nette (#3878).
- **Un réel voisin prépare l'image que sa page montrera**, à la largeur de la page. Son fond flou attend que la photo soit là : une photo se télécharge une fois.
- **Le fichier d'une vidéo n'est pas une image** : l'aperçu d'une pièce vidéo montre sa vignette. L'enregistrement garde le fichier.
- **Un fond de conversation charge la forme qui remplit l'écran** (1 200 px, le plafond d'iOS). La route par identifiant ne sert que l'original.
- **Une pièce protégée ou chiffrée n'offre aucune variante.** Ses adresses sont celles d'avant.
- `url` reste l'original partout : enregistrer, partager et garder dans le Kernel ne changent pas.

**Écart assumé avec iOS.** iOS garde l'original d'un GIF pour l'animer. La bulle Android ne l'anime pas : elle en charge la variante.

**Ce qui charge encore l'original.** Le plein écran, l'enregistrement et le Kernel, par choix. Un fond de conversation dont la pièce n'est pas dans l'index de l'appareil, faute de connaître ses variantes.

**Preuve.** `ImageVariantPickerTest`, `VisitorReadableTest` (`:core:model`) ; `ConversationBackgroundPhotoSourceTest` (`:sdk-core`) ; `SizedImageRequestTest`, `BubblePhotoSizeTest`, `BubbleImagePreviewTest`, `ZoomableImagePreviewTest`, `ImageViewerSourceTest` (`:sdk-ui`) ; `ConversationMediaGalleryTest`, `PieceOverlayModelTest`, `CardMediaTest` (`:feature:chat`) ; `ReelBuilderTest`, `ReelPhotoRequestTest` (`:feature:reels`).
