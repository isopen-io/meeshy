import SwiftUI
import Photos
import os

/// Ce que la Galerie lit de la pellicule pour ses puces et sa poignée,
/// isolé pour être mesurable. Synchrone : appelé hors du fil principal.
nonisolated protocol ComposerGalleryReading: Sendable {
    func albums() -> [ComposerGalleryAlbum]
    /// Les dates des médias d'une portée, dans l'ordre de la grille.
    func dates(in scope: RecentMediaScope) -> [Date?]
}

nonisolated struct PhotoKitGalleryReader: ComposerGalleryReading {
    /// Les albums de l'utilisateur (appareil, iCloud, partagés), puis les
    /// collections du système qui ne doublent pas une puce fixe.
    private static let smartAlbums: [PHAssetCollectionSubtype] = [.smartAlbumScreenshots, .smartAlbumSelfPortraits, .smartAlbumPanoramas]

    func albums() -> [ComposerGalleryAlbum] {
        var collections: [PHAssetCollection] = []
        PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: nil)
            .enumerateObjects { album, _, _ in collections.append(album) }
        Self.smartAlbums.forEach { subtype in
            PHAssetCollection.fetchAssetCollections(with: .smartAlbum, subtype: subtype, options: nil)
                .enumerateObjects { album, _, _ in collections.append(album) }
        }
        let media = PHFetchOptions()
        media.predicate = RecentMediaFilter.all.predicate
        return collections.map { album in
            ComposerGalleryAlbum(id: album.localIdentifier, title: album.localizedTitle,
                                 count: PHAsset.fetchAssets(in: album, options: media).count)
        }
    }

    func dates(in scope: RecentMediaScope) -> [Date?] {
        PhotoKitRecentMediaHeadFetcher.assets(in: scope, limit: nil).map(\.creationDate)
    }
}

/// **L'index de la Galerie** (écran P2, #22445) : ses collections réunies par
/// nom et les repères par mois de la portée montrée. Lu hors du fil principal
/// (#22104), jamais avant l'accès aux photos (aucun prompt sans geste), et
/// publié seulement quand il change : la barre qui le tient ne se réévalue pas
/// pour une valeur égale.
@MainActor
final class ComposerGalleryIndex: ObservableObject {
    @Published private(set) var collections: [ComposerGalleryCollection] = []
    @Published private(set) var marks: [ComposerGalleryMark] = []
    /// Le nombre de médias de la portée lue ; `nil` avant la première lecture.
    @Published private(set) var total: Int?
    /// La portée que `marks` et `total` décrivent.
    private(set) var loadedScope: RecentMediaScope?

    private let reader: any ComposerGalleryReading
    private let isAuthorized: () -> Bool
    private let calendar: Calendar
    private let locale: Locale
    private var reading: Task<Void, Never>?

    init(reader: any ComposerGalleryReading = PhotoKitGalleryReader(),
         isAuthorized: @escaping () -> Bool = {
             let status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
             return status == .authorized || status == .limited
         },
         calendar: Calendar = .current, locale: Locale = .current) {
        self.reader = reader
        self.isAuthorized = isAuthorized
        self.calendar = calendar
        self.locale = locale
    }

    nonisolated deinit {}

    /// Relit les collections et les repères de `scope` ; une lecture en vol
    /// pour une autre portée est abandonnée.
    func load(_ scope: RecentMediaScope) {
        guard isAuthorized() else { return }
        reading?.cancel()
        let reader = self.reader
        let calendar = self.calendar
        let locale = self.locale
        reading = Task(priority: .userInitiated) { [weak self] in
            let read = await Self.read(reader, scope: scope)
            guard !Task.isCancelled, let self else { return }
            self.apply(collections: ComposerGalleryCollection.merge(read.albums),
                       marks: ComposerGalleryDateMarks.marks(dates: read.dates, calendar: calendar, locale: locale),
                       total: read.dates.count, scope: scope)
        }
    }

