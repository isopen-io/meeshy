import SwiftUI
import MeeshySDK

// MARK: - Favoris, récents et constructions de la vue à plat

extension StickerPickerView {

    // MARK: - Favoris et récents

    /// **Les décorations retenues, groupées par SECTION.**
    ///
    /// Les MEE (#9067), les images de l'auteur, les GABARITS et les SMILEYS. C'est le seul
    /// groupement qui ait un sens ici — regrouper par famille de catalogue
    /// rendrait des sections d'un élément, et l'onglet perdrait ce pour quoi
    /// il existe : voir d'un coup ce qu'on a sous la main.
    ///
    /// L'ORDRE est celui du magasin — le plus récent, ou le plus récemment
    /// épinglé, en tête — et il n'est pas retrié ici : un raccourci qui
    /// réordonne ce que l'auteur a construit n'est plus un raccourci.
    @ViewBuilder
    func usageSections(_ entrees: [StickerUsageEntry],
                       vide: StickerFlatChip) -> some View {
        let entrees = StickerUsageEntry.drawnBySheet(revisionShelf?.resolving(entrees, usage) ?? entrees, hasMee: meeStickerPick != nil,
                                                    hasCatalogue: catalogueShelf != nil, drawsRef: { revisionShelf?.draws($0) ?? false })
        if entrees.isEmpty {
            emptyState(symbole: vide.symbolName, texte: Self.emptyLabel(for: vide))
        } else {
            let gabarits = entrees.compactMap { StickerPickerView.template(for: $0) }
            let smileys = entrees.filter { $0.kind == .emoji }.map(\.value)
            // **Les images de « Mes stickers » se résolvent contre la
            // bibliothèque CHARGÉE**, jamais contre l'entrée seule : celle-ci
            // ne porte qu'un identifiant, et le dessin vit sur le disque. Une
            // entrée dont l'image a été effacée disparaît de la liste sans
            // être purgée — la même tolérance qu'un gabarit retiré du
            // catalogue.
            let miennes = entrees
                .filter { $0.kind == .library }
                .compactMap { entree in libraryItems.first { $0.id == entree.value } }
            let stickers = usedStickers(entrees)
            if !stickers.isEmpty {
                itemRows(stickers)
            }
            if !miennes.isEmpty {
                Section {
                    usageLibraryGrid(miennes)
                } header: {
                    sectionHeader(symbole: "photo.on.rectangle.angled",
                                  titre: String(localized: "story.sticker.library.title",
                                                defaultValue: "Mes stickers", bundle: .module))
                    .padding(.top, MeeshySpacing.xl)
                }
            }
            if !gabarits.isEmpty {
                Section {
                    usageTemplateGrid(gabarits)
                } header: {
                    sectionHeader(symbole: StickerPickerView.sheetSymbolName,
                                  titre: String(localized: "sticker.sheet.section.templates",
                                                defaultValue: "Décorations", bundle: .module))
                    .padding(.top, MeeshySpacing.xl)
                }
            }
            if !smileys.isEmpty {
                Section {
                    usageEmojiGrid(smileys)
                } header: {
                    sectionHeader(symbole: "face.smiling",
                                  titre: String(localized: "sticker.nature.smiley",
                                                defaultValue: "Smileys", bundle: .module))
                    .padding(.top, MeeshySpacing.xl)
                }
            }
        }
    }

    /// **Le gabarit derrière une entrée — `nil` s'il n'existe plus.**
    ///
    /// Un favori est un RENVOI, pas une copie : le catalogue peut retirer un
    /// gabarit d'une version à l'autre, et l'entrée survit alors sans cible.
    /// Elle est simplement ignorée à l'affichage — la purger d'office
    /// effacerait un favori que la version suivante pourrait rendre.
    static func template(for entree: StickerUsageEntry) -> StickerTemplate? {
        guard entree.kind == .template else { return nil }
        return StickerTemplateFamily.allCases
            .flatMap { StickerTemplateCatalog.templates(family: $0) }
            .first { $0.id == entree.value }
    }

