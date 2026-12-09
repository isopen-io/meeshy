import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La page Stickers du panneau** (écran 11) : les sections de
/// `ComposerStickerShelf` en rangées de quatre stickers qui se touchent, sans
/// fond de case (#22882), le sticker de la barre encadré de l'accent. Les filtres sont ceux du panneau (en haut) : en
/// choisir un amène sa section en tête. Une case est un Mee ou un sticker du catalogue Meeshy (#22939) ;
/// l'appui long l'épingle aux favoris, comme dans la feuille.
struct ComposerStickerShelfPage: View {
    let sections: [ComposerStickerShelf.Section]
    let filter: ComposerStickerShelf.Filter
    let highlighted: String?
    let destination: StickerSheetDestination
    let accent: Color
    var stills: any StickerCatalogueStillProviding = StickerCatalogueFilmStills()

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// La moitié de sticker à deux qu'une autre personne a laissée ouverte : un récent qui la complète part
    /// en réponse à elle, comme depuis la page du catalogue.
    @Environment(\.stickerCatalogueContext) private var catalogueContext
    @State private var preparing: String? = nil

    var body: some View {
        shelf
    }

    private var shelf: some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: false) {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(sections) { section in
                        ComposerStickerShelfHeader(section: section)
                            .id(section.id)
                        ForEach(rows(of: section), id: \.self) { row in
                            ComposerStickerShelfRow(items: row, highlighted: highlighted, preparing: preparing,
                                                    accent: accent, onPick: pick)
                        }
                    }
                }
                .padding(.horizontal, MeeshySpacing.md)
                .padding(.bottom, MeeshySpacing.lg)
            }
            .onAppear { proxy.scrollTo(filter.key, anchor: .top) }
            .adaptiveOnChange(of: filter) { _, wanted in
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) { proxy.scrollTo(wanted.key, anchor: .top) }
            }
        }
    }

    private func rows(of section: ComposerStickerShelf.Section) -> [[ComposerStickerShelf.Item]] {
        stride(from: 0, to: section.items.count, by: ComposerStickerShelf.columns).map {
            Array(section.items[$0..<min($0 + ComposerStickerShelf.columns, section.items.count)])
        }
    }

    private func pick(_ item: ComposerStickerShelf.Item) {
        switch item {
        case .mee(let sticker):
            HapticFeedback.medium()
            StickerUsageStore.shared.noteUse(item.usage)
            destination.onChoice(.mee(sticker))
        case .catalogue(let entry, _):
            send(entry, noting: item.usage)
        }
    }

    /// Un sticker du catalogue part avec l'image de repos de son film, rendue au toucher : le film est déjà
    /// sur l'appareil, la case le joue.
    private func send(_ entry: StickerCatalogueEntry, noting usage: StickerUsageEntry) {
        guard preparing == nil else { return }
        preparing = entry.templateId
        HapticFeedback.medium()
        let invitation = catalogueContext?.invitation()
        Task {
            let image = await stills.image(of: entry)
            preparing = nil
            guard let image else {
                FeedbackToastManager.shared.showError(StickerCatalogueCopy.unavailable)
                return
            }
            StickerUsageStore.shared.noteUse(usage)
            destination.onChoice(.catalogue(StickerCataloguePick(
                entry: entry,
                image: image,
                completes: StickerCataloguePick.completedMessage(by: entry, invitation: invitation)
            )))
        }
    }
}

/// Le titre d'une section, en petites capitales comme la planche.
private struct ComposerStickerShelfHeader: View {
    let section: ComposerStickerShelf.Section

    var body: some View {
        Text(ComposerStickerShelfCopy.header(section))
            .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
            .textCase(.uppercase)
            .foregroundStyle(.secondary)
            .padding(.top, MeeshySpacing.lg)
            .padding(.bottom, MeeshySpacing.sm)
            .accessibilityAddTraits(.isHeader)
    }
}

