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

    func test_merge_innerSpacesDiffer_isOneCollection() {
        let merged = ComposerGalleryCollection.merge([album("a", "Mes  vacances"), album("b", "Mes vacances")])
        XCTAssertEqual(merged.map(\.identifiers), [["a", "b"]], "aux espaces près, à l'intérieur aussi")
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

    func test_marks_sampledDatesInAnyOrder_oneMarkPerMonthNewestFirst() {
        let dates: [Date?] = [date(2025, 12, 31), date(2026, 8, 2), nil, date(2026, 7, 9), date(2026, 8, 20)]
        let marks = ComposerGalleryDateMarks.marks(dates: dates, calendar: paris, locale: Locale(identifier: "fr_FR"))
        XCTAssertEqual(marks.map(\.id), ["2026-08", "2026-07", "2025-12"])
        XCTAssertEqual(marks.first?.label, "Août 2026")
        XCTAssertEqual(marks.map(\.year), ["2026", "2026", "2025"])
        XCTAssertEqual(marks.first?.start, paris.date(from: DateComponents(year: 2026, month: 8, day: 1)))
        XCTAssertEqual(marks.first?.end, paris.date(from: DateComponents(year: 2026, month: 9, day: 1)))
    }

    func test_marks_noDate_noMark() {
        XCTAssertTrue(ComposerGalleryDateMarks.marks(dates: [nil, nil], calendar: paris, locale: Locale(identifier: "fr_FR")).isEmpty)
    }

    // MARK: - L'échantillonnage : jamais toute la photothèque

    func test_sampling_smallScope_readsEveryRank() {
        XCTAssertEqual(ComposerGallerySampling.indexes(count: 3, budget: 4), [0, 1, 2])
        XCTAssertEqual(ComposerGallerySampling.indexes(count: 0, budget: 4), [])
    }

    func test_sampling_hugeScope_readsTheBudgetBothEndsIncluded() {
        let indexes = ComposerGallerySampling.indexes(count: 30_000, budget: ComposerGallerySampling.budget)
        XCTAssertEqual(indexes.count, ComposerGallerySampling.budget, "30 000 médias : 240 dates lues, pas 30 000")
        XCTAssertEqual(indexes.first, 0)
        XCTAssertEqual(indexes.last, 29_999)
        XCTAssertEqual(indexes, indexes.sorted())
        XCTAssertEqual(ComposerGallerySampling.indexes(count: 10, budget: 4), [0, 3, 6, 9])
    }

    // MARK: - Le saut vise une date, jamais un rang

    func test_jump_landing_firstMediaOfTheMonth_orNilWhenTheGridDoesNotCarryIt() {
        let mark = ComposerGalleryDateMarks.marks(dates: [date(2026, 7, 9)], calendar: paris, locale: Locale(identifier: "fr_FR"))[0]
        let jump = mark.jump(token: 1)
        XCTAssertEqual(jump.landing(in: [date(2026, 8, 3), nil, date(2026, 7, 20), date(2026, 7, 2)]), 2)
        XCTAssertNil(jump.landing(in: [date(2026, 8, 3), date(2026, 8, 1)]), "le mois est au-delà : la grille relit une fenêtre")
    }

    // MARK: - Le curseur suit la première rangée visible

    func test_visibleWindow_topIsTheNewestVisibleCell() {
        var window = RecentMediaVisibleWindow()
        XCTAssertTrue(window.appear("a", date: date(2026, 8, 20)))
        XCTAssertFalse(window.appear("b", date: date(2026, 7, 2)), "le haut ne change pas")
        XCTAssertEqual(window.top, date(2026, 8, 20))
        XCTAssertTrue(window.disappear("a"))
        XCTAssertEqual(window.top, date(2026, 7, 2), "défilé au doigt, le haut est le mois suivant")
        XCTAssertFalse(window.appear("n", date: nil), "un média sans date ne déplace rien")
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
        XCTAssertEqual(row?.chips.map(\.title), RecentMediaFilter.allCases.map(\.label) + ["Vacances", "Famille"],
                       "les puces fixes, dans la langue de l'interface, puis les collections")
        XCTAssertEqual(row?.selection, [merged[0].chipId], "la collection choisie est la puce allumée")
        row?.onChange([merged[1].chipId], merged[1].chipId)
        XCTAssertEqual(chosen.last ?? nil, merged[1])
        row?.onChange(["videos"], "videos")
        XCTAssertEqual(chosen.last ?? merged[0], nil, "une puce fixe quitte la collection")
        XCTAssertEqual(filter, .videos)
    }

    private func mark(_ year: Int, _ month: Int) -> ComposerGalleryMark {
        ComposerGalleryDateMarks.marks(dates: [date(year, month, 10)], calendar: paris, locale: Locale(identifier: "fr_FR"))[0]
    }

    @MainActor
    func test_marks_gallery_announceTheMonthWithItsYearAndJump() {
        var jumped: ComposerGalleryMark?
        let marks = [mark(2026, 8), mark(2025, 7)]
        let wiring = conversationWiring(gallery: ComposerGalleryWiring(marks: marks, onMark: { jumped = $0 }))
        let served = ComposerAddPanelView<EmptyView, EmptyView>.marks(tabs: [.gallery], wiring: wiring)[.gallery]
        XCTAssertEqual(served?.marks.map(\.label), ["Août 2026", "Juillet 2025"])
        XCTAssertEqual(served?.marks.map(\.section), ["2026", "2025"], "les années le long de la piste")
        served?.onJump(served!.marks[1])
        XCTAssertEqual(jumped?.id, "2025-07")
    }

    @MainActor
    func test_marks_current_followsTheVisibleRow_notTheLastDraggedMonth() {
        let marks = [mark(2026, 8), mark(2025, 7), mark(2011, 3)]
        let dragged = conversationWiring(gallery: ComposerGalleryWiring(marks: marks, visibleMonth: "2011-03", currentMark: "2026-08"))
        XCTAssertEqual(ComposerAddPanelView<EmptyView, EmptyView>.marks(tabs: [.gallery], wiring: dragged)[.gallery]?.current, "2011-03")
        let untouched = conversationWiring(gallery: ComposerGalleryWiring(marks: marks))
        XCTAssertEqual(ComposerAddPanelView<EmptyView, EmptyView>.marks(tabs: [.gallery], wiring: untouched)[.gallery]?.current, "2026-08")
    }

    @MainActor
    func test_marks_galleryBeforeItsMarks_stillReservesTheMargin() {
        let wiring = conversationWiring(gallery: ComposerGalleryWiring())
        XCTAssertNotNil(ComposerAddPanelView<EmptyView, EmptyView>.marks(tabs: [.gallery], wiring: wiring)[.gallery],
                        "la marge est là avant les repères : la grille ne se relaie pas sous le doigt")
    }

    @MainActor
    func test_marks_galleryWithoutGrid_hasNoHandle() {
        let libraryOnly = ComposerAttachmentOffer(photoLibrary: true, recentMediaStrip: false, file: false, sources: false,
                                                  contact: false, poll: false, location: false, emoji: false, sticker: false)
        var wiring = ComposerAddPanelWiring(wired: libraryOnly)
        wiring.gallery = ComposerGalleryWiring(marks: [mark(2026, 8), mark(2026, 7)])
        XCTAssertNil(ComposerAddPanelView<EmptyView, EmptyView>.marks(tabs: [.gallery], wiring: wiring)[.gallery],
                     "sans grille sur la Galerie, la poignée n'a rien à faire défiler")
    }

    // MARK: - L'index lu hors du fil principal, gardé, observé

    private final class FakeReader: ComposerGalleryReading, @unchecked Sendable {
        private let lock = NSLock()
        private var onMain = false
        private var scopes: [RecentMediaScope] = []
        private var budgets: [Int] = []
        private var albumReads = 0
        private var albumsServed: [ComposerGalleryAlbum]
        private var datesServed: [Date?]

        init(albums: [ComposerGalleryAlbum], dates: [Date?]) {
            albumsServed = albums
            datesServed = dates
        }

        var ranOnMain: Bool { lock.withLock { onMain } }
        var readScopes: [RecentMediaScope] { lock.withLock { scopes } }
        var readBudgets: [Int] { lock.withLock { budgets } }
        var albumReadCount: Int { lock.withLock { albumReads } }

        func serve(albums: [ComposerGalleryAlbum], dates: [Date?]) {
            lock.withLock { albumsServed = albums; datesServed = dates }
        }

        func albums() -> [ComposerGalleryAlbum] {
            let main = Thread.isMainThread
            return lock.withLock { onMain = onMain || main; albumReads += 1; return albumsServed }
        }

        func survey(of scope: RecentMediaScope, budget: Int) -> ComposerGallerySurvey {
            let main = Thread.isMainThread
            return lock.withLock {
                onMain = onMain || main
                scopes.append(scope)
                budgets.append(budget)
                return ComposerGallerySurvey(total: datesServed.count * 100, dates: datesServed)
            }
        }
    }

    @MainActor
    private func waitUntil(_ condition: @escaping @MainActor () -> Bool) async {
        let deadline = Date().addingTimeInterval(3)
        while !condition() && Date() < deadline { try? await Task.sleep(nanoseconds: 10_000_000) }
    }

    @MainActor
    private func makeIndex(_ reader: FakeReader, authorized: @escaping () -> Bool = { true }) -> ComposerGalleryIndex {
        ComposerGalleryIndex(reader: reader, isAuthorized: authorized, observesLibrary: false, calendar: paris,
                             locale: Locale(identifier: "fr_FR"), changeDelay: .milliseconds(1))
    }

    @MainActor
    func test_index_load_readsASampleOffTheMainThreadAndPublishesCollectionsAndMarks() async {
        let reader = FakeReader(albums: [album("a", "Vacances"), album("b", "vacances")],
                                dates: [date(2026, 8, 1), date(2026, 7, 1)])
        let index = makeIndex(reader)
        index.load(.filter(.videos))
        await waitUntil { !index.marks.isEmpty }
        XCTAssertFalse(reader.ranOnMain, "la pellicule se lit hors du fil principal (#22104)")
        XCTAssertEqual(index.collections.map(\.identifiers), [["a", "b"]])
        XCTAssertEqual(index.marks.map(\.id), ["2026-08", "2026-07"])
        XCTAssertEqual(index.total, 200, "le total vient de PhotoKit, pas du compte des dates lues")
        XCTAssertEqual(reader.readScopes, [.filter(.videos)])
        XCTAssertEqual(reader.readBudgets, [ComposerGallerySampling.budget], "un échantillon, jamais toute la portée")
    }

    @MainActor
    func test_index_reopenOrComeBackToAChip_readsNothingMore() async {
        let reader = FakeReader(albums: [album("a", "Vacances")], dates: [date(2026, 8, 1)])
        let index = makeIndex(reader)
        index.load(.filter(.all))
        await waitUntil { index.loadedScope == .filter(.all) }
        index.load(.filter(.videos))
        await waitUntil { index.loadedScope == .filter(.videos) }
        index.suspend()
        index.load(.filter(.all))
        XCTAssertEqual(index.loadedScope, .filter(.all), "servi aussitôt depuis ce qui est gardé")
        try? await Task.sleep(nanoseconds: 50_000_000)
        XCTAssertEqual(reader.readScopes, [.filter(.all), .filter(.videos)])
        XCTAssertEqual(reader.albumReadCount, 1, "les albums se lisent une fois")
    }

    @MainActor
    func test_index_libraryChangeWhileOpen_rereadsAndRepublishes() async {
        let reader = FakeReader(albums: [album("a", "Vacances")], dates: [date(2026, 8, 1)])
        let index = makeIndex(reader)
        index.load(.filter(.all))
        await waitUntil { !index.marks.isEmpty }
        reader.serve(albums: [album("a", "Vacances"), album("z", "Vacances"), album("f", "Famille")],
                     dates: [date(2026, 12, 1), date(2026, 8, 1)])
        index.libraryDidChange()
        await waitUntil { index.marks.count == 2 }
        XCTAssertEqual(index.marks.map(\.id), ["2026-12", "2026-08"], "la nouvelle photo pose son mois")
        XCTAssertEqual(index.collections.map(\.identifiers), [["a", "z"], ["f"]], "le nouvel album rejoint sa collection")
    }

    @MainActor
    func test_index_libraryChangeWhileClosed_forgetsAndRereadsAtTheNextOpening() async {
        let reader = FakeReader(albums: [album("a", "Vacances")], dates: [date(2026, 8, 1)])
        let index = makeIndex(reader)
        index.load(.filter(.all))
        await waitUntil { !index.marks.isEmpty }
        index.suspend()
        index.libraryDidChange()
        try? await Task.sleep(nanoseconds: 50_000_000)
        XCTAssertEqual(reader.readScopes.count, 1, "fermé, aucune lecture")
        index.load(.filter(.all))
        await waitUntil { reader.readScopes.count == 2 }
        XCTAssertEqual(reader.readScopes.count, 2, "rouvert, ce qui était gardé est relu")
    }

    @MainActor
    func test_index_accessGrantedInThePanel_readsTheScopeAskedBefore() async {
        let reader = FakeReader(albums: [album("a", "Vacances")], dates: [date(2026, 8, 1)])
        var granted = false
        let index = makeIndex(reader, authorized: { granted })
        index.load(.filter(.images))
        try? await Task.sleep(nanoseconds: 50_000_000)
        XCTAssertTrue(reader.readScopes.isEmpty, "aucune lecture, donc aucun prompt, avant l'accès")
        granted = true
        index.authorizationDidChange()
        await waitUntil { !index.collections.isEmpty }
        XCTAssertEqual(reader.readScopes, [.filter(.images)])
        XCTAssertEqual(index.collections.map(\.title), ["Vacances"])
    }

    @MainActor
    func test_index_seeTop_publishesTheVisibleMonth_andAnotherScopeForgetsIt() {
        let index = makeIndex(FakeReader(albums: [], dates: []), authorized: { false })
        index.load(.filter(.all))
        index.see(top: date(2011, 3, 4))
        XCTAssertEqual(index.visibleMonth, "2011-03")
        index.load(.filter(.videos))
        XCTAssertNil(index.visibleMonth)
    }

    // MARK: - La collection choisie suit la photothèque

    @MainActor
    func test_reconcile_collectionKeepsItsNameWithFreshIdentifiers_orFallsWhenItsNameIsGone() {
        let old = ComposerGalleryCollection.merge([album("a", "Vacances")])[0]
        var selection = ComposerDrawerSelection()
        selection.galleryCollection = old
        selection.galleryMark = "2026-08"
        let fresh = ComposerGalleryCollection.merge([album("a", "Vacances"), album("z", "vacances")])
        XCTAssertEqual(selection.reconciledGallery(with: fresh).galleryCollection?.identifiers, ["a", "z"])
        let gone = selection.reconciledGallery(with: ComposerGalleryCollection.merge([album("f", "Famille")]))
        XCTAssertNil(gone.galleryCollection)
        XCTAssertNil(gone.galleryMark)
        XCTAssertEqual(ComposerDrawerSelection().reconciledGallery(with: fresh), ComposerDrawerSelection())
    }

    // MARK: - La grille lit une fenêtre bornée, jamais toute la photothèque

    private final class WindowFetcher: RecentMediaHeadFetching, @unchecked Sendable {
        struct Read: Equatable { let limit: Int; let scope: RecentMediaScope; let before: Date? }
        private let lock = NSLock()
        private var log: [Read] = []
        let pageFull: Bool
        init(pageFull: Bool = false) { self.pageFull = pageFull }
        var observesLibraryChanges: Bool { false }
        var reads: [Read] { lock.withLock { log } }
        func fetchHead(limit: Int) -> [PHAsset] { [] }
        func fetchHead(limit: Int, scope: RecentMediaScope, before: Date?) -> [PHAsset] {
            lock.withLock { log.append(Read(limit: limit, scope: scope, before: before)) }
            return pageFull ? (0..<limit).map { _ in PHAsset() } : []
        }
    }

    @MainActor
    func test_model_loadCollection_readsThatCollection() async {
        let fetcher = WindowFetcher()
        let model = RecentMediaStripModel(fetcher: fetcher, authorizationStatus: { .authorized })
        let vacances = ComposerGalleryCollection.merge([album("a", "Vacances")])[0]
        model.load(scope: .collection(vacances))
        await waitUntil { !fetcher.reads.isEmpty }
        XCTAssertEqual(fetcher.reads.first?.scope, .collection(vacances))
    }

    @MainActor
    func test_model_anchor_readsOnePageStartingAtTheMonth_notTheWholeLibraryAboveIt() async {
        let fetcher = WindowFetcher()
        let model = RecentMediaStripModel(fetcher: fetcher, authorizationStatus: { .authorized })
        model.load()
        await waitUntil { fetcher.reads.count == 1 }
        let month2015 = date(2015, 5, 1)
        model.anchor(before: month2015)
        await waitUntil { fetcher.reads.count == 2 }
        XCTAssertEqual(fetcher.reads.last, .init(limit: RecentMediaStrip.headSampleCount, scope: .filter(.all), before: month2015),
                       "tirer vers 2015 lit 40 médias à partir de mai 2015, pas les 25 000 d'avant")
    }

    @MainActor
    func test_model_dragAcrossManyMonths_neverReadsBeyondTheCeiling() async {
        let fetcher = WindowFetcher(pageFull: true)
        let model = RecentMediaStripModel(fetcher: fetcher, authorizationStatus: { .authorized })
        model.load()
        await waitUntil { model.assets.count == RecentMediaStrip.headSampleCount }
        for year in stride(from: 2026, through: 2010, by: -1) { model.anchor(before: date(year, 1, 1)) }
        await waitUntil { fetcher.reads.last?.before == self.date(2010, 1, 1) }
        XCTAssertEqual(fetcher.reads.count, 3, "un glissé de dix-sept mois : une lecture en vol, une seule relecture coalescée")
        for _ in 0..<20 {
            let count = model.assets.count
            model.extendIfNeeded()
            await waitUntil { model.assets.count != count || count >= RecentMediaPaging.ceiling }
        }
        XCTAssertLessThanOrEqual(fetcher.reads.map(\.limit).max() ?? 0, RecentMediaPaging.ceiling, "le plafond tient")
        XCTAssertLessThanOrEqual(model.assets.count, RecentMediaPaging.ceiling)
    }

    @MainActor
    func test_model_closingThePanel_returnsToTheHead() async {
        let fetcher = WindowFetcher()
        let model = RecentMediaStripModel(fetcher: fetcher, authorizationStatus: { .authorized })
        model.load()
        model.anchor(before: date(2015, 5, 1))
        model.suspend()
        XCTAssertNil(model.anchor, "rouvert, le panneau repart de la tête")
    }

    // MARK: - Le choix gardé par la barre

    @MainActor
    func test_barWiring_markJumpsToItsDatesAndReplaysTheSameMonth_collectionStartsFromTheTop() {
        var selection = ComposerDrawerSelection()
        let binding = Binding(get: { selection }, set: { selection = $0 })
        let index = makeIndex(FakeReader(albums: [], dates: []), authorized: { false })
        let july = mark(2026, 7)
        ComposerGalleryWiring.bar(index: index, selection: binding).onMark(july)
        XCTAssertEqual(selection.galleryJump, RecentMediaJump(start: july.start, end: july.end, token: 1))
        XCTAssertEqual(selection.galleryMark, "2026-07")
        ComposerGalleryWiring.bar(index: index, selection: binding).onMark(july)
        XCTAssertEqual(selection.galleryJump?.token, 2, "le même mois tiré deux fois saute deux fois")
        let vacances = ComposerGalleryCollection.merge([album("a", "Vacances")])[0]
        ComposerGalleryWiring.bar(index: index, selection: binding).onCollection(vacances)
        XCTAssertEqual(selection.galleryCollection, vacances)
        XCTAssertNil(selection.galleryJump)
        XCTAssertNil(selection.galleryMark)
    }

    func test_card_saysTheCountAndHowManyAlbumsAreMerged() {
        let merged = ComposerGalleryCollection.merge([album("a", "Vacances"), album("b", "vacances"), album("c", "Vacances")])[0]
        XCTAssertEqual(ComposerGalleryCollectionCard.headline(collection: merged, total: nil), "Vacances")
        let expectedItems = String(localized: "composer.gallery.items", defaultValue: "\(214) éléments", bundle: .main)
        XCTAssertEqual(ComposerGalleryCollectionCard.headline(collection: merged, total: 214), "Vacances · \(expectedItems)")
        XCTAssertTrue(expectedItems.contains("214"))
        XCTAssertNotEqual(expectedItems, "composer.gallery.items", "la clé est au catalogue")
        let line = ComposerGalleryCollectionCard.mergedLine(count: 3, title: "Vacances")
        XCTAssertTrue(line.contains("3") && line.contains("Vacances"), line)
        XCTAssertNotEqual(line, "composer.gallery.merged")
    }
}
