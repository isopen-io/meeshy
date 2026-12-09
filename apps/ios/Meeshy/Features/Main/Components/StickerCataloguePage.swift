// apps/ios/Meeshy/Features/Main/Components/StickerCataloguePage.swift

import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La page « Meeshy » de la feuille de stickers (#22810)** — le catalogue, cherché et parcouru.
///
/// De haut en bas : la recherche (un mot, une humeur, dans la langue du lecteur), qui trouve aussi les Mee et les
/// Meo (#22958) ; les stickers qui COMPLÈTENT la moitié qu'une autre personne a laissée ouverte ; ceux que le
/// message en cours appelle ; les séries et les humeurs ; puis les stickers, qui se touchent, sans fond de case
/// (#22882).
///
/// La page défile dans SA pile paresseuse, et chaque rangée en est un enfant direct d'une hauteur connue : seules
/// les rangées de l'écran existent, et seuls leurs films sont lus. Le catalogue vient de la copie de l'appareil
/// d'abord ; le squelette ne paraît qu'à la toute première ouverture.
struct StickerCataloguePage: View {
    let draft: String
    let invitation: StickerComplementInvitation?
    let onPick: (StickerCataloguePick) -> Void
    /// Un Mee que la recherche a trouvé part par le chemin des Mee de la feuille (#22958). Sans ce chemin, la
    /// recherche ne les montre pas : une case qu'on ne peut pas envoyer n'existe pas.
    var onPickMee: ((MeeSticker) -> Void)?
    var catalogue: any StickerCatalogueStoreProviding = StickerCatalogueStore.shared
    var films: any StickerFilmIndexProviding = StickerFilmStore.shared
    var stills: any StickerCatalogueStillProviding = StickerCatalogueFilmStills()
    var language: String = StickerCatalogueInterface.language

    private enum Phase {
        case loading
        case failed
        case ready(StickerCatalogueSource)
    }

    @State private var phase: Phase = .loading
    @State private var query = ""
    @State private var chosenFilter: StickerCatalogueListing.Filter?
    @State private var contentWidth: CGFloat?
    @State private var preparing: String?

    private var grid: StickerSheetGridLayout { StickerSheetGridLayout(contentWidth: contentWidth) }

    var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            LazyVStack(alignment: .leading, spacing: 0) {
                StickerCatalogueSearchField(query: $query)
                    .padding(.bottom, MeeshySpacing.lg)
                content
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { contentWidth = $0 }
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.top, MeeshySpacing.md)
            .padding(.bottom, MeeshySpacing.xxxl)
        }
        .scrollDismissesKeyboard(.interactively)
        .task { await load() }
    }

    @ViewBuilder
    private var content: some View {
        switch phase {
        case .loading:
            StickerCatalogueSkeleton(grid: grid)
        case .failed:
            failure
        case .ready(let source):
            listing(of: source)
        }
    }

    private var failure: some View {
        let offline = NetworkMonitor.shared.isOffline
        return MeeshyStateBlock(
            kind: offline ? .offline : .error,
            title: StickerCatalogueCopy.loadError,
            primary: MeeshyStateBlockAction(title: StickerCatalogueCopy.retry, systemImage: "arrow.clockwise",
                                            perform: { retry() }),
            art: .none,
            size: .compact
        )
    }

    @ViewBuilder
    private func listing(of source: StickerCatalogueSource) -> some View {
        let filter = chosenFilter ?? StickerCatalogueListing.openingFilter(for: source)
        let listing = StickerCatalogueListing.make(
            source: source, query: query, draft: draft, filter: filter,
            completing: invitation?.templateIds ?? [],
            offersMee: onPickMee != nil
        )
        section(StickerCatalogueCopy.complements, entries: listing.complements, source: source)
        section(StickerCatalogueCopy.suggested, entries: listing.suggested, source: source)
        if !listing.isSearching {
            StickerCatalogueFilters(source: source, filter: filter) { chosenFilter = $0 }
                .padding(.bottom, MeeshySpacing.md)
        }
        if listing.listed.isEmpty {
            MeeshyStateBlock(
                kind: .empty,
                title: listing.isSearching ? StickerCatalogueCopy.noResult : StickerCatalogueCopy.emptySelection,
                art: .none,
                size: .compact
            )
        } else {
            rows(of: listing.listed, source: source)
        }
    }

    @ViewBuilder
    private func section(_ title: String, entries: [StickerCatalogueEntry], source: StickerCatalogueSource) -> some View {
        if !entries.isEmpty {
            StickerCatalogueSectionTitle(title: title)
            rows(of: entries, source: source)
            Color.clear.frame(height: MeeshySpacing.xl)
        }
    }

    private func rows(of entries: [StickerCatalogueEntry], source: StickerCatalogueSource) -> some View {
        let rows = StickerCatalogueListing.rows(entries, columns: grid.columns)
        return ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
            HStack(spacing: 0) {
                ForEach(row) { entry in
                    cell(of: entry, source: source)
                }
            }
            .frame(height: grid.cellSide, alignment: .leading)
        }
    }

    /// La case d'une entrée : un Mee que la recherche a trouvé se redessine par le moteur Mee, tout autre
    /// sticker par son film.
    @ViewBuilder
    private func cell(of entry: StickerCatalogueEntry, source: StickerCatalogueSource) -> some View {
        if let sticker = source.mee[entry.id] {
            StickerCatalogueMeeCell(sticker: sticker, title: source.title(of: entry), side: grid.cellSide) {
                pick(mee: sticker)
            }
        } else {
            StickerCatalogueCell(
                entry: entry,
                title: source.title(of: entry),
                side: grid.cellSide,
                isPreparing: preparing == entry.id
            ) { pick(entry) }
        }
    }

    private func load() async {
        guard case .loading = phase else { return }
        let source = await StickerCatalogueSource.load(catalogue: catalogue, films: films, language: language)
        phase = source.map(Phase.ready) ?? .failed
    }

    private func retry() {
        phase = .loading
        Task { await load() }
    }

    /// Le sticker part avec l'image de repos de son film. Elle se rend au toucher : le film est déjà sur
    /// l'appareil, la case le joue.
    private func pick(_ entry: StickerCatalogueEntry) {
        guard preparing == nil else { return }
        preparing = entry.id
        HapticFeedback.light()
        Task {
            let image = await stills.image(of: entry)
            preparing = nil
            guard let image else {
                FeedbackToastManager.shared.showError(StickerCatalogueCopy.unavailable)
                return
            }
            StickerUsageStore.shared.noteUse(.catalogue(templateId: entry.templateId))
            onPick(StickerCataloguePick(entry: entry, image: image))
        }
    }

    /// Un Mee part comme depuis son onglet : retenu parmi les récents, puis remis à la destination.
    private func pick(mee sticker: MeeSticker) {
        HapticFeedback.medium()
        StickerUsageStore.shared.noteUse(.mee(sticker))
        onPickMee?(sticker)
    }
}