/// Une rangée de quatre places qui se touchent, même incomplète : la dernière case reste dans sa colonne.
private struct ComposerStickerShelfRow: View {
    let items: [ComposerStickerShelf.Item]
    let highlighted: String?
    let preparing: String?
    let accent: Color
    let onPick: (ComposerStickerShelf.Item) -> Void

    var body: some View {
        HStack(spacing: 0) {
            ForEach(items) { item in
                Button { onPick(item) } label: {
                    ComposerStickerShelfArtwork(item: item, highlighted: item.id == highlighted, accent: accent)
                        .aspectRatio(1, contentMode: .fit)
                        .opacity(item.id == preparing ? MeeshyOpacity.medium : 1)
                }
                .buttonStyle(MeeshyGlassPressStyle())
                .accessibilityLabel(ComposerStickerShelfCopy.label(item))
                .accessibilityAddTraits(item.id == highlighted ? .isSelected : [])
                .stickerFavoriteMenu(item.usage)
            }
            ForEach(items.count..<ComposerStickerShelf.columns, id: \.self) { _ in
                Color.clear.frame(maxWidth: .infinity)
            }
        }
    }
}

/// Le dessin d'une case : le film du Mee, ou celui du sticker du catalogue.
private struct ComposerStickerShelfArtwork: View {
    let item: ComposerStickerShelf.Item
    let highlighted: Bool
    let accent: Color

    var body: some View {
        switch item {
        case .mee(let sticker):
            ComposerStickerCell(sticker: sticker, highlighted: highlighted, accent: accent, animates: true)
        case .catalogue(let entry, _):
            ComposerCatalogueStickerCell(entry: entry)
        }
    }
}

/// **La case d'un sticker du catalogue** : son film sur toute la case, sans fond (#22882). Tant que le film
/// n'est pas là, son emoji tient la place ; sous « Réduire les animations », le film se tient à son image de
/// repos.
struct ComposerCatalogueStickerCell: View {
    let entry: StickerCatalogueEntry

    static let placeholderEmojiSize: CGFloat = 32

    var body: some View {
        GeometryReader { proxy in
            let side = min(proxy.size.width, proxy.size.height)
            CatalogueStickerArtwork(templateId: entry.templateId, side: side, animates: true, holdsFilmAtRest: true) {
                Text(entry.emoji ?? "")
                    .font(MeeshyFont.relative(Self.placeholderEmojiSize))
                    .minimumScaleFactor(0.5)
                    .opacity(MeeshyOpacity.medium)
            }
            .frame(width: proxy.size.width, height: proxy.size.height)
        }
        .contentShape(Rectangle())
    }
}

/// **La case d'un sticker** : le sticker la remplit, sans fond (#22882 : dans
/// une liste, rien ne sépare deux stickers), et la bordure d'accent l'entoure
/// quand il est le sticker suggéré par le texte.
struct ComposerStickerCell: View {
    let sticker: MeeSticker
    let highlighted: Bool
    let accent: Color
    var animates = false

    static let shape = RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous)
    static let borderWidth: CGFloat = 2

    var body: some View {
        GeometryReader { proxy in
            let side = min(proxy.size.width, proxy.size.height)
            MeeStickerFilmView(sticker: sticker, side: side, animates: animates,
                               pixelCap: StickerSheetGrid.stillPixelCap(cellSide: side))
                .frame(width: proxy.size.width, height: proxy.size.height)
        }
        .overlay {
            if highlighted { Self.shape.strokeBorder(accent, lineWidth: Self.borderWidth) }
        }
        .contentShape(Rectangle())
    }
}

