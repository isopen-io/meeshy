import SwiftUI
import MeeshySDK

// MARK: - La vue Stickers à plat (#23116)

/// **Une seule vue, plus aucune seconde barre d'onglets.** Une rangée de puces
/// (Suggérés · Favoris · Récents · Normal · Instant · Duo), une recherche en
/// tête, une grille rangée par humeur, les constructions sous leur puce, et la
/// boutique en fin de liste. Mee, Meo, Mee & Meo, les Instants, le catalogue
/// Meeshy, les packs installés et Mes stickers s'y rangent tous : rien ne se
/// perd, tout se range.
extension StickerPickerView {

    // MARK: Ce que la vue réunit

    /// Les packs de tiers installés qui portent un sticker qu'iOS sait poser.
    var thirdPartyPacks: [StickerPack] {
        guard packShelf != nil else { return [] }
        return (packShelf?.installed ?? []).filter { BuiltinStickerPack(slug: $0.slug) == nil && !$0.sendableItems.isEmpty }
    }

    /// Tous les stickers de la grille, chacun sous son type. Un pack intégré
    /// retiré emporte sa distribution ; tant qu'on ne sait pas, les trois sont
    /// installés par défaut.
    var shelfItems: [StickerShelfItem] {
        let installed = packShelf?.installed.map { Set($0.map(\.slug)) }
        let mees: [StickerShelfItem] = meeStickerPick == nil ? [] : MeeStickerCatalog.all
            .filter { installed?.contains(Self.builtinSlug(of: $0.tab)) ?? true }
            .map(StickerShelfItem.mee)
        let instants: [StickerShelfItem] = meeInstantPick == nil ? [] : MeeInstantCatalog.all.map(StickerShelfItem.meeInstant)
        let catalogue = (catalogueShelf?.entries ?? []).map(StickerShelfItem.catalogue)
        return mees + instants + catalogue
    }

    static func builtinSlug(of character: MeeSticker.Character) -> String {
        switch character {
        case .mee: BuiltinStickerPack.mee.rawValue
        case .meo: BuiltinStickerPack.meo.rawValue
        case .duo: BuiltinStickerPack.meeEtMeo.rawValue
        }
    }

    var moods: StickerShelfMoods {
        StickerShelfMoods(catalogue: catalogueShelf?.entries ?? [], order: catalogueShelf?.moodOrder ?? [])
    }

    func moodTitle(_ mood: String) -> String {
        catalogueShelf?.moodTitle(mood) ?? mood
    }

    // MARK: Les puces

    var hasComplements: Bool {
        !(catalogueShelf?.complements.isEmpty ?? true) || packShelf?.completing != nil
    }

    var offeredChips: [StickerFlatChip] {
        let kinds = Set(shelfItems.map(\.kind))
            .union(thirdPartyPacks.isEmpty ? [] : [.normal])
            .union(StickerFlatChip.families(of: .normal, offered: offeredTabs).isEmpty ? [] : [.normal])
            .union(StickerFlatChip.families(of: .instant, offered: offeredTabs).isEmpty ? [] : [.instant])
            .union(hasComplements ? [.duo] : [])
        return StickerFlatChip.offered(suggested: !(flatHost?.suggested.isEmpty ?? true),
                                       favorites: !drawn(usage.favorites).isEmpty, recents: !drawn(usage.recents).isEmpty,
                                       kinds: kinds, gif: gifShelf != nil)
    }

    /// Ce que Favoris et Récents savent dessiner ICI : une puce faite d'entrées qu'aucune case ne rend serait
    /// une puce blanche, servie et vide (loi 3).
    private func drawn(_ entries: [StickerUsageEntry]) -> [StickerUsageEntry] {
        StickerUsageEntry.drawnBySheet(entries, hasMee: meeStickerPick != nil, hasCatalogue: catalogueShelf != nil)
    }

