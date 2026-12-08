import XCTest
import SwiftUI
import Photos
@testable import Meeshy

/// **La Galerie du panneau d'ajout** (écran P2, #22445) : les puces fixes
/// puis les collections de la pellicule, deux albums de même nom n'en faisant
/// qu'un ; la poignée de défilement rapide annonce le mois.
final class ComposerGalleryTests: XCTestCase {

    // MARK: - Les collections fusionnées par nom

    private func album(_ id: String, _ title: String?, _ count: Int = 3) -> ComposerGalleryAlbum {
        ComposerGalleryAlbum(id: id, title: title, count: count)
    }

    func test_merge_sameNameAcrossCaseAndAccents_isOneCollection() {
        let merged = ComposerGalleryCollection.merge([
            album("a", "Vacances"), album("b", "Famille"), album("c", " vacances "), album("d", "VACANCES")
        ])
        XCTAssertEqual(merged.map(\.title), ["Vacances", "Famille"], "l'ordre de la pellicule, la première graphie")
        XCTAssertEqual(merged.first?.identifiers, ["a", "c", "d"])
        XCTAssertEqual(ComposerGalleryCollection.merge([album("a", "Été"), album("b", "ete")]).count, 1)
    }

    func test_merge_blankTitleOrEmptyAlbum_isDropped() {
        let merged = ComposerGalleryCollection.merge([album("a", nil), album("b", "  "), album("c", "Vide", 0), album("d", "Chats")])
        XCTAssertEqual(merged.map(\.title), ["Chats"])
    }

    func test_chipId_isStableAndFindsItsCollection() {
        let merged = ComposerGalleryCollection.merge([album("a", "Vacances"), album("b", "Famille")])
        let famille = merged[1]
        XCTAssertTrue(famille.chipId.hasPrefix(ComposerGalleryCollection.chipPrefix))
        XCTAssertEqual(ComposerGalleryCollection.chosen(chipId: famille.chipId, among: merged), famille)
        XCTAssertNil(ComposerGalleryCollection.chosen(chipId: "videos", among: merged))
    }

    // MARK: - L'ordre d'une collection réunie

    func test_newestFirst_dedupesSortsAndKeepsUndatedLast() {
        let d = { (s: TimeInterval) in Date(timeIntervalSince1970: s) }
        let lists: [[(String, Date?)]] = [[("x", d(30)), ("y", d(10))], [("x", d(30)), ("z", d(20)), ("n", nil)]]
        let ordered = RecentMediaScope.newestFirst(lists, id: \.0, date: \.1, limit: nil)
        XCTAssertEqual(ordered.map(\.0), ["x", "z", "y", "n"])
        XCTAssertEqual(RecentMediaScope.newestFirst(lists, id: \.0, date: \.1, limit: 2).map(\.0), ["x", "z"])
    }

    func test_scope_collectionWinsOverTheFilter() {
        let vacances = ComposerGalleryCollection.merge([album("a", "Vacances")])[0]
        XCTAssertEqual(RecentMediaScope.of(filter: .videos, collection: nil), .filter(.videos))
        XCTAssertEqual(RecentMediaScope.of(filter: .videos, collection: vacances), .collection(vacances))
    }

    // MARK: - Les repères par mois de la poignée