// MARK: - Les pièces de la page

private struct StickerCatalogueSearchField: View {
    @Binding var query: String

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: "magnifyingglass")
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            TextField(StickerCatalogueCopy.searchPrompt, text: $query)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .accessibilityIdentifier(StickerAccessibilityID.catalogueSearchField)
            if !query.isEmpty {
                Button { query = "" } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(.secondary)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(StickerCatalogueCopy.clearSearch)
            }
        }
        .padding(.horizontal, MeeshySpacing.md)
        .frame(minHeight: 44)
        .background(Color.primary.opacity(MeeshyOpacity.subtle), in: Capsule())
    }
}

private struct StickerCatalogueSectionTitle: View {
    let title: String

    var body: some View {
        Text(title.uppercased())
            .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .bold, design: .rounded))
            .tracking(0.6)
            .foregroundStyle(.secondary)
            .padding(.bottom, MeeshySpacing.sm)
            .accessibilityAddTraits(.isHeader)
    }
}

/// Les séries, puis les humeurs : deux rangées de puces, une seule choisie par rangée. « Tout » et « Toutes les
/// humeurs » lèvent le tri.
private struct StickerCatalogueFilters: View {
    let source: StickerCatalogueSource
    let filter: StickerCatalogueListing.Filter
    let onChange: (StickerCatalogueListing.Filter) -> Void

