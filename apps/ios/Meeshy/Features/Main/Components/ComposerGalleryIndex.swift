import SwiftUI
import Photos
import os

/// Ce que la poignée sait d'une portée : son nombre de médias et les dates
/// d'un ÉCHANTILLON de rangs (`ComposerGallerySampling`), jamais de tous.
nonisolated struct ComposerGallerySurvey: Equatable, Sendable {
    let total: Int
    let dates: [Date?]
}

/// Ce que la Galerie lit de la pellicule pour ses puces et sa poignée,
/// isolé pour être mesurable. Synchrone : appelé hors du fil principal.
nonisolated protocol ComposerGalleryReading: Sendable {
    func albums() -> [ComposerGalleryAlbum]
    func survey(of scope: RecentMediaScope, budget: Int) -> ComposerGallerySurvey
}

nonisolated struct PhotoKitGalleryReader: ComposerGalleryReading {
    /// Les albums de l'utilisateur (appareil, iCloud, partagés), puis les
    /// collections du système qui ne doublent pas une puce fixe.
    private static let smartAlbums: [PHAssetCollectionSubtype] = [.smartAlbumScreenshots, .smartAlbumSelfPortraits, .smartAlbumPanoramas]
    /// En deçà, une collection réunie compte ses médias un à un (un même
    /// média peut être dans deux albums de même nom) ; au-delà, elle somme.
    static let exactCountCeiling = 2_000

    /// Le compte d'un album vient de PhotoKit sans lecture quand il le connaît
    /// (`estimatedAssetCount`) ; sinon une requête paresseuse, jamais énumérée.
    func albums() -> [ComposerGalleryAlbum] {
        var collections: [PHAssetCollection] = []
        PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: nil)
            .enumerateObjects { album, _, _ in collections.append(album) }
        Self.smartAlbums.forEach { subtype in
            PHAssetCollection.fetchAssetCollections(with: .smartAlbum, subtype: subtype, options: nil)
                .enumerateObjects { album, _, _ in collections.append(album) }
        }
        return collections.map { album in
            let estimated = album.estimatedAssetCount
            let count = estimated != NSNotFound ? estimated : Self.media(in: album).count
            return ComposerGalleryAlbum(id: album.localIdentifier, title: album.localizedTitle, count: count)
        }
    }

    func survey(of scope: RecentMediaScope, budget: Int) -> ComposerGallerySurvey {
        switch scope {
        case .filter(let filter):
            let result = PHAsset.fetchAssets(with: PhotoKitRecentMediaHeadFetcher.options(filter.predicate, limit: 0))
            return ComposerGallerySurvey(total: result.count, dates: Self.sampledDates(result, budget: budget))
        case .collection(let collection):
            var results: [PHFetchResult<PHAsset>] = []
            PhotoKitRecentMediaHeadFetcher.albums(of: collection).enumerateObjects { album, _, _ in
                results.append(Self.media(in: album))
            }
            let share = max(1, budget / max(1, results.count))
            return ComposerGallerySurvey(total: Self.total(results),
                                         dates: results.flatMap { Self.sampledDates($0, budget: share) })
        }
    }

    private static func media(in album: PHAssetCollection) -> PHFetchResult<PHAsset> {
        PHAsset.fetchAssets(in: album, options: PhotoKitRecentMediaHeadFetcher.options(RecentMediaFilter.all.predicate, limit: 0))
    }

    /// Seuls les rangs échantillonnés deviennent des `PHAsset`.
    private static func sampledDates(_ result: PHFetchResult<PHAsset>, budget: Int) -> [Date?] {
        let indexes = ComposerGallerySampling.indexes(count: result.count, budget: budget)
        guard !indexes.isEmpty else { return [] }
        return result.objects(at: IndexSet(indexes)).map(\.creationDate)
    }

    private static func total(_ results: [PHFetchResult<PHAsset>]) -> Int {
        let sum = results.reduce(0) { $0 + $1.count }
        guard results.count > 1, sum <= exactCountCeiling else { return sum }
        var seen = Set<String>()
        results.forEach { result in result.enumerateObjects { asset, _, _ in seen.insert(asset.localIdentifier) } }
        return seen.count
    }
}