    private var paris: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Paris")!
        return calendar
    }

    private func date(_ year: Int, _ month: Int, _ day: Int) -> Date {
        paris.date(from: DateComponents(year: year, month: month, day: day, hour: 12))!
    }

    func test_marks_oneMarkPerMonthAtItsFirstMedia() {
        let dates: [Date?] = [date(2026, 8, 20), date(2026, 8, 2), nil, date(2026, 7, 9), date(2025, 12, 31)]
        let marks = ComposerGalleryDateMarks.marks(dates: dates, calendar: paris, locale: Locale(identifier: "fr_FR"))
        XCTAssertEqual(marks.map(\.id), ["2026-08", "2026-07", "2025-12"])
        XCTAssertEqual(marks.map(\.index), [0, 3, 4])
        XCTAssertEqual(marks.first?.label, "Août 2026")
    }

    func test_marks_noDate_noMark() {
        XCTAssertTrue(ComposerGalleryDateMarks.marks(dates: [nil, nil], calendar: paris, locale: Locale(identifier: "fr_FR")).isEmpty)
    }

    // MARK: - Les puces et la poignée du panneau

    private static let mediaOffer = ComposerAttachmentOffer(photoLibrary: true, recentMediaStrip: true, file: false, sources: false,
                                                            contact: false, poll: false, location: false, emoji: false, sticker: false)

    @MainActor
    private func conversationWiring(gallery: ComposerGalleryWiring) -> ComposerAddPanelWiring {
        var wiring = ComposerAddPanelWiring(wired: Self.mediaOffer)
        wiring.recents = ComposerRecentsWiring(sectors: [.images], focus: nil, onFocus: { _ in })
        wiring.onMediaFilter = { _ in }
        wiring.gallery = gallery
        return wiring
    }

    @MainActor
    func test_filters_gallery_servesTheFixedChipsThenTheCollections() {
        let merged = ComposerGalleryCollection.merge([album("a", "Vacances"), album("b", "Famille")])
        var chosen: [ComposerGalleryCollection?] = []
        var filter: RecentMediaFilter?
        var wiring = conversationWiring(gallery: ComposerGalleryWiring(collections: merged, collection: merged[0],
                                                                       onCollection: { chosen.append($0) }))
        wiring.onMediaFilter = { filter = $0 }
        let row = ComposerAddPanelView<EmptyView, EmptyView>.filters(tabs: [.recents, .gallery], wiring: wiring, stickers: nil)[.gallery]
        XCTAssertEqual(row?.chips.map(\.title), ["Récents", "Favoris", "Vidéos", "Images", "Vacances", "Famille"])
        XCTAssertEqual(row?.selection, [merged[0].chipId], "la collection choisie est la puce allumée")
        row?.onChange([merged[1].chipId], merged[1].chipId)
        XCTAssertEqual(chosen.last ?? nil, merged[1])
        row?.onChange(["videos"], "videos")
        XCTAssertEqual(chosen.last ?? merged[0], nil, "une puce fixe quitte la collection")
        XCTAssertEqual(filter, .videos)
    }

    @MainActor
    func test_marks_gallery_announceTheMonthAndJump() {
        var jumped: ComposerGalleryMark?
        let marks = [ComposerGalleryMark(id: "2026-08", label: "Août 2026", index: 0),
                     ComposerGalleryMark(id: "2026-07", label: "Juillet 2026", index: 12)]
        let wiring = conversationWiring(gallery: ComposerGalleryWiring(marks: marks, currentMark: "2026-07",
                                                                       onMark: { jumped = $0 }))
        let served = ComposerAddPanelView<EmptyView, EmptyView>.marks(tabs: [.gallery], wiring: wiring)[.gallery]
        XCTAssertEqual(served?.marks.map(\.label), ["Août 2026", "Juillet 2026"])
        XCTAssertEqual(served?.current, "2026-07")
        served?.onJump(served!.marks[1])
        XCTAssertEqual(jumped?.index, 12)
    }

    @MainActor
    func test_marks_galleryWithoutGrid_hasNoHandle() {
        var wiring = ComposerAddPanelWiring(wired: Self.mediaOffer)
        wiring.gallery = ComposerGalleryWiring(marks: [ComposerGalleryMark(id: "a", label: "A", index: 0),
                                                       ComposerGalleryMark(id: "b", label: "B", index: 1)])
        XCTAssertNil(ComposerAddPanelView<EmptyView, EmptyView>.marks(tabs: [.gallery], wiring: wiring)[.gallery],
                     "sans grille sur la Galerie, la poignée n'a rien à faire défiler")
    }

    // MARK: - L'index lu hors du fil principal

    private final class FakeReader: ComposerGalleryReading, @unchecked Sendable {
        private let lock = NSLock()
        private var onMain = false
        private var scopes: [RecentMediaScope] = []
        let albumsServed: [ComposerGalleryAlbum]
        let datesServed: [Date?]

        init(albums: [ComposerGalleryAlbum], dates: [Date?]) {
            albumsServed = albums
            datesServed = dates
        }

        var ranOnMain: Bool { lock.withLock { onMain } }
        var readScopes: [RecentMediaScope] { lock.withLock { scopes } }

        func albums() -> [ComposerGalleryAlbum] {
            let main = Thread.isMainThread
            lock.withLock { onMain = onMain || main }
            return albumsServed
        }

        func dates(in scope: RecentMediaScope) -> [Date?] {
            let main = Thread.isMainThread
            lock.withLock { onMain = onMain || main; scopes.append(scope) }
            return datesServed
        }
    }

    @MainActor
    private func waitUntil(_ condition: @escaping @MainActor () -> Bool) async {
        let deadline = Date().addingTimeInterval(3)
        while !condition() && Date() < deadline { try? await Task.sleep(nanoseconds: 10_000_000) }
    }

    @MainActor
    func test_index_load_readsOffTheMainThreadAndPublishesCollectionsAndMarks() async {
        let reader = FakeReader(albums: [album("a", "Vacances"), album("b", "vacances")],
                                dates: [date(2026, 8, 1), date(2026, 7, 1)])
        let index = ComposerGalleryIndex(reader: reader, isAuthorized: { true }, calendar: paris, locale: Locale(identifier: "fr_FR"))
        index.load(.filter(.videos))
        await waitUntil { !index.marks.isEmpty }
        XCTAssertFalse(reader.ranOnMain, "la pellicule se lit hors du fil principal (#22104)")
        XCTAssertEqual(index.collections.map(\.identifiers), [["a", "b"]])
        XCTAssertEqual(index.marks.map(\.id), ["2026-08", "2026-07"])
        XCTAssertEqual(index.total, 2)
        XCTAssertEqual(reader.readScopes, [.filter(.videos)])
    }

    @MainActor
    func test_index_withoutPhotoAccess_readsNothing() async {
        let reader = FakeReader(albums: [album("a", "Vacances")], dates: [date(2026, 8, 1)])
        let index = ComposerGalleryIndex(reader: reader, isAuthorized: { false })
        index.load(.filter(.all))
        try? await Task.sleep(nanoseconds: 100_000_000)
        XCTAssertTrue(index.collections.isEmpty)
        XCTAssertTrue(reader.readScopes.isEmpty, "aucune lecture, donc aucun prompt, avant l'accès")
    }

    // MARK: - La grille lit la portée choisie

    private final class ScopeFetcher: RecentMediaHeadFetching, @unchecked Sendable {
        private let lock = NSLock()
        private var scopes: [RecentMediaScope] = []
        var observesLibraryChanges: Bool { false }
        var readScopes: [RecentMediaScope] { lock.withLock { scopes } }
        func fetchHead(limit: Int) -> [PHAsset] { [] }
        func fetchHead(limit: Int, scope: RecentMediaScope) -> [PHAsset] {
            lock.withLock { scopes.append(scope) }
            return []
        }
    }

    @MainActor
    func test_model_loadCollection_readsThatCollection() async {
        let fetcher = ScopeFetcher()
        let model = RecentMediaStripModel(fetcher: fetcher, authorizationStatus: { .authorized })
        let vacances = ComposerGalleryCollection.merge([album("a", "Vacances")])[0]
        model.load(scope: .collection(vacances))
        await waitUntil { !fetcher.readScopes.isEmpty }
        XCTAssertEqual(fetcher.readScopes.first, .collection(vacances))
    }

    @MainActor
    func test_model_reveal_extendsTheHeadThroughTheMark() async {
        let fetcher = ScopeFetcher()
        let model = RecentMediaStripModel(fetcher: fetcher, authorizationStatus: { .authorized })
        model.load()
        await waitUntil { fetcher.readScopes.count == 1 }
        XCTAssertEqual(RecentMediaStripModel.revealLimit(current: 40, through: 130), 170)
        XCTAssertEqual(RecentMediaStripModel.revealLimit(current: 200, through: 10), 200)
        model.reveal(through: 130)
        await waitUntil { fetcher.readScopes.count == 2 }
        XCTAssertEqual(fetcher.readScopes.count, 2, "un repère au-delà de la tête la relit jusqu'à lui")
    }

    // MARK: - Le choix gardé par la barre

    @MainActor
    func test_barWiring_markJumpsAndReplaysTheSameMonth_collectionStartsFromTheTop() {
        var selection = ComposerDrawerSelection()
        let binding = Binding(get: { selection }, set: { selection = $0 })
        let index = ComposerGalleryIndex(reader: FakeReader(albums: [], dates: []), isAuthorized: { false })
        let mark = ComposerGalleryMark(id: "2026-07", label: "Juillet 2026", index: 12)
        ComposerGalleryWiring.bar(index: index, selection: binding).onMark(mark)
        XCTAssertEqual(selection.galleryJump, RecentMediaJump(index: 12, token: 1))
        XCTAssertEqual(selection.galleryMark, "2026-07")
        ComposerGalleryWiring.bar(index: index, selection: binding).onMark(mark)
        XCTAssertEqual(selection.galleryJump?.token, 2, "le même mois tiré deux fois saute deux fois")
        let vacances = ComposerGalleryCollection.merge([album("a", "Vacances")])[0]
        ComposerGalleryWiring.bar(index: index, selection: binding).onCollection(vacances)
        XCTAssertEqual(selection.galleryCollection, vacances)
        XCTAssertNil(selection.galleryJump)
        XCTAssertNil(selection.galleryMark)
    }

    func test_card_saysHowManyAlbumsAreMerged() {
        let merged = ComposerGalleryCollection.merge([album("a", "Vacances"), album("b", "vacances"), album("c", "Vacances")])[0]
        XCTAssertEqual(ComposerGalleryCollectionCard.headline(collection: merged, total: nil), "Vacances")
        XCTAssertTrue(ComposerGalleryCollectionCard.headline(collection: merged, total: 214).contains("214"))
        XCTAssertTrue(ComposerGalleryCollectionCard.mergedLine(count: 3, title: "Vacances").contains("3"))
    }
}