    var displayedChip: StickerFlatChip {
        if let hostChip = flatHost?.chip { return hostChip }
        let offered = offeredChips
        let opening = StickerFlatChip.opening(fromText: flatHost?.suggestedFromText == true,
                                              fromRecent: flatHost?.fromRecent == true,
                                              completingDuo: hasComplements, among: offered)
        return StickerFlatChip.resolved(chosenChip, opening: opening, among: offered)
    }

    var accent: Color { flatHost?.accent ?? MeeshyColors.brandPrimary }

    /// La rangée de puces de la vue, quand l'hôte n'en dessine pas.
    var flatChipRow: some View {
        MeeshyChipRow(
            offeredChips.map { MeeshyChip(id: $0, title: $0.title) },
            selection: [displayedChip],
            label: String(localized: "sticker.flat.chips.label", defaultValue: "Types de stickers", bundle: .module),
            surface: .theme,
            inset: MeeshySpacing.xl,
            onChange: { _, tapped in chosenChip = tapped }
        )
    }

    // MARK: Le contenu

    var flatContent: some View {
        ScrollView(.vertical, showsIndicators: false) {
            LazyVStack(alignment: .leading, spacing: 0) {
                if isSearching && displayedChip != .gif {
                    searchResults
                } else {
                    chipContent(displayedChip)
                }
                if displayedChip != .gif { shopRow }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { sheetContentWidth = $0 }
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.top, MeeshySpacing.md)
            .padding(.bottom, MeeshySpacing.xxxl)
        }
        .scrollDismissesKeyboard(.interactively)
        // Changer de puce repart du début : une liste qu'on découvre ne garde pas l'offset d'une autre.
        .id(displayedChip)
        .safeAreaInset(edge: .top, spacing: 0) {
            StickerFlatFloatingSearch(query: $searchQuery, isGif: displayedChip == .gif)
        }
        // Et sans filtre : celui d'une puce ne restreint pas en silence la suivante, que la puce soit
        // touchée ici ou dans la rangée du panneau.
        .adaptiveOnChange(of: displayedChip) { _, _ in category = nil }
        // Une puce qui quitte l'offre s'oublie : épingler un favori ne ramène pas la vue sur Favoris (#23326).
        .adaptiveOnChange(of: offeredChips) { before, after in
            chosenChip = StickerFlatChip.kept(chosenChip, before: before, after: after)
        }
    }