/// **L'index de la Galerie** (écran P2, #22445) : ses collections réunies par
/// nom, les repères par mois de la portée montrée, et le mois de la première
/// rangée visible. Lu hors du fil principal (#22104), jamais avant l'accès aux
/// photos (aucun prompt sans geste), GARDÉ par portée tant que la photothèque
/// ne change pas — rouvrir la Galerie ou revenir sur une puce ne relit rien —,
/// et publié seulement quand il change.
@MainActor
final class ComposerGalleryIndex: ObservableObject {
    @Published private(set) var collections: [ComposerGalleryCollection] = []
    @Published private(set) var marks: [ComposerGalleryMark] = []
    /// Le nombre de médias de la portée lue ; `nil` avant la première lecture.
    @Published private(set) var total: Int?
    /// Le mois de la première rangée visible de la grille (`see(top:)`).
    @Published private(set) var visibleMonth: String?
    /// La portée que `marks` et `total` décrivent.
    private(set) var loadedScope: RecentMediaScope?
    /// `true` dès que des collections ont été lues : avant, une liste vide ne
    /// dit pas qu'une collection a disparu.
    private(set) var hasReadCollections = false

    private let reader: any ComposerGalleryReading
    private let isAuthorized: () -> Bool
    private let observesLibrary: Bool
    private let calendar: Calendar
    private let locale: Locale
    private let changeDelay: Duration
    /// La portée que la Galerie montre, même demandée avant l'accès aux photos.
    private var wanted: RecentMediaScope?
    private var isActive = false
    private var albumsRead: [ComposerGalleryAlbum]?
    private var surveys: [RecentMediaScope: ComposerGallerySurvey] = [:]
    private var reading: Task<Void, Never>?
    private var readingScope: RecentMediaScope?
    private var pendingChange: Task<Void, Never>?
    private var observer: ComposerGalleryLibraryObserver?

    init(reader: any ComposerGalleryReading = PhotoKitGalleryReader(),
         isAuthorized: @escaping () -> Bool = {
             let status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
             return status == .authorized || status == .limited
         },
         observesLibrary: Bool = true,
         calendar: Calendar = .current, locale: Locale = .current,
         changeDelay: Duration = .milliseconds(300)) {
        self.reader = reader
        self.isAuthorized = isAuthorized
        self.observesLibrary = observesLibrary
        self.calendar = calendar
        self.locale = locale
        self.changeDelay = changeDelay
    }

    nonisolated deinit {}

    /// Sert les collections et les repères de `scope` : depuis ce qui est
    /// gardé s'il est là, sinon par une lecture hors du fil principal ; une
    /// lecture en vol pour une autre portée est abandonnée.
    func load(_ scope: RecentMediaScope) {
        if scope != wanted, visibleMonth != nil { visibleMonth = nil }
        wanted = scope
        isActive = true
        guard isAuthorized() else { return }
        if let albums = albumsRead, let survey = surveys[scope] {
            cancelReading()
            apply(albums: albums, survey: survey, scope: scope)
            return
        }
        guard readingScope != scope else { return }
        read(scope)
    }

    /// L'accès aux photos vient d'être accordé : la portée demandée avant lui se lit.
    func authorizationDidChange() {
        guard isActive, let wanted else { return }
        load(wanted)
    }

    /// Panneau fermé : plus de lecture ; un changement de la photothèque ne
    /// fait plus qu'oublier ce qui était gardé.
    func suspend() {
        isActive = false
        pendingChange?.cancel()
        pendingChange = nil
    }

    /// La photothèque a changé (nouvelle photo, nouvel album, accès limité
    /// étendu) : ce qui était gardé est faux — les dates des repères comme les
    /// identifiants d'une collection. Panneau ouvert, une relecture suit,
    /// coalescée sur une rafale de changements (synchronisation iCloud).
    func libraryDidChange() {
        albumsRead = nil
        surveys = [:]
        cancelReading()
        guard isActive else { return }
        pendingChange?.cancel()
        let delay = changeDelay
        pendingChange = Task { [weak self] in
            do { try await Task.sleep(for: delay) } catch { return }
            guard let self, self.isActive, let wanted = self.wanted else { return }
            self.pendingChange = nil
            self.load(wanted)
        }
    }