    /// Les Mee et les stickers du catalogue retenus, dans l'ordre du magasin.
    /// Ce qui a quitté l'un ou l'autre catalogue est ignoré, jamais purgé.
    private func usedStickers(_ entrees: [StickerUsageEntry]) -> [StickerShelfItem] {
        entrees.compactMap { entree -> StickerShelfItem? in
            switch entree.kind {
            case .mee:
                return MeeStickerCatalog.sticker(for: entree).map(StickerShelfItem.mee)
            case .catalogue:
                return catalogueShelf?.entries.first { $0.templateId == entree.value }.map(StickerShelfItem.catalogue)
            case .ref: return revisionShelf?.shelf.item(identity: entree.value).map(StickerShelfItem.packRef)
            case .emoji, .template, .library:
                return nil
            }
        }
    }

    static func emptyLabel(for onglet: StickerFlatChip) -> String {
        switch onglet {
        case .favorites:
            return String(localized: "sticker.sheet.favorites.empty",
                          defaultValue: "Appuyez longuement sur une décoration pour l'épingler ici.",
                          bundle: .module)
        default:
            return String(localized: "sticker.sheet.recents.empty",
                          defaultValue: "Ce que vous posez apparaîtra ici.",
                          bundle: .module)
        }
    }

    @ViewBuilder
    func emptyState(symbole: String, texte: String) -> some View {
        VStack(spacing: 8) {
            Image(meeshySymbol: symbole)
                .font(.system(size: 22, weight: .semibold))
                .foregroundStyle(.secondary)
            Text(texte)
                .font(MeeshyFont.relative(13))
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 24)
        .padding(.vertical, 36)
    }

    @ViewBuilder
    private func usageTemplateGrid(_ gabarits: [StickerTemplate]) -> some View {
        LazyVGrid(columns: grid.items, alignment: .leading, spacing: 0) {
            ForEach(gabarits) { gabarit in
                Button {
                    pose(gabarit, family: gabarit.family, slots: slots(for: gabarit.family))
                    HapticFeedback.medium()
                } label: {
                    StickerTemplatePreview(template: gabarit,
                                           slots: slots(for: gabarit.family),
                                           side: grid.cellSide)
                }
                .buttonStyle(.plain)
                .stickerFavoriteMenu(.template(gabarit), usage: usage)
                .accessibilityLabel(StoryStickerAccessibility.describing(
                    StickerPickerView.accessibilityLabel(for: gabarit,
                                                         slots: slots(for: gabarit.family)),
                    motion: gabarit.animation))
            }
        }
    }