enum ComposerStickerShelfCopy {
    static func title(_ filter: ComposerStickerShelf.Filter) -> String {
        switch filter {
        case .suggested: String(localized: "composer.stickerShelf.suggested", defaultValue: "Suggérés", bundle: .main)
        case .recents: String(localized: "composer.stickerShelf.recents", defaultValue: "Récents", bundle: .main)
        case .favorites: String(localized: "composer.stickerShelf.favorites", defaultValue: "Favoris", bundle: .main)
        case .all: String(localized: "composer.stickerShelf.all", defaultValue: "Tous", bundle: .main)
        case .intent(let intent): intentTitle(intent)
        }
    }

    static func header(_ section: ComposerStickerShelf.Section) -> String {
        guard section.filter == .suggested, let word = section.word else { return title(section.filter) }
        return String(format: String(localized: "composer.stickerShelf.suggestedFor", defaultValue: "Suggérés pour « %@ »",
                                     bundle: .main), word)
    }

    /// Ce que le lecteur d'écran dit d'une case : l'emoji du Mee, le titre du sticker du catalogue.
    static func label(_ item: ComposerStickerShelf.Item) -> String {
        switch item {
        case .mee(let sticker): sticker.emoji
        case .catalogue(_, let title): title
        }
    }

    static var filtersLabel: String {
        String(localized: "composer.stickerShelf.filters", defaultValue: "Filtres des stickers", bundle: .main)
    }

    static var marksLabel: String {
        String(localized: "composer.stickerShelf.marks", defaultValue: "Sections des stickers", bundle: .main)
    }

    private static func intentTitle(_ intent: MeeSticker.Intent) -> String {
        switch intent {
        case .bonjour: String(localized: "composer.stickerShelf.intent.bonjour", defaultValue: "Bonjour", bundle: .main)
        case .amour: String(localized: "composer.stickerShelf.intent.amour", defaultValue: "Amour", bundle: .main)
        case .fete: String(localized: "composer.stickerShelf.intent.fete", defaultValue: "Fête", bundle: .main)
        case .soutien: String(localized: "composer.stickerShelf.intent.soutien", defaultValue: "Soutien", bundle: .main)
        case .rale: String(localized: "composer.stickerShelf.intent.rale", defaultValue: "Râler", bundle: .main)
        case .coupDeMou: String(localized: "composer.stickerShelf.intent.coupDeMou", defaultValue: "Coup de mou", bundle: .main)
        case .surprise: String(localized: "composer.stickerShelf.intent.surprise", defaultValue: "Surprise", bundle: .main)
        case .quotidien: String(localized: "composer.stickerShelf.intent.quotidien", defaultValue: "Quotidien", bundle: .main)
        case .humourNoir: String(localized: "composer.stickerShelf.intent.humourNoir", defaultValue: "Humour noir", bundle: .main)
        }
    }
}

/// **Ce que la barre remet à l'onglet Stickers** : la lecture du texte et le
/// sticker de la barre en entrée ; les sections, le filtre servi, les puces
/// et les repères du panneau en sortie, calculés une fois par passe.
struct ComposerStickerDrawerState {
    let pick: ComposerStickerSuggestion.Pick?
    let sections: [ComposerStickerShelf.Section]
    let filter: ComposerStickerShelf.Filter
    let choose: (ComposerStickerShelf.Filter?) -> Void
    private let reading: ComposerTextReading
    private let chosen: ComposerStickerShelf.Filter?
    private let usage: StickerUsageStore

    init(reading: ComposerTextReading, pick: ComposerStickerSuggestion.Pick?, chosen: ComposerStickerShelf.Filter?,
         usage: StickerUsageStore = .shared, catalogue: StickerCatalogueSource? = nil,
         choose: @escaping (ComposerStickerShelf.Filter?) -> Void) {
        self.pick = pick
        self.reading = reading
        self.chosen = chosen
        self.usage = usage
        sections = ComposerStickerShelf.sections(reading: reading, recents: usage.recents, favorites: usage.favorites,
                                                 catalog: MeeStickerCatalog.all, intentOrder: ComposerStickerShelf.intentOrder,
                                                 catalogue: catalogue)
        filter = chosen ?? ComposerStickerShelf.opening(for: pick, sections: sections)
        self.choose = choose
    }