    /// La grille dit la date de sa première rangée visible : le curseur de la
    /// poignée et sa valeur VoiceOver suivent ce mois-là.
    func see(top date: Date?) {
        let month = date.map { ComposerGalleryDateMarks.monthId(of: $0, calendar: calendar) }
        guard month != visibleMonth else { return }
        visibleMonth = month
    }

    /// Ce que la grille rapporte de sa première rangée visible : chaque hôte qui montre la grille sert la Galerie
    /// entière, albums et repère de date compris (#23056).
    var topDateRelay: (Date?) -> Void {
        { [weak self] in self?.see(top: $0) }
    }

    private func read(_ scope: RecentMediaScope) {
        reading?.cancel()
        readingScope = scope
        let reader = self.reader
        let cached = albumsRead
        reading = Task(priority: .userInitiated) { [weak self] in
            let read = await Self.read(reader, scope: scope, readsAlbums: cached == nil)
            guard !Task.isCancelled, let self else { return }
            self.reading = nil
            self.readingScope = nil
            let albums = read.albums ?? cached ?? []
            self.albumsRead = albums
            self.surveys[scope] = read.survey
            self.observeLibrary()
            guard self.wanted == scope else { return }
            self.apply(albums: albums, survey: read.survey, scope: scope)
        }
    }

    private func cancelReading() {
        reading?.cancel()
        reading = nil
        readingScope = nil
    }

    @concurrent
    nonisolated private static func read(_ reader: any ComposerGalleryReading, scope: RecentMediaScope,
                                         readsAlbums: Bool) async -> (albums: [ComposerGalleryAlbum]?, survey: ComposerGallerySurvey) {
        let interval = RecentMediaStripModel.signposter.beginInterval("Gallery.index")
        defer { RecentMediaStripModel.signposter.endInterval("Gallery.index", interval) }
        return (readsAlbums ? reader.albums() : nil, reader.survey(of: scope, budget: ComposerGallerySampling.budget))
    }

    private func apply(albums: [ComposerGalleryAlbum], survey: ComposerGallerySurvey, scope: RecentMediaScope) {
        loadedScope = scope
        let collections = ComposerGalleryCollection.merge(albums)
        let marks = ComposerGalleryDateMarks.marks(dates: survey.dates, calendar: calendar, locale: locale)
        hasReadCollections = true
        if collections != self.collections { self.collections = collections }
        if marks != self.marks { self.marks = marks }
        if survey.total != total { total = survey.total }
    }

    private func observeLibrary() {
        guard observesLibrary, observer == nil else { return }
        observer = ComposerGalleryLibraryObserver(onChange: Self.relay(to: self))
    }

    /// Le relais est écrit hors du MainActor : PhotoKit appelle son
    /// observateur sur sa propre file, et une fermeture héritée du MainActor y
    /// piégerait dès son prologue (voir `RecentMediaStripModel`).
    nonisolated private static func relay(to index: ComposerGalleryIndex) -> @Sendable () -> Void {
        { [weak index] in Task { @MainActor in index?.libraryDidChange() } }
    }
}

/// L'observateur PhotoKit de l'index, enregistré à la première lecture et
/// retiré avec lui.
nonisolated private final class ComposerGalleryLibraryObserver: NSObject, PHPhotoLibraryChangeObserver, Sendable {
    private let onChange: @Sendable () -> Void

    init(onChange: @escaping @Sendable () -> Void) {
        self.onChange = onChange
        super.init()
        PHPhotoLibrary.shared().register(self)
    }

    deinit {
        PHPhotoLibrary.shared().unregisterChangeObserver(self)
    }

    func photoLibraryDidChange(_ changeInstance: PHChange) {
        onChange()
    }
}