    @concurrent
    nonisolated private static func read(_ reader: any ComposerGalleryReading,
                                         scope: RecentMediaScope) async -> (albums: [ComposerGalleryAlbum], dates: [Date?]) {
        let interval = RecentMediaStripModel.signposter.beginInterval("Gallery.index")
        defer { RecentMediaStripModel.signposter.endInterval("Gallery.index", interval) }
        return (reader.albums(), reader.dates(in: scope))
    }

    private func apply(collections: [ComposerGalleryCollection], marks: [ComposerGalleryMark], total: Int,
                       scope: RecentMediaScope) {
        loadedScope = scope
        if collections != self.collections { self.collections = collections }
        if marks != self.marks { self.marks = marks }
        if total != self.total { self.total = total }
    }
}

/// **Ce que la barre branche sur la Galerie** : les collections en puces après
/// les fixes, la collection choisie, et les repères de la poignée.
struct ComposerGalleryWiring {
    var collections: [ComposerGalleryCollection] = []
    var collection: ComposerGalleryCollection?
    var onCollection: (ComposerGalleryCollection?) -> Void = { _ in }
    var marks: [ComposerGalleryMark] = []
    var currentMark: String?
    var onMark: (ComposerGalleryMark) -> Void = { _ in }
    /// Le nombre de médias de la collection choisie, pour sa carte.
    var total: Int?
}

extension ComposerGalleryWiring {
    /// **Ce que la barre branche** : l'index lu, et le choix gardé dans la
    /// sélection du panneau. Changer de collection repart du haut ; tirer un
    /// repère demande un saut, rejoué même pour le même mois.
    @MainActor
    static func bar(index: ComposerGalleryIndex, selection: Binding<ComposerDrawerSelection>) -> ComposerGalleryWiring {
        let chosen = selection.wrappedValue.galleryCollection
        return ComposerGalleryWiring(
            collections: index.collections,
            collection: chosen,
            onCollection: { collection in
                selection.wrappedValue.galleryCollection = collection
                selection.wrappedValue.galleryMark = nil
                selection.wrappedValue.galleryJump = nil
            },
            marks: index.marks,
            currentMark: selection.wrappedValue.galleryMark,
            onMark: { mark in
                let token = (selection.wrappedValue.galleryJump?.token ?? 0) + 1
                selection.wrappedValue.galleryMark = mark.id
                selection.wrappedValue.galleryJump = RecentMediaJump(index: mark.index, token: token)
            },
            total: chosen.flatMap { index.loadedScope == .collection($0) ? index.total : nil }
        )
    }
}

/// Observe l'index de la Galerie sous la barre : une lecture qui aboutit ne
/// réévalue que le panneau, jamais la barre entière.
struct ComposerGalleryObserving<Content: View>: View {
    @ObservedObject var index: ComposerGalleryIndex
    @ViewBuilder let content: (ComposerGalleryIndex) -> Content

    var body: some View { content(index) }
}

extension ComposerDrawerSelection {
    /// Une puce fixe de la grille : la collection et le dernier saut tombent.
    mutating func chooseMediaFilter(_ filter: RecentMediaFilter) {
        mediaFilter = filter
        galleryCollection = nil
        galleryMark = nil
        galleryJump = nil
    }

    /// Ce que la grille montre : la puce fixe de la graine ou du doigt, ou la
    /// collection de la Galerie. Seule la Galerie de la conversation (hôte qui
    /// sert ses pages en ligne) lit collections et repères.
    func gridScope(seed: ComposerAddPanelSeed) -> RecentMediaScope {
        .of(filter: seed.mediaFilter(chosen: mediaFilter), collection: galleryCollection)
    }
}

/// Relit l'index de la Galerie à chaque portée montrée, quand l'hôte la sert.
struct ComposerGalleryLoading: ViewModifier {
    let index: ComposerGalleryIndex
    let scope: RecentMediaScope
    let serves: Bool

    init(index: ComposerGalleryIndex, selection: ComposerDrawerSelection, seed: ComposerAddPanelSeed, serves: Bool) {
        self.index = index
        self.scope = selection.gridScope(seed: seed)
        self.serves = serves
    }

    func body(content: Content) -> some View {
        content.task(id: scope) { if serves { index.load(scope) } }
    }
}