    @ViewBuilder
    private func usageLibraryGrid(_ items: [StoryStickerLibraryItem]) -> some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 5),
                  spacing: 8) {
            ForEach(items) { item in
                Button {
                    usage.noteUse(.library(item))
                    onLibraryStickerSelected(item)
                    HapticFeedback.medium()
                } label: {
                    LibraryStickerThumbnail(item: item)
                }
                .buttonStyle(.plain)
                .stickerFavoriteMenu(.library(item), usage: usage)
                .accessibilityLabel(String(localized: "story.sticker.library.a11y",
                                           defaultValue: "Autocollant de votre bibliothèque",
                                           bundle: .module))
            }
        }
    }

    @ViewBuilder
    private func usageEmojiGrid(_ emojis: [String]) -> some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 7),
                  spacing: 8) {
            ForEach(emojis, id: \.self) { emoji in
                Button {
                    usage.noteUse(.emoji(emoji))
                    onStickerSelected(emoji)
                    HapticFeedback.medium()
                } label: {
                    Text(emoji).font(.system(size: 30)).frame(width: 44, height: 44)
                }
                .buttonStyle(.plain)
                .stickerFavoriteMenu(.emoji(emoji), usage: usage)
                .accessibilityLabel(String(localized: "story.sticker.a11y",
                                           defaultValue: "Autocollant \(emoji)", bundle: .module))
                .accessibilityIdentifier(StickerAccessibilityID.emoji(emoji))
            }
        }
    }

    // MARK: - Stickers

    /// **Trois onglets ne sont pas de simples grilles**, et c'est ce qui empêche
    /// de tout traiter par `templateGrid` :
    ///
    /// - `text` porte un CHAMP au-dessus de sa grille, et sa grille ne pose rien
    ///   tant que rien n'est tapé (loi 4) ;
    /// - `place` porte les puces de lieu, et un lieu ne se pose PAS en sticker —
    ///   lui seul a des coordonnées et un id de POI que la plateforme lit ;
    /// - `library` porte le bouton COLLER et son état vide.
    @ViewBuilder
    func stickerSectionContent(_ onglet: StickerPaletteTab) -> some View {
        switch onglet {
        case .text:    textTab
        case .place:
            // **La permission de position se demande quand l'auteur ARRIVE sur
            // la section**, pas à l'ouverture de la palette.
            //
            // La règle vient du ruban qu'on remplace : charger les lieux dans le
            // `.task` faisait surgir l'alerte système par-dessus la grille
            // d'emoji, avant tout intérêt manifesté — et une permission demandée
            // sans motif visible est une permission refusée, donc un onglet
            // fermé pour de bon.
            //
            // La `LazyVStack` ne construit cette section qu'en arrivant dessus :
            // le geste de défilement DIT l'intérêt, exactement comme le tap sur
            // l'onglet le disait. `places.isEmpty` garde l'idempotence.
            // **Et le fournisseur peut ARRIVER après la section** (#5407).
            // L'`onAppear` seul ne rattrape pas l'auteur qui accorde la
            // position pendant que la palette est ouverte : la section reste
            // montée, donc elle ne réapparaît jamais, et une permission
            // fraîchement accordée n'a aucun site où déclencher la recherche.
            // La section afficherait un message qui s'efface sur une grille
            // qui reste vide — pire que le message.
            placeTab
                .onAppear { chercheLesLieuxSiBesoin() }
                .adaptiveOnChange(of: nearbyPlaces != nil) { _, servable in
                    if servable { chercheLesLieuxSiBesoin() }
                }
        case .library: libraryTab
        default:
            if let famille = onglet.templateFamily {
                templateGrid(family: famille)
            }
        }
    }

    // MARK: - L'en-tête d'une section

    /// **Il porte le trait d'en-tête pour VoiceOver.** Sans lui, le rotor des
    /// en-têtes ne rend rien et la liste redevient un mur — c'est la moitié
    /// d'accessibilité qu'un ruban d'onglets donnait gratuitement (chaque onglet
    /// était un bouton nommé) et qu'une liste doit rendre à la main.
    /// - Parameter accessoire: ce que l'en-tête porte SOUS son titre — les
    ///   lieux les plus proches, pour la section LIEU (directive porteur
    ///   2026-09-05 : « avec en en-tête de section les lieux les plus proches
    ///   ou les plus connus de sa position »).
    ///
    ///   Il vit dans l'EN-TÊTE et non au-dessus de la grille parce que c'est
    ///   ce qu'il QUALIFIE : les dix vignettes montrent toutes le même lieu,
    ///   celui que ces puces choisissent. Posé entre le titre et la grille sans
    ///   appartenir à l'un ni à l'autre, il se serait lu comme une onzième
    ///   option.
    @ViewBuilder
    func sectionHeader<Accessoire: View>(
        icone: String? = nil,
        symbole: String? = nil,
        titre: String,
        @ViewBuilder accessoire: () -> Accessoire = { EmptyView() }
    ) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
        HStack(spacing: 6) {
            if let icone {
                Text(icone).font(MeeshyFont.relative(13))
                    .accessibilityHidden(true)
            } else if let symbole {
                Image(meeshySymbol: symbole)
                    .meeshyScaledFont(11, weight: .semibold)
                    .foregroundStyle(MeeshyColors.brandGradient)
                    .accessibilityHidden(true)
            }
            // **Capitales et interlettrage**, comme les titres de section de la
            // fiche audio : sans fond ni filet, c'est la FORME du texte qui
            // doit dire « ceci est un titre ». Un `.secondary` en corps 12
            // ordinaire se serait lu comme une légende de la grille du dessus.
            Text(titre.uppercased())
                .font(MeeshyFont.relative(11, weight: .bold, design: .rounded))
                .tracking(0.6)
                .foregroundStyle(.secondary)
            Spacer(minLength: 0)
        }
        .accessibilityAddTraits(.isHeader)
            accessoire()
        }
        .padding(.bottom, MeeshySpacing.xs)
    }
}