    /// Le même état, relu à l'instant où le panneau se dessine : ses sections servent le catalogue Meeshy une
    /// fois lu (#22939), et les récents et favoris tels que la palette les tient maintenant. La barre n'attend
    /// pas après le catalogue.
    func serving(_ catalogue: StickerCatalogueSource?) -> ComposerStickerDrawerState {
        ComposerStickerDrawerState(reading: reading, pick: pick, chosen: chosen, usage: usage,
                                   catalogue: catalogue, choose: choose)
    }

    /// Le sticker encadré dans la grille : celui que le texte a appelé.
    var highlighted: String? { pick.flatMap { $0.fromText ? $0.sticker.id : nil } }

    var filters: MeeshyAddPanelFilters {
        MeeshyAddPanelFilters(
            chips: ComposerStickerShelf.filters(sections).map { MeeshyChip(id: $0.key, title: ComposerStickerShelfCopy.title($0)) },
            selection: [filter.key],
            label: ComposerStickerShelfCopy.filtersLabel
        ) { [choose] _, tapped in choose(ComposerStickerShelf.Filter(key: tapped)) }
    }

    /// La poignée de défilement rapide nomme la section ; sous « Tous », la feuille a la sienne.
    var marks: MeeshyAddPanelMarks? {
        guard filter != .all else { return nil }
        return MeeshyAddPanelMarks(
            marks: sections.map { MeeshyAddPanelMark(id: $0.id, label: ComposerStickerShelfCopy.title($0.filter)) },
            current: filter.key, label: ComposerStickerShelfCopy.marksLabel
        ) { [choose] mark in choose(ComposerStickerShelf.Filter(key: mark.id)) }
    }
}

/// **Ce que le panneau garde de son ouverture** : l'onglet (que le panneau
/// tient à jour) et le filtre de Stickers (`nil` : celui qu'appelle le sticker
/// de la barre). (+) ouvre sur le premier onglet servi ; le sticker, sur Stickers.
struct ComposerDrawerSelection: Equatable {
    var tab: ComposerDrawerTab?
    var stickerFilter: ComposerStickerShelf.Filter?
    /// Le filtre de la grille des médias touché ; `nil` : celui de la graine.
    var mediaFilter: RecentMediaFilter?
    /// La collection de la Galerie choisie (#22445) ; elle l'emporte sur `mediaFilter`.
    var galleryCollection: ComposerGalleryCollection?
    /// Le dernier repère tiré sur la poignée de la Galerie, et son saut.
    var galleryMark: String?
    var galleryJump: RecentMediaJump?
    /// La section de Récents que sa puce montre seule ; `nil` : toutes.
    var recentsSector: ComposerRecentsSector?
    /// Le filtre de l'onglet Fichiers (#22447).
    var filesFilter: ComposerFilesFilter = .recents
    /// La puce de l'onglet Meeshy (#22448).
    var meeshyFilter: MeeshySpaceFilter = .scenes
    /// La puce de l'onglet Contact (#22494) ; `nil` : la première servie.
    var contactsFilter: ComposerContactsFilter?
    /// La puce de l'onglet Emoji (#22112) ; `nil` : Récents s'il y en a, sinon la première catégorie.
    var emojiFilter: ComposerEmojiShelf.Filter?
    /// Ce que Récents a lu à l'ouverture du panneau : l'ordre de ses sections
    /// ne bouge pas tant que le panneau reste ouvert.
    var recents = ComposerRecentsSnapshot()

    /// Le sticker de la barre ouvre Stickers ; un panneau déjà ouvert garde ce qu'il a lu.
    static func stickers(keeping current: ComposerDrawerSelection) -> ComposerDrawerSelection {
        ComposerDrawerSelection(tab: .stickers, stickerFilter: nil, recents: current.recents)
    }
}