    var isSearching: Bool {
        !searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    @ViewBuilder
    func chipContent(_ chip: StickerFlatChip) -> some View {
        switch chip {
        case .suggested: suggestedContent
        case .favorites: usageSections(usage.favorites, vide: .favorites)
        case .recents: usageSections(usage.recents, vide: .recents)
        case .normal: kindContent(.normal, chip: chip)
        case .instant: instantsPage
        case .duo:
            complementSection
            kindContent(.duo, chip: chip)
        case .gif:
            if let gifShelf { StickerGifContent(shelf: gifShelf, query: searchQuery, accent: accent) }
        }
    }

    /// Les stickers d'un type par humeur, puis (sans filtre de catégorie) les
    /// packs de tiers et les constructions de la puce.
    @ViewBuilder
    private func kindContent(_ kind: StickerKind, chip: StickerFlatChip) -> some View {
        let items = StickerShelfItem.only(kind, in: shelfItems)
        let categories = moods.categories(of: items)
        let wanted = category.flatMap { categories.contains($0) ? $0 : nil }
        if categories.count >= 2 {
            StickerCategoryMenu(categories: categories, current: wanted, accent: accent, title: moodTitle) { category = $0 }
        }
        moodSections(StickerFlatListing.sections(items, moods: moods, category: wanted))
        if wanted == nil {
            if kind == .normal { packSections }
            familySections(StickerFlatChip.families(of: chip, offered: offeredTabs))
        }
    }

    @ViewBuilder
    func moodSections(_ sections: [StickerFlatSection]) -> some View {
        ForEach(sections) { section in
            if let mood = section.mood {
                sectionHeader(symbole: "tag.fill", titre: moodTitle(mood))
                    .padding(.top, MeeshySpacing.lg)
            }
            itemRows(section.items)
        }
    }

    // MARK: Suggérés, compléments, recherche

    @ViewBuilder
    private var suggestedContent: some View {
        if let flatHost, !flatHost.suggested.isEmpty {
            sectionHeader(symbole: StickerFlatChip.suggested.symbolName, titre: suggestedTitle(word: flatHost.suggestedWord))
            itemRows(flatHost.suggested)
        }
    }

    private func suggestedTitle(word: String?) -> String {
        guard let word, !word.isEmpty else { return StickerFlatChip.suggested.title }
        return String(format: String(localized: "sticker.flat.suggested.for", defaultValue: "Suggérés pour « %@ »",
                                     bundle: .module), word)
    }

    /// Les stickers qui complètent la moitié qu'une autre personne a laissée
    /// ouverte : ceux du catalogue, puis ceux du pack de créateur installé.
    @ViewBuilder
    private var complementSection: some View {
        let catalogue = (catalogueShelf?.complements ?? []).map(StickerShelfItem.catalogue)
        let pack = packComplementItems
        if !(catalogue + pack).isEmpty {
            sectionHeader(symbole: "person.2.fill",
                          titre: String(localized: "sticker.flat.complements", defaultValue: "Pour compléter", bundle: .module))
            itemRows(catalogue + pack)
            Color.clear.frame(height: MeeshySpacing.lg)
        }
    }

    private var packComplementItems: [StickerShelfItem] {
        guard let shelf = packShelf, let completing = shelf.completing,
              let pack = shelf.installed?.first(where: { $0.slug == completing.slug }) else { return [] }
        return pack.sendableItems
            .filter { shelf.completes($0, of: pack) }
            .map { StickerShelfItem.pack(slug: pack.slug, item: $0) }
    }

    /// La recherche porte sur TOUT : les stickers de tous les types, les packs
    /// installés, et les familles de construction dont le nom répond.
    @ViewBuilder
    private var searchResults: some View {
        let hits = catalogueShelf?.search(searchQuery) ?? []
        let packItems = thirdPartyPacks.flatMap { pack in pack.sendableItems.map { StickerShelfItem.pack(slug: pack.slug, item: $0) } }
        let found = StickerFlatListing.matching(shelfItems + packItems, query: searchQuery, catalogueHits: hits)
        let families = (StickerFlatChip.families(of: .normal, offered: offeredTabs)
            + StickerFlatChip.families(of: .instant, offered: offeredTabs))
            .filter { StickerPickerView.family($0, matches: searchQuery) }
        if found.isEmpty && families.isEmpty {
            emptyState(symbole: "magnifyingglass",
                       texte: String(localized: "sticker.flat.search.empty",
                                     defaultValue: "Aucun sticker ne répond à cette recherche", bundle: .module))
        } else {
            moodSections(StickerFlatListing.sections(found, moods: moods, category: nil))
            familySections(families)
        }
    }

    /// Une famille de construction répond-elle à la requête ? Sans casse ni accent.
    static func family(_ onglet: StickerPaletteTab, matches query: String) -> Bool {
        let wanted = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !wanted.isEmpty else { return true }
        return tabTitle(onglet).range(of: wanted, options: [.caseInsensitive, .diacriticInsensitive]) != nil
    }
}

/// **La recherche FLOTTANTE** (#23181) : posée en `safeAreaInset` au-dessus de la liste, qui défile dessous, et
/// hors de l'identité de la puce — le champ garde sa saisie et son focus quand la puce change.
struct StickerFlatFloatingSearch: View {
    @Binding var query: String
    let isGif: Bool

    var body: some View {
        StickerFlatSearchField(query: $query, prompt: isGif ? StickerGifShelf.searchPrompt : nil)
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.vertical, MeeshySpacing.sm)
            .background { Rectangle().fill(.ultraThinMaterial).opacity(MeeshyOpacity.heavy) }
    }
}