/// **Ce que la barre branche sur la Galerie** : les collections en puces après
/// les fixes, la collection choisie, et les repères de la poignée.
struct ComposerGalleryWiring {
    var collections: [ComposerGalleryCollection] = []
    var collection: ComposerGalleryCollection?
    var onCollection: (ComposerGalleryCollection?) -> Void = { _ in }
    var marks: [ComposerGalleryMark] = []
    /// Le mois de la première rangée visible : c'est lui que le curseur montre.
    var visibleMonth: String?
    /// Le dernier mois tiré, tant que la grille n'a encore rien dit.
    var currentMark: String?
    var onMark: (ComposerGalleryMark) -> Void = { _ in }
    /// Le nombre de médias de la collection choisie, pour sa carte.
    var total: Int?
    /// La bande au-dessus des puces — recherche, densité, sélection (#25154, #25156) ; `nil`, pas de bande.
    var band: RecentMediaGridBandWiring?

    /// Le repère que la poignée montre : la grille d'abord, jamais un mois
    /// tiré qu'on a quitté au doigt.
    var shownMark: String? { visibleMonth ?? currentMark ?? marks.first?.id }
}

extension ComposerGalleryWiring {
    /// **Ce que la barre branche** : l'index lu, et le choix gardé dans la
    /// sélection du panneau. Changer de collection repart du haut ; tirer un
    /// repère demande un saut, rejoué même pour le même mois.
    @MainActor
    static func bar(index: ComposerGalleryIndex, selection: Binding<ComposerDrawerSelection>,
                    band: RecentMediaGridBandWiring? = nil) -> ComposerGalleryWiring {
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
            visibleMonth: index.visibleMonth,
            currentMark: selection.wrappedValue.galleryMark,
            onMark: { mark in
                let token = (selection.wrappedValue.galleryJump?.token ?? 0) + 1
                selection.wrappedValue.galleryMark = mark.id
                selection.wrappedValue.galleryJump = mark.jump(token: token)
            },
            total: chosen.flatMap { index.loadedScope == .collection($0) ? index.total : nil },
            band: band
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

    /// La photothèque relue : la collection choisie reprend ses identifiants
    /// du jour (un album ajouté ou retiré sous le même nom), ou tombe si son
    /// nom a disparu — la grille revient alors à la puce fixe.
    func reconciledGallery(with collections: [ComposerGalleryCollection]) -> ComposerDrawerSelection {
        guard let chosen = galleryCollection else { return self }
        var next = self
        next.galleryCollection = ComposerGalleryCollection.chosen(chipId: chosen.chipId, among: collections)
        if next.galleryCollection == nil {
            next.galleryMark = nil
            next.galleryJump = nil
        }
        return next
    }
}

/// Relit l'index de la Galerie à chaque portée montrée ; le relit aussi quand l'accès aux photos vient d'être accordé dans le
/// panneau, et garde la collection choisie d'accord avec la photothèque.
struct ComposerGalleryLoading: ViewModifier {
    let index: ComposerGalleryIndex
    let media: RecentMediaStripModel
    @Binding var selection: ComposerDrawerSelection
    let scope: RecentMediaScope

    /// `media` est le modèle de la GRILLE : c'est lui qui demande l'accès aux photos.
    init(holder: RecentMediaStripModelHolder, selection: Binding<ComposerDrawerSelection>, seed: ComposerAddPanelSeed) {
        self.index = holder.gallery
        self.media = holder.model
        self._selection = selection
        self.scope = selection.wrappedValue.gridScope(seed: seed)
    }

    func body(content: Content) -> some View {
        content
            .task(id: scope) { index.load(scope) }
            .onReceive(media.$status.removeDuplicates().dropFirst()) { _ in index.authorizationDidChange() }
            .onReceive(index.$collections.dropFirst()) { fresh in
                guard index.hasReadCollections else { return }
                let next = selection.reconciledGallery(with: fresh)
                if next != selection { selection = next }
            }
            .onDisappear { index.suspend() }
    }
}