    private static let all = ""

    private var packChips: [MeeshyChip<String>] {
        let every = MeeshyChip<String>(id: Self.all, title: StickerCatalogueCopy.allPacks)
        let packs = source.packs.map { pack in
            MeeshyChip<String>(id: pack.slug, title: StickerCatalogueCopy.packTitle(pack, in: source))
        }
        return [every] + packs
    }

    private var moodChips: [MeeshyChip<String>] {
        let every = MeeshyChip<String>(id: Self.all, title: StickerCatalogueCopy.allMoods)
        let moods = source.moods.map { mood in
            MeeshyChip<String>(id: mood, title: source.moodLabel(mood))
        }
        return [every] + moods
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            MeeshyChipRow(
                packChips,
                selection: [filter.pack ?? Self.all],
                label: StickerCatalogueCopy.packs,
                surface: .theme,
                size: .compact,
                onChange: { _, tapped in choose(pack: tapped) }
            )
            MeeshyChipRow(
                moodChips,
                selection: [filter.mood ?? Self.all],
                label: StickerCatalogueCopy.moods,
                surface: .theme,
                size: .compact,
                onChange: { _, tapped in choose(mood: tapped) }
            )
        }
    }

    private func choose(pack: String) {
        onChange(StickerCatalogueListing.Filter(pack: pack == Self.all ? nil : pack, mood: filter.mood))
    }

    private func choose(mood: String) {
        onChange(StickerCatalogueListing.Filter(pack: filter.pack, mood: mood == Self.all ? nil : mood))
    }
}

/// **Une case du catalogue** : le film du sticker, sur toute la case, sans fond ni marge (#22882). Tant que le film
/// n'est pas là, son emoji tient la place ; sous « Réduire les animations », le film se tient à son image de repos.
/// Une moitié de sticker à deux porte un signe discret dans son coin.
private struct StickerCatalogueCell: View {
    let entry: StickerCatalogueEntry
    let title: String
    let side: CGFloat
    let isPreparing: Bool
    let onPick: () -> Void

    static let placeholderEmojiSize: CGFloat = 40

    var body: some View {
        Button(action: onPick) {
            CatalogueStickerArtwork(templateId: entry.templateId, side: side, animates: true, holdsFilmAtRest: true) {
                Text(entry.emoji ?? "")
                    .font(MeeshyFont.relative(StickerCatalogueCell.placeholderEmojiSize))
                    .minimumScaleFactor(0.5)
                    .opacity(MeeshyOpacity.medium)
            }
            .opacity(isPreparing ? MeeshyOpacity.medium : 1)
            .overlay(alignment: .topTrailing) { pairSign }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityValue(playsInPair ? StickerCatalogueCopy.playsInPair : "")
        .accessibilityIdentifier(StickerAccessibilityID.catalogue(entry.id))
        .stickerFavoriteMenu(.catalogue(templateId: entry.templateId))
    }

    private var playsInPair: Bool { StickerCatalogueListing.playsInPair(entry) }

    /// Le signe discret d'une moitié : elle se joue à deux (`docs/product/stickers-a-deux.md`).
    @ViewBuilder
    private var pairSign: some View {
        if playsInPair {
            StickerPairSign()
        }
    }
}

/// **Un Mee que la recherche a trouvé (#22958)** : redessiné par le moteur Mee, sur toute la case, comme dans son
/// onglet. Son titre est celui du catalogue, dans la langue du lecteur.
private struct StickerCatalogueMeeCell: View {
    let sticker: MeeSticker
    let title: String
    let side: CGFloat
    let onPick: () -> Void

