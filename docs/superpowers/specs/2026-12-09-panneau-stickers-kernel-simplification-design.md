# Panneau d'ajout iOS : une porte par chose — stickers à plat, My Kernel sans doublon, cache et miniatures (2026-12-09)

Demande du porteur du 2026-12-09, après recette sur iPhone de #23100. Elle prime sur `docs/product/panneau-d-ajout-vue-finale.md` là où elle diverge (décision 22 à y consigner).

## Intention

« Maintenir tous les comportements et features existants, mais simplifier grandement. » Chaque chose a UNE porte ; ce qui est déjà passé par Meeshy s'affiche tout de suite, avec sa miniature. iOS d'abord ; Android et web attendent (jumelles ouvertes, pas développées maintenant).

## Décisions du porteur (non négociables)

1. **Stickers : approche A — une seule vue à plat dans l'onglet Stickers.** Plus de seconde barre d'onglets ni de feuille « Tous ».
   - Puces en haut : **Favoris · Récents · Normal · Instant · Duo · GIF** (GIF = KLIPY, si `/integrations` le sert ; absent sinon).
   - Tout sticker appartient à **un** des trois types : `normal`, `instant`, `duo`. Instant = sticker qui porte une donnée vivante : heure, date, durée, temps / saison, météo, température, lieu, distance de, pas, batterie, appareil, message, **référence** (lien, publication, story, réel internes).
   - Le défilement vertical peut montrer les **catégories** (amour, pleure… = humeurs du catalogue) en intertitres, facultatifs ; un **filtre** restreint à une catégorie.
   - Sous Instant, des **champs** pour saisir ou récupérer les données (heure, date, lieu, distance de, température, batterie…), préremplis automatiquement quand l'appareil le sait, modifiables.
   - La **boutique** est une ligne simple en fin de liste (« Plus de stickers »).
   - Recherche par mots-clés et sens conservée (une seule recherche, en tête de la vue).
   - Rien ne se perd : Mee, Meo, Mee & Meo, catalogue Meeshy (`cat.*`), packs tiers installés, Mes stickers (Personnalisés), construction d'un sticker, compléments de duo, suggérés — tout se range dans les puces et catégories ci-dessus. Les emoji restent dans l'onglet Emoji (plus d'onglet Smileys dans la vue Stickers). Corrige au passage #23023 (gestes de la table d'emoji) et #23097 (le sticker suggéré ouvre sur sa place).
