import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La page Stickers du panneau** (écran 11) : les sections de
/// `ComposerStickerShelf` en rangées de quatre cases crème, le sticker de la
/// barre encadré de l'accent. Les filtres sont ceux du panneau (en haut) :
/// en choisir un amène sa section en tête.
struct ComposerStickerShelfPage: View {
    let sections: [ComposerStickerShelf.Section]
    let filter: ComposerStickerShelf.Filter
    let highlighted: String?
    let destination: StickerSheetDestination
    let accent: Color
    let isDark: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        shelf
    }

    private var shelf: some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: false) {
                LazyVStack(alignment: .leading, spacing: MeeshySpacing.sm) {
                    ForEach(sections) { section in
                        ComposerStickerShelfHeader(section: section)
                            .id(section.id)
                        ForEach(rows(of: section), id: \.self) { row in
                            ComposerStickerShelfRow(stickers: row, highlighted: highlighted, accent: accent,
                                                    isDark: isDark, onPick: pick)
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

    private func rows(of section: ComposerStickerShelf.Section) -> [[MeeSticker]] {
        stride(from: 0, to: section.stickers.count, by: ComposerStickerShelf.columns).map {
            Array(section.stickers[$0..<min($0 + ComposerStickerShelf.columns, section.stickers.count)])
        }
    }

    private func pick(_ sticker: MeeSticker) {
        HapticFeedback.medium()
        StickerUsageStore.shared.noteUse(.mee(sticker))
        destination.onChoice(.mee(sticker))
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
            .padding(.top, MeeshySpacing.sm)
            .accessibilityAddTraits(.isHeader)
    }
}

/// Une rangée de quatre places, même incomplète : la dernière case reste dans sa colonne.
private struct ComposerStickerShelfRow: View {
    let stickers: [MeeSticker]
    let highlighted: String?
    let accent: Color
    let isDark: Bool
    let onPick: (MeeSticker) -> Void

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            ForEach(stickers) { sticker in
                Button { onPick(sticker) } label: {
                    ComposerStickerCell(sticker: sticker, highlighted: sticker.id == highlighted, accent: accent,
                                        isDark: isDark, animates: true)
                        .aspectRatio(1, contentMode: .fit)
                }
                .buttonStyle(MeeshyGlassPressStyle())
                .accessibilityLabel(sticker.emoji)
                .accessibilityAddTraits(sticker.id == highlighted ? .isSelected : [])
            }
            ForEach(stickers.count..<ComposerStickerShelf.columns, id: \.self) { _ in
                Color.clear.frame(maxWidth: .infinity)
            }
        }
    }
}

/// **La case d'un sticker** : un carré crème plein, le sticker qui le
/// remplit, et la bordure d'accent quand il est le sticker suggéré par le
/// texte (écrans 1, 2, 9 et 11 de la planche).
struct ComposerStickerCell: View {
    let sticker: MeeSticker
    let highlighted: Bool
    let accent: Color
    let isDark: Bool
    var animates = false
    /// La part de la case que le sticker occupe : la case de la barre est petite, il la remplit.
    var fill: CGFloat = 0.82

    static let shape = RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous)
    static let borderWidth: CGFloat = 2

    var body: some View {
        GeometryReader { proxy in
            let side = min(proxy.size.width, proxy.size.height)
            MeeStickerFilmView(sticker: sticker, side: side * fill, animates: animates,
                               pixelCap: MeeStickerFilmView.gridPixelCap)
                .frame(width: proxy.size.width, height: proxy.size.height)
        }
        .background(Self.cream(isDark: isDark), in: Self.shape)
        .clipShape(Self.shape)
        .overlay {
            if highlighted { Self.shape.strokeBorder(accent, lineWidth: Self.borderWidth) }
        }
        .contentShape(Self.shape)
    }

    /// Le crème de la planche (#FFF7E6), tiré de l'ambre du kit ; plus dense en sombre.
    static func cream(isDark: Bool) -> Color {
        MeeshyColors.amber500.opacity(isDark ? 0.18 : 0.10)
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

    init(reading: ComposerTextReading, pick: ComposerStickerSuggestion.Pick?, chosen: ComposerStickerShelf.Filter?,
         usage: StickerUsageStore = .shared, choose: @escaping (ComposerStickerShelf.Filter?) -> Void) {
        self.pick = pick
        sections = ComposerStickerShelf.sections(reading: reading, recents: usage.recents, favorites: usage.favorites,
                                                 catalog: MeeStickerCatalog.all, intentOrder: ComposerStickerShelf.intentOrder)
        filter = chosen ?? ComposerStickerShelf.opening(for: pick, sections: sections)
        self.choose = choose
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
