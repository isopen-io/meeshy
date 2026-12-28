# Les images hors du fil se chargent à leur taille (2026-12-28, #26656)

**Contexte.** La photo seule d'une bulle, l'aperçu d'une pièce (appui long), la carte « Imager » et les photos d'un réel téléchargeaient le fichier d'origine, plusieurs mégaoctets, pour une case de 252 dp ou une page d'écran. Les grilles, la rangée plate et la médiathèque choisissaient déjà une variante.

**Décision.** Une image servie se décrit par `SizedImage` (`:core:model`) : son original, ses variantes, la largeur en pixels de sa case. `ImageRequest.Builder.sized()` (`:sdk-ui`) la demande.
- **La règle est celle d'iOS et du web** : la plus petite variante qui couvre la case, sinon l'original. Sans variante servie, l'original.
- **L'appareil d'abord** (iOS `ImageVariantSelector.displayedURL`) : la variante élue si le disque la tient, sinon une variante déjà là qui couvre la case, sinon l'original déjà là, sinon le réseau. L'auteur revoit donc la photo qu'il vient d'envoyer sans la télécharger, et une photo reçue en entier se revoit hors ligne.
- **Le plein écran charge l'original.** Pendant l'attente, il montre la variante la plus nette que la mémoire tient. Si l'original n'arrive pas, elle reste. La vignette de 300 px ne s'affiche jamais nette (#3878).
- **Une pièce protégée ou chiffrée n'offre aucune variante.** Ses adresses sont celles d'avant.
- `url` reste l'original partout : enregistrer, partager et garder dans le Kernel ne changent pas.

**Écart assumé avec iOS.** iOS garde l'original d'un GIF pour l'animer. La bulle Android ne l'anime pas : elle en charge la variante.

**Ce qui charge encore l'original.** Le fond de conversation et la lecture d'un post sans compte : leurs modèles ne portent pas les variantes.

**Preuve.** `ImageVariantPickerTest` (`:core:model`) ; `SizedImageRequestTest`, `BubblePhotoSizeTest`, `BubbleImagePreviewTest`, `ZoomableImagePreviewTest`, `ImageViewerSourceTest` (`:sdk-ui`) ; `ConversationMediaGalleryTest`, `PieceOverlayModelTest`, `CardMediaTest` (`:feature:chat`) ; `ReelBuilderTest` (`:feature:reels`).