2. **My Kernel n'a AUCUNE porte vers la Galerie ni l'app Fichiers.** « Depuis la pellicule » et « Depuis Fichiers » disparaissent de My Kernel. On ajoute au Kernel par **appui long « Ajouter au Kernel »** depuis les autres navigations : Galerie (photothèque), onglet Meeshy (fichiers déjà passés, documents, sons, vidéos, images, publications, réels, stories) et le sélecteur système Fichiers quand il rend un fichier (action « Ajouter au Kernel » sur la pièce). Types couverts : image, son, document, vidéo, publication, réel, story.
3. **Aucun doublon d'accès aux sélecteurs système** : UN `fileImporter` et UN `PhotosPicker` par hôte ; les portes multiples d'un même onglet passent par le sélecteur de l'hôte.
4. **Cache et miniatures** : documents retrouvés par Meeshy dans les conversations mis en cache (cache d'abord, relecture silencieuse), miniatures restituées pour images, vidéos et stickers.

## Constat (relevé sur dev 6465e5273a)

- Stickers : 3 étages (puces de l'onglet → « Tous » = `MeeshyStickerSheet`/`StickerPickerView` avec `StickerSheetTabBar` : Recherche, Favoris, Récents, Meeshy, Mee, Meo, duo, packs, Personnalisés, Smileys, Boutique → filtre série × humeur de `StickerCataloguePage`). Favoris, Récents, Mee, emoji en double. KLIPY absent d'iOS (`GifsEndpoint.swift` généré, inutilisé).
- Modèle : `packages/shared/types/sticker-catalogue.ts` porte `STICKER_INSTANT_DATA` (16 données, sans référence), `STICKER_DUO_ROLES`, 29 humeurs, entrée `d` (instant) / `u` (duo). iOS ne saisit que 4 slots (`MeeSlot`: message, lieu, heure, météo).
- Fichiers / photothèque : 3 `fileImporter` (conversation, `SourcesSheet.swift:42`, `KernelAddView`), 2 `PhotosPicker` (conversation, `KernelAddView`). `SourcesSheet` garde une source `.kernel` et un `KernelVaultModel` morts.
- My Kernel : puces et dossiers redondants, « Sortir » reverrouille sur place, reverrouillage à chaque changement d'onglet (spinner + code + déchiffrement), choisir et gérer mélangés, feuilles empilées.
- Cache : recherche des conversations sans cache et sans miniature affichée (`thumbnailUrl` décodé mais ignoré, `SourcesConversations.swift`) alors que l'index GRDB `conversationMedia` existe ; aucun cache disque des documents (`CacheCoordinator` : images, audio, video, thumbnails) ; `SceneMediaCache` en mémoire, première page seulement ; stickers du catalogue en emoji fantôme sans film, film vidé au `onDisappear` (clignotement) ; vidéos du Kernel sans affiche.

## Approches considérées (stickers)

- **A — vue unique à plat (retenue par le porteur)** : simplicité maximale pour l'utilisateur, plus gros travail (démonter la feuille).
- B — garder la feuille sans ses doublons : deux niveaux subsistent, contraire à l'intention.

## Conception

### Type de sticker (source de vérité partagée)
- `packages/shared` : `StickerKind = 'normal' | 'instant' | 'duo'` et une fonction pure `stickerKindOf(entry)` (instant si `d` ou pack `meeshy-instants`, duo si `u`, sinon normal). `STICKER_INSTANT_DATA` gagne `reference` (et `pas` si absent). Rétrocompatible : aucun champ retiré, le catalogue servi ne change pas de forme.
- SDK : miroir Swift `StickerKind` + `kind` calculé pour chaque élément affichable (Mee, Meo et Mee & Meo → normal — un duo est un sticker qui SE COMBINE (`u`), décision porteur du 2026-12-10, `MeeInstant` → instant, catalogue par `stickerKindOf`, packs tiers → normal sauf métadonnée, Mes stickers → normal).

### Vue Stickers à plat
- Une page dans l'onglet Stickers du panneau, en mode `.embedded` comme en feuille (même composant, deux montages, décision 6 du panneau).
- Rangée de puces du panneau : Favoris · Récents · Normal · Instant · Duo · GIF ; puce choisie gardée par hôte ; une puce sans contenu n'apparaît pas (loi 3).
- Corps : recherche en tête ; grille ; intertitres de catégorie (humeur) quand la puce en a plusieurs ; bouton filtre de catégorie (menu) ; sous Instant, bande de champs (`StickerInstantFields`) qui alimente les slots ; ligne « Plus de stickers » (boutique) en fin, partout où l'hôte ouvre la vitrine.
- Les gestes existants (toucher = envoyer/poser, appui long = fiche, double toucher, compléments de duo, construire) sont conservés.
- GIF : client KLIPY côté iOS (clé par `GET /api/v1/integrations`, plateforme `ios`, appel direct au fournisseur, invite « Search KLIPY », `customer_id` non identifiant, signalement des envois, aucun réhébergement, avertissement IP en conversation E2EE) — conforme à la décision #22989. Livre #22998 / #22991 côté iOS.
- `MeeshyStickerSheet` / `StickerSheetTabBar` : la feuille autonome (conversation, commentaires, scène) monte la MÊME vue à plat ; l'ancienne barre d'onglets se retire quand plus aucun hôte ne la monte.

### My Kernel
- Retirer « Depuis la pellicule » / « Depuis Fichiers » et leurs sélecteurs de `KernelAddView` ; l'accueil dit où ajouter (« Appui long sur une photo, un fichier ou une publication → Ajouter au Kernel »).
- « Ajouter au Kernel » par appui long : Galerie (déjà G5), onglet Meeshy (fichiers, documents, sons, médias de conversation, scènes : publication, réel, story), pièce rendue par le sélecteur Fichiers (dans la zone des pièces en attente).
- Navigation : dossiers OU puces (garder les dossiers, la puce « Tout » devient la liste de tout) ; « Sortir » quitte vraiment (verrouille et revient à l'onglet précédent) ; ne pas reverrouiller sur un simple changement d'onglet dans la même ouverture de panneau (verrou au départ du panneau, à l'arrière-plan et à l'expiration existante) — garder la règle de sécurité de #22450 si elle l'exige, sinon la relâcher : à trancher par le lot avec l'auditeur adversarial ; en mode choisir, l'aperçu avant « Envoyer une copie ».
- Supprimer la source `.kernel` et le `KernelVaultModel` morts de `SourcesSheet`.

### Un sélecteur par hôte
- Le `fileImporter` de `SourcesSheet` disparaît : ses sorties passent par la porte Fichiers de l'hôte.

### Cache et miniatures
- Recherche dans les conversations : cache d'abord depuis l'index GRDB `conversationMedia` (ou un store persisté par compte et famille), relecture réseau silencieuse ; afficher `thumbnailUrl` avec `CachedAsyncImage` + thumbHash.
- Store disque `files` dans `CacheCoordinator` pour les documents, relu avant tout téléchargement (`ComposerFileCopier`, `SourceFiles.download`) ; réutiliser `CacheCoordinator.images` pour les images déjà en cache.
- `SceneMediaCache` persistant et paginé.
- Stickers du catalogue : image fixe (première image du film ou rendu) au lieu de l'emoji fantôme, film gardé en mémoire bornée (ne plus vider au `onDisappear`) — s'aligner sur la PR #23109 si fusionnée.
- Kernel : affiche pour les vidéos.

## Non-buts
- Android et web (jumelles à ouvrir, pas de code).
- Changer la forme du catalogue servi ou les routes existantes (rétrocompatibilité #9223).

## Critère de fin
Chaque lot en TDD, gardes iOS rejouées sur l'arbre fusionné avec dev, recette finale au simulateur de TOUTES les surfaces (onglet Stickers et ses puces, feuille de stickers des hôtes, GIF, My Kernel, appuis longs, cache hors ligne, miniatures), PR fusionnée dans dev, issues fermées avec preuve, doc du panneau mis à jour (décision 22).
