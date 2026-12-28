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
        guard packShelf != nil, revisionShelf == nil else { return [] }
        return (packShelf?.installed ?? []).filter { BuiltinStickerPack(slug: $0.slug) == nil && !$0.sendableItems.isEmpty }
    }

    /// Tous les stickers de la grille, chacun sous son type. Un pack intégré
    /// retiré emporte sa distribution ; tant qu'on ne sait pas, les trois sont
    /// installés par défaut.
    var shelfItems: [StickerShelfItem] {
        let vivants: [StickerVivant] = stickerVivantPick == nil ? [] : StickerVivant.allCases
        let instants: [MeeInstant] = meeInstantPick == nil ? [] : MeeInstantCatalog.all
        if let revisionShelf {
            return revisionShelf.items + StickerShelfItem.assembled(vivants: vivants, meeInstants: instants, catalogue: [])
        }
        let installed = packShelf?.installed.map { Set($0.map(\.slug)) }
        let mees: [StickerShelfItem] = meeStickerPick == nil ? [] : MeeStickerCatalog.all
            .filter { installed?.contains(MeeStickerCatalog.packSlug(of: $0.tab)) ?? true }
            .map(StickerShelfItem.mee)
        let catalogue = (catalogueShelf?.entries ?? []).compactMap { catalogueShelf?.item($0) }
        return mees + StickerShelfItem.assembled(vivants: vivants, meeInstants: instants, catalogue: catalogue)
    }

    var moods: StickerShelfMoods {
        StickerShelfMoods(catalogue: catalogueShelf?.entries ?? [], order: revisionShelf?.moodOrder ?? catalogueShelf?.moodOrder ?? [])
    }

    func moodTitle(_ mood: String) -> String {
        revisionShelf?.moodTitle(mood) ?? catalogueShelf?.moodTitle(mood) ?? mood
    }

    // MARK: Les puces

    var hasComplements: Bool {
        !(catalogueShelf?.complements.isEmpty ?? true) || packShelf?.completing != nil
    }

    var offeredChips: [StickerFlatChip] {
        let kinds = Set(shelfItems.compactMap(\.chip.kind))
            .union(thirdPartyPacks.isEmpty ? [] : [.normal])
            .union(StickerFlatChip.families(of: .normal, offered: offeredTabs).isEmpty ? [] : [.normal])
            .union(StickerFlatChip.families(of: .instant, offered: offeredTabs).isEmpty ? [] : [.instant])
            .union(hasComplements ? [.duo] : [])
        return StickerFlatChip.offered(suggested: !(flatHost?.suggested.isEmpty ?? true),
                                       favorites: !drawn(usage.favorites).isEmpty, recents: !drawn(usage.recents).isEmpty,
                                       kinds: kinds, vivant: shelfItems.contains { $0.chip == .vivant }, gif: gifShelf != nil)
    }

    /// Ce que Favoris et Récents savent dessiner ICI : une puce faite d'entrées qu'aucune case ne rend serait
    /// une puce blanche, servie et vide (loi 3).
    private func drawn(_ entries: [StickerUsageEntry]) -> [StickerUsageEntry] {
        StickerUsageEntry.drawnBySheet(revisionShelf?.resolving(entries, usage) ?? entries, hasMee: meeStickerPick != nil,
                                       hasCatalogue: catalogueShelf != nil, drawsRef: { revisionShelf?.draws($0) ?? false })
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
                    if let search = flatHost?.search, !search.everywhere {
                        chipResults(displayedChip, search: search)
                    } else {
                        searchResults
                    }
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
            if flatHost?.search == nil { StickerFlatFloatingSearch(query: $searchQuery, isGif: displayedChip == .gif) }
        }
        // Sans filtre (celui d'une puce ne restreint pas la suivante) ; une puce qui quitte l'offre s'oublie (#23326).
        .adaptiveOnChange(of: displayedChip) { _, _ in category = nil }
        .adaptiveOnChange(of: offeredChips) { chosenChip = StickerFlatChip.kept(chosenChip, before: $0, after: $1) }
    }

    /// Le texte cherché : celui de l'hôte s'il tient le champ, sinon celui de la vue.
    private var soughtText: String { flatHost?.search?.text ?? searchQuery }

    var isSearching: Bool {
        !soughtText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    @ViewBuilder
    func chipContent(_ chip: StickerFlatChip) -> some View {
        switch chip {
        case .suggested: suggestedContent
        case .favorites: usageSections(usage.favorites, vide: .favorites)
        case .recents: usageSections(usage.recents, vide: .recents)
        case .normal: kindContent(.normal, chip: chip)
        case .instant, .vivant: instantsPage(chip)
        case .duo:
            complementSection
            kindContent(.duo, chip: chip)
        case .gif:
            if let gifShelf { StickerGifContent(shelf: gifShelf, query: soughtText, accent: accent) }
        }
    }

    /// Les stickers d'un type par humeur, puis (sans filtre de catégorie) les
    /// packs de tiers et les constructions de la puce.
    @ViewBuilder
    private func kindContent(_ kind: StickerKind, chip: StickerFlatChip) -> some View {
        let items = StickerShelfItem.shown(by: chip, in: shelfItems)
        let categories = moods.categories(of: items)
        let wanted = category.flatMap { categories.contains($0) ? $0 : nil }
        let families = StickerFlatChip.families(of: chip, offered: offeredTabs)
        let shelved = wanted == nil ? StickerTemplatesPack.replacing(families, in: revisionShelf) : nil
        if categories.count >= 2 {
            StickerCategoryMenu(categories: categories, current: wanted, accent: accent, title: moodTitle) { category = $0 }
        }
        moodSections(StickerFlatListing.sections(StickerTemplatesPack.excluding(items, shelvedIn: shelved), moods: moods, category: wanted))
        if wanted == nil {
            if kind == .normal { packSections }
            familySections(families)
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
        let found = matching(shelfItems + packShelfItems)
        let families = (StickerFlatChip.families(of: .normal, offered: offeredTabs)
            + StickerFlatChip.families(of: .instant, offered: offeredTabs))
            .filter { $0.matches(soughtText) }
        let elsewhere = catalogueShelf?.elsewhere(soughtText) ?? []
        if found.isEmpty && families.isEmpty && elsewhere.isEmpty {
            if let search = flatHost?.search { nothingFound(search, isElsewhere: false) } else { emptyState(symbole: "magnifyingglass",
                       texte: String(localized: "sticker.flat.search.empty",
                                     defaultValue: "Aucun sticker ne répond à cette recherche", bundle: .module)) }
        } else {
            moodSections(StickerFlatListing.sections(found, moods: moods, category: nil))
            familySections(families, includesTemplatesPackSection: false)
            elsewhereSections(elsewhere)
        }
    }

    private var packShelfItems: [StickerShelfItem] {
        thirdPartyPacks.flatMap { pack in pack.sendableItems.map { StickerShelfItem.pack(slug: pack.slug, item: $0) } }
    }

    private func matching(_ items: [StickerShelfItem]) -> [StickerShelfItem] {
        let hits = (catalogueShelf?.search(soughtText) ?? []).union(revisionShelf?.hits(for: soughtText) ?? [])
        return StickerFlatListing.matching(items, query: soughtText, catalogueHits: hits)
    }

    /// Ce qu'une puce montre de stickers, avant toute recherche.
    private func items(of chip: StickerFlatChip) -> [StickerShelfItem] {
        switch chip {
        case .suggested: flatHost?.suggested ?? []
        case .favorites: usedStickers(revisionShelf?.resolving(usage.favorites, usage) ?? usage.favorites)
        case .recents: usedStickers(revisionShelf?.resolving(usage.recents, usage) ?? usage.recents)
        case .normal: StickerShelfItem.shown(by: chip, in: shelfItems) + packShelfItems
        case .instant, .vivant, .duo, .gif: StickerShelfItem.shown(by: chip, in: shelfItems)
        }
    }

    /// La recherche AJOUTÉE à la puce : ses stickers et ses constructions, rien des autres puces — sinon l'hôte le dit.
    @ViewBuilder
    private func chipResults(_ chip: StickerFlatChip, search: StickerFlatHostSearch) -> some View {
        let found = matching(items(of: chip))
        let families = StickerFlatChip.families(of: chip, offered: offeredTabs).filter { $0.matches(soughtText) }
        if found.isEmpty && families.isEmpty {
            nothingFound(search, isElsewhere: answersElsewhere)
        } else {
            moodSections(StickerFlatListing.sections(found, moods: moods, category: nil))
            familySections(families, includesTemplatesPackSection: false)
        }
    }

    private func nothingFound(_ search: StickerFlatHostSearch, isElsewhere: Bool) -> some View {
        let nothing = search.nothing(isElsewhere)
        let exit: MeeshyStateBlockAction = nothing.action
        return MeeshyStateBlock(kind: .empty, title: nothing.title, primary: exit, art: .none, tint: accent,
                                announces: false, systemImage: "magnifyingglass")
            .padding(.vertical, MeeshySpacing.lg)
    }

    private var answersElsewhere: Bool {
        !matching(shelfItems + packShelfItems).isEmpty || !(catalogueShelf?.elsewhere(soughtText) ?? []).isEmpty
            || (StickerFlatChip.families(of: .normal, offered: offeredTabs)
                + StickerFlatChip.families(of: .instant, offered: offeredTabs)).contains { $0.matches(soughtText) }
    }

    /// Les packs qu'on n'a pas encore, après les siens (#23737), chacun sous son nom clair.
    private func elsewhereSections(_ packs: [StickerCatalogueElsewhere]) -> some View {
        ForEach(packs, id: \.slug) { pack in
            sectionHeader(symbole: "square.stack.3d.down.right", titre: pack.title).padding(.top, MeeshySpacing.lg)
            itemRows(pack.entries.map(StickerShelfItem.catalogue))
        }
    }
}

/// **La recherche FLOTTANTE** (#23181) : posée en `safeAreaInset` au-dessus de la liste, qui défile dessous, et
/// hors de l'identité de la puce — le champ garde sa saisie et son focus quand la puce change.
/// Seule sa capsule floute la liste : une bande d'un bord à l'autre couperait le fond de l'hôte.
struct StickerFlatFloatingSearch: View {
    @Binding var query: String
    let isGif: Bool

    var body: some View {
        StickerFlatSearchField(query: $query, prompt: isGif ? StickerGifShelf.searchPrompt : nil)
            .background(.regularMaterial, in: Capsule())
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.vertical, MeeshySpacing.sm)
    }
}