    var body: some View {
        Button(action: onPick) {
            MeeStickerFilmView(sticker: sticker, side: side, pixelCap: StickerSheetGrid.stillPixelCap(cellSide: side))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityIdentifier(StickerAccessibilityID.mee(sticker.id))
        .stickerFavoriteMenu(.mee(sticker))
    }
}

/// Le squelette de la toute première ouverture : des cases vides, à la place de celles qui viennent.
private struct StickerCatalogueSkeleton: View {
    let grid: StickerSheetGridLayout

    private static let rows = 4

    var body: some View {
        VStack(spacing: 0) {
            ForEach(0..<Self.rows, id: \.self) { _ in
                HStack(spacing: 0) {
                    ForEach(0..<grid.columns, id: \.self) { _ in
                        MeeshySkeleton(shape: .card(aspect: 1, radius: Double(MeeshyRadius.lg)))
                            .padding(MeeshySpacing.xs)
                            .frame(width: grid.cellSide, height: grid.cellSide)
                    }
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(StickerCatalogueCopy.loading)
    }
}

// MARK: - Les mots de la page

/// Les mots de la page, ceux du web (`stickerPacks.catalogue.*`), dans les sept langues du catalogue de l'app.
enum StickerCatalogueCopy {
    static var searchPrompt: String {
        String(localized: "sticker.catalogue.search.prompt",
               defaultValue: "Chercher un sticker : un mot, une humeur", bundle: .main)
    }
    static var clearSearch: String {
        String(localized: "sticker.catalogue.search.clear", defaultValue: "Effacer la recherche", bundle: .main)
    }
    static var loading: String {
        String(localized: "sticker.catalogue.loading", defaultValue: "Chargement du catalogue…", bundle: .main)
    }
    static var loadError: String {
        String(localized: "sticker.catalogue.error", defaultValue: "Le catalogue n’a pas pu être chargé", bundle: .main)
    }
    static var retry: String {
        String(localized: "sticker.catalogue.retry", defaultValue: "Réessayer", bundle: .main)
    }
    static var unavailable: String {
        String(localized: "sticker.catalogue.unavailable",
               defaultValue: "Ce sticker n’a pas pu être préparé, réessayez", bundle: .main)
    }
    static var complements: String {
        String(localized: "sticker.catalogue.section.complements", defaultValue: "Pour compléter", bundle: .main)
    }
    static var suggested: String {
        String(localized: "sticker.catalogue.section.suggested", defaultValue: "Pour votre message", bundle: .main)
    }
    static var packs: String {
        String(localized: "sticker.catalogue.section.packs", defaultValue: "Séries", bundle: .main)
    }
    static var moods: String {
        String(localized: "sticker.catalogue.section.moods", defaultValue: "Humeurs", bundle: .main)
    }
    static var allPacks: String {
        String(localized: "sticker.catalogue.filter.all", defaultValue: "Tout", bundle: .main)
    }
    static var allMoods: String {
        String(localized: "sticker.catalogue.filter.allMoods", defaultValue: "Toutes les humeurs", bundle: .main)
    }
    static var preview: String {
        String(localized: "sticker.catalogue.stage.preview", defaultValue: "aperçu", bundle: .main)
    }
    static var archive: String {
        String(localized: "sticker.catalogue.stage.archive", defaultValue: "archives", bundle: .main)
    }
    static var playsInPair: String {
        String(localized: "sticker.catalogue.duo.sign", defaultValue: "Se complète à deux", bundle: .main)
    }
    static var noResult: String {
        String(localized: "sticker.catalogue.noResult",
               defaultValue: "Aucun sticker ne répond à cette recherche", bundle: .main)
    }
    static var emptySelection: String {
        String(localized: "sticker.catalogue.emptySelection", defaultValue: "Aucun sticker pour ce choix", bundle: .main)
    }

    /// Le nom d'une série dans la langue du lecteur, suivi de son état quand elle n'est pas validée : un aperçu
    /// attend encore sa décision, les archives gardent les premiers tours.
    static func packTitle(_ pack: StickerCataloguePack, in source: StickerCatalogueSource) -> String {
        let name = source.packName(pack.slug)
        switch pack.stage {
        case .stable: return name
        case .preview: return "\(name) · \(preview)"
        case .archive: return "\(name) · \(archive)"
        }
    }
}
