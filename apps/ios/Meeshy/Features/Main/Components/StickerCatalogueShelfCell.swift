import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Le catalogue Meeshy servi à la vue Stickers à plat (#22810, #23116)

extension StickerCatalogueShelf {
    /// **Le catalogue tel que ce binaire l'offre**, remis à la vue du SDK : ses stickers, ses humeurs dans la
    /// langue du lecteur, sa recherche par le sens, et la case de l'app (`StickerCatalogueCell`), qui prépare
    /// l'image et l'envoie — effacée par l'hôte, au site unique où il efface ses pages.
    static func serving(_ source: StickerCatalogueSource, completing: [String],
                        cell: @escaping (StickerCatalogueEntry, CGFloat) -> AnyView,
                        instantCell: ((StickerCatalogueInstantCell) -> AnyView)? = nil) -> StickerCatalogueShelf {
        StickerCatalogueShelf(
            entries: source.offered,
            moodOrder: source.moods,
            completing: completing,
            moodTitle: { source.moodLabel($0) },
            search: { source.hits(for: $0) },
            cell: cell,
            instants: source.instants,
            instantCell: instantCell,
            elsewhere: { source.elsewhere(for: $0) }
        )
    }
}

extension StickerCatalogueSource {
    static let searchLimit = 240

    /// Les cases de la vue que la requête appelle, par mot, humeur et sens, dans la langue du lecteur : les
    /// stickers offerts et les Mee que ce binaire redessine (#22958). Tout se lit sur l'appareil : aucun texte
    /// ne part au serveur.
    func hits(for query: String) -> Set<String> {
        let wanted = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !wanted.isEmpty else { return [] }
        return Set(found(wanted).compactMap(shelfId(of:)))
    }

    /// Sous une vitrine, la recherche ne lit que les packs installés (#23737) : ceux à ajouter ne prennent pas les
    /// places de la limite, `elsewhere(for:)` les sert à part. Les Mee que ce binaire redessine n'ont rien à installer.
    private func found(_ wanted: String) -> [StickerCatalogueEntry] {
        guard let reach else {
            return index.search(wanted, options: StickerQueryOptions(limit: Self.searchLimit)).map(\.entry)
        }
        let owned = reach.installed.union(index.entries.lazy.filter { mee[$0.id] != nil }.map(\.pack))
        return index.search(wanted, options: StickerQueryOptions(limit: Self.searchLimit, packs: owned)).map(\.entry)
    }

    private func shelfId(of entry: StickerCatalogueEntry) -> String? {
        if offeredIds.contains(entry.id) { return StickerShelfItem.catalogue(entry).id }
        return mee[entry.id].map { StickerShelfItem.mee($0).id }
    }
}

/// **Une case du catalogue** : le film du sticker, sur toute la case, sans fond ni marge (#22882). Tant que le film
/// n'est pas là, son image fixe tient la place (#23119), l'emoji seulement au tout premier passage ; sous « Réduire
/// les animations », le film se tient à son image de repos.
/// Une moitié de sticker à deux porte un signe discret dans son coin. Le toucher rend l'image de repos et l'envoie ;
/// l'appui long l'épingle aux favoris.
struct StickerCatalogueCell: View {
    let entry: StickerCatalogueEntry
    let title: String
    let side: CGFloat
    let onPick: (StickerCataloguePick) -> Void
    var stills: any StickerCatalogueStillProviding = StickerCatalogueFilmStills()

    static let placeholderEmojiSize: CGFloat = 40

    @State private var isPreparing = false

    /// Une moitié de sticker à deux : elle appelle sa complémentaire, et sa case le signale. Le sticker entier
    /// d'un duo n'est jamais offert, donc tout sticker offert qui déclare un duo en est une moitié.
    static func playsInPair(_ entry: StickerCatalogueEntry) -> Bool {
        guard let duo = entry.duo else { return false }
        return duo.role != .fusion
    }

    var body: some View {
        Button(action: pick) {
            CatalogueStickerArtwork(templateId: entry.templateId, side: side, animates: true, holdsFilmAtRest: true) {
                CatalogueStickerStill(templateId: entry.templateId, emoji: entry.emoji, emojiSize: Self.placeholderEmojiSize)
            }
            .opacity(isPreparing ? MeeshyOpacity.medium : 1)
            .overlay(alignment: .topTrailing) {
                if Self.playsInPair(entry) { StickerPairSign() }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityValue(Self.playsInPair(entry) ? StickerCatalogueCopy.playsInPair : "")
        .accessibilityIdentifier(StickerAccessibilityID.catalogue(entry.id))
        .stickerFavoriteMenu(.catalogue(templateId: entry.templateId))
    }

    /// Le sticker part avec l'image de repos de son film. Elle se rend au toucher : le film est déjà sur
    /// l'appareil, la case le joue.
    private func pick() {
        guard !isPreparing else { return }
        isPreparing = true
        HapticFeedback.light()
        Task {
            let image = await stills.image(of: entry)
            isPreparing = false
            guard let image else {
                FeedbackToastManager.shared.showError(StickerCatalogueCopy.unavailable)
                return
            }
            StickerUsageStore.shared.noteUse(.catalogue(templateId: entry.templateId))
            onPick(StickerCataloguePick(entry: entry, image: image))
        }
    }
}

/// **La case d'un Instant du catalogue** (#23591) : son film sans donnée et, par-dessus, ce que l'auteur a saisi
/// dans la bande, écrit dans le style du dessin — la vignette montre ce qui partira. Le toucher rend l'image qui
/// part, la donnée écrite dessus, et l'envoie avec ses emplacements.
struct StickerCatalogueInstantShelfCell: View {
    let cell: StickerCatalogueInstantCell
    let title: String
    let onPick: (StickerCataloguePick) -> Void
    var stills = CatalogueInstantStills()

    @State private var isPreparing = false

    var body: some View {
        Button(action: pick) {
            CatalogueInstantArtwork(templateId: cell.entry.templateId, slots: cell.slots, side: cell.side,
                                    animates: true, live: cell.live) {
                CatalogueStickerStill(templateId: cell.entry.templateId, emoji: cell.entry.emoji,
                                      emojiSize: StickerCatalogueCell.placeholderEmojiSize)
            }
            .opacity(isPreparing ? MeeshyOpacity.medium : 1)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityValue(cell.instant.spokenValues(cell.slots))
        .accessibilityIdentifier(StickerAccessibilityID.catalogue(cell.live == nil ? cell.entry.id : "live.\(cell.entry.id)"))
        .stickerFavoriteMenu(.catalogue(templateId: cell.entry.templateId))
    }

    private func pick() {
        guard !isPreparing else { return }
        isPreparing = true
        HapticFeedback.light()
        Task {
            let image = await stills.image(templateId: cell.entry.templateId, slots: cell.slots)
            isPreparing = false
            guard let image else {
                FeedbackToastManager.shared.showError(StickerCatalogueCopy.unavailable)
                return
            }
            StickerUsageStore.shared.noteUse(.catalogue(templateId: cell.entry.templateId))
            onPick(StickerCataloguePick(entry: cell.entry, image: image, slots: cell.slots))
        }
    }
}

/// Les mots du catalogue, ceux du web (`stickerPacks.catalogue.*`), dans les sept langues du catalogue de l'app.
enum StickerCatalogueCopy {
    static var unavailable: String {
        String(localized: "sticker.catalogue.unavailable",
               defaultValue: "Ce sticker n’a pas pu être préparé, réessayez", bundle: .main)
    }
    static var playsInPair: String {
        String(localized: "sticker.catalogue.duo.sign", defaultValue: "Se complète à deux", bundle: .main)
    }
}
