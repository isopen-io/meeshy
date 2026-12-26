import XCTest
import SwiftUI
@testable import Meeshy

/// Les lois de la Galerie du panneau d'ajout : le cercle sélectionne sans
/// joindre et monte la feuille (#25154), la densité de 1 à 8 et la vidéo en
/// ligne à une image par rangée (#25156), la recherche par date ou par album.
final class RecentMediaGridLawsTests: XCTestCase {

    // MARK: - Le cercle sélectionne, il ne joint rien (#25154)

    func test_tapCircle_outsideSelection_entersSelectionWithThatMedia() {
        var selection = RecentMediaSelection()
        XCTAssertTrue(selection.tapCircle("a"))
        XCTAssertTrue(selection.isActive)
        XCTAssertEqual(selection.ids, ["a"])
    }

    func test_tapCircle_inSelection_togglesTheMedia() {
        var selection = RecentMediaSelection()
        selection.tapCircle("a")
        selection.tapCircle("b")
        XCTAssertEqual(selection.ids, ["a", "b"])
        selection.tapCircle("a")
        XCTAssertEqual(selection.ids, ["b"])
        XCTAssertTrue(selection.isActive, "désélectionner garde la sélection ouverte")
    }

    func test_tapCircle_atTheCap_isRefused() {
        var selection = RecentMediaSelection()
        selection.cap = 1
        selection.tapCircle("a")
        XCTAssertFalse(selection.tapCircle("b"))
        XCTAssertEqual(selection.ids, ["a"])
    }

    func test_circleTarget_is44pt_neverMoreThanHalfTheTile() {
        XCTAssertEqual(RecentMediaDensity.circleTarget(cell: 120), 44)
        XCTAssertEqual(RecentMediaDensity.circleTarget(cell: 40), 22, accuracy: 0.001)
        XCTAssertEqual(RecentMediaDensity.circleTarget(cell: -3), 0)
    }

    // MARK: - Le cran de la sélection : au moins 4/5 de la fenêtre

    private func barDetents(window: CGFloat = 900, safeTop: CGFloat = 59, chrome: CGFloat = 64,
                            gallery: Bool = true, hostZone: CGFloat? = nil) -> ComposerPanelDetents {
        .forComposer(lastKeyboardHeight: 300, contentFloor: 0, windowHeight: window, safeAreaTop: safeTop,
                     safeAreaBottom: 34, measuredChrome: chrome, offersGallery: gallery, hostZone: hostZone)
    }

    func test_selectionDetent_isTheLargeWhenItsZoneReachesFourFifths() {
        let detents = barDetents()
        XCTAssertEqual(detents.selectionDetent, .large, "la grande porte la zone à 90 % : elle suffit")
        XCTAssertGreaterThanOrEqual(detents.height(.large) + 64, 900 * ComposerPanelDetents.selectionZoneRatio)
    }

    func test_selectionDetent_climbsToTheWholeGallery_whenTheLargeStaysShort() {
        let detents = barDetents(hostZone: 600)
        XCTAssertEqual(detents.selectionDetent, .whole, "un en-tête haut laisse la grande sous 4/5")
    }

    func test_selectionDetent_withoutGallery_fallsBackToTheLarge() {
        XCTAssertEqual(barDetents(gallery: false, hostZone: 600).selectionDetent, .large)
    }

    func test_selectionDetent_onlyRaisesThePanel() {
        let detents = barDetents()
        XCTAssertEqual(ComposerPanelDetent.whole.raised(to: detents.selectionDetent), .whole)
        XCTAssertEqual(ComposerPanelDetent.medium.raised(to: detents.selectionDetent), .large)
    }

    // MARK: - Les options de la sélection

    func test_options_sendLeads_whenTheHostSends() {
        let options = RecentMediaSelectionOptions.of(count: 3, offersKernel: true, offersSend: true, isBusy: false)
        XCTAssertEqual(options.options, [.send, .add, .kernel, .cancel])
        XCTAssertEqual(options.primary, .send)
    }

    func test_options_sendIsAbsent_neverGreyed_whenTheHostCannotSend() {
        let options = RecentMediaSelectionOptions.of(count: 3, offersKernel: false, offersSend: false, isBusy: false)
        XCTAssertEqual(options.options, [.add, .cancel])
        XCTAssertEqual(options.primary, .add)
    }

    func test_options_waitForAMedia_andForTheWorkInFlight_butCancelAlwaysWorks() {
        let empty = RecentMediaSelectionOptions.of(count: 0, offersKernel: true, offersSend: true, isBusy: false)
        XCTAssertFalse(empty.isEnabled(.send))
        XCTAssertTrue(empty.isEnabled(.cancel))
        let busy = RecentMediaSelectionOptions.of(count: 2, offersKernel: true, offersSend: true, isBusy: true)
        XCTAssertFalse(busy.isEnabled(.kernel))
        XCTAssertTrue(busy.isEnabled(.cancel))
    }

    func test_band_showsInSelection_orWhenTheSheetIsExpanded() {
        XCTAssertFalse(RecentMediaBandLaw.shows(selectionActive: false, expanded: false))
        XCTAssertTrue(RecentMediaBandLaw.shows(selectionActive: true, expanded: false))
        XCTAssertTrue(RecentMediaBandLaw.shows(selectionActive: false, expanded: true))
    }

    /// #26511 : ce qui se tient à droite de la recherche prend la place de la densité.
    func test_band_densityYieldsToWhatStandsRightOfTheSearch() {
        XCTAssertTrue(RecentMediaBandLaw.showsDensity(selectionActive: false, hasVerb: false))
        XCTAssertFalse(RecentMediaBandLaw.showsDensity(selectionActive: true, hasVerb: false))
        XCTAssertFalse(RecentMediaBandLaw.showsDensity(selectionActive: false, hasVerb: true))
    }

    /// #26511 : la sélection reste À DROITE de la recherche, sur une seule rangée, de l'iPhone étroit au très grand texte.
    @MainActor
    func test_band_selection_staysOnOneRow() {
        for width in [320, 402] as [CGFloat] {
            for size in [DynamicTypeSize.large, .accessibility3] {
                XCTAssertEqual(bandHeight(selected: 12, width: width, size: size),
                               bandHeight(selected: 0, width: width, size: size), accuracy: 1, "\(width) pt, \(size)")
            }
        }
    }

    /// #26555 : les glyphes à place fixe suivent le texte, puis s'arrêtent avant de déborder sur leur voisin.
    @MainActor
    func test_fixedPlaces_stopGrowingBeforeTheirEdge() throws {
        let controls: [(String, AnyView)] = [
            ("densité", AnyView(RecentMediaDensityControl(session: RecentMediaGridSession()))),
            ("rang", AnyView(ComposerSelectionBadge(number: 12, tint: .indigo))),
            ("ajouter", AnyView(ComposerPlusButton(isOpen: false, count: 0, tint: .indigo, iconColor: .primary, rotation: 0, action: {}))),
            ("clavier", AnyView(ComposerPlusButton(isOpen: true, count: 0, tint: .indigo, iconColor: .primary, rotation: 0, action: {}))),
        ]
        for (name, control) in controls {
            let photos = try [DynamicTypeSize.xSmall, .xxxLarge, .accessibility5].map { type in
                let scene = VStack { Text(verbatim: name).dynamicTypeSize(.large); control.dynamicTypeSize(type) }
                let screen = RenderedScreen(scene, size: CGSize(width: 200, height: 160), hostSafeArea: false)
                defer { screen.dismount() }
                return try Self.grays(XCTUnwrap(screen.snapshotPNG()))
            }
            let grown = Self.moved(photos[0], photos[1])
            XCTAssertGreaterThan(grown, 40, "\(name) : le glyphe suit le texte")
            XCTAssertLessThan(Self.moved(photos[1], photos[2]), grown / 4, "\(name) : au-delà, il déborderait")
        }
    }

    /// Les points nettement différents d'une photo à l'autre : le verre ne se peint jamais deux fois à l'octet près.
    private static func moved(_ one: [UInt8], _ other: [UInt8]) -> Int {
        zip(one, other).filter { abs(Int($0) - Int($1)) > 40 }.count
    }

    private static func grays(_ png: Data) throws -> [UInt8] {
        let image = try XCTUnwrap(UIImage(data: png)?.cgImage)
        var pixels = [UInt8](repeating: 0, count: image.width * image.height)
        let context = try XCTUnwrap(CGContext(data: &pixels, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: image.width,
                                              space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue))
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        return pixels
    }

    func test_galleryGlyphs_areHeldInTheirPlace() throws {
        for (file, count) in [("RecentMediaGridBand", 4), ("RecentMediaCell", 2), ("RecentMediaStrip", 1)] {
            let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/\(file).swift"))
            XCTAssertEqual(source.components(separatedBy: ".modifier(DiscGlyphScale())").count - 1, count, file)
        }
    }

    @MainActor
    private func bandHeight(selected: Int, width: CGFloat, size: DynamicTypeSize) -> CGFloat {
        let session = RecentMediaGridSession()
        (0..<selected).forEach { session.selection.tapCircle("m\($0)") }
        let wiring = RecentMediaGridBandWiring(session: session, expanded: true, offersKernel: true, sendsSelection: true,
                                               onSearch: { _ in }, collections: [])
        let host = UIHostingController(rootView: RecentMediaGridBand(wiring: wiring, tint: .indigo).dynamicTypeSize(size))
        return host.sizeThatFits(in: CGSize(width: width, height: 1_000)).height
    }

    func test_stripHeader_yieldsToTheBand_whenThePanelServesIt() {
        XCTAssertEqual(RecentMediaStripHeader.of(confirmsWithHostVerb: false, selectionActive: true, servesBand: true), .none)
        XCTAssertEqual(RecentMediaStripHeader.of(confirmsWithHostVerb: false, selectionActive: true, servesBand: false), .selectionBar)
    }

    // MARK: - La densité de 1 à 8 (#25156)

    func test_density_isBoundedFromOneToEight() {
        XCTAssertEqual(RecentMediaDensity.clamped(0), 1)
        XCTAssertEqual(RecentMediaDensity.clamped(12), 8)
        XCTAssertEqual(RecentMediaDensity.more(8), 8)
        XCTAssertEqual(RecentMediaDensity.fewer(1), 1)
        XCTAssertFalse(RecentMediaDensity.offersMore(8))
        XCTAssertFalse(RecentMediaDensity.offersFewer(1))
        XCTAssertTrue(RecentMediaDensity.offersMore(4) && RecentMediaDensity.offersFewer(4))
    }

    func test_density_storedValue_defaultsToFour() {
        XCTAssertEqual(RecentMediaDensity.stored(0), 4, "jamais réglée")
        XCTAssertEqual(RecentMediaDensity.stored(2), 2)
        XCTAssertEqual(RecentMediaDensity.stored(40), 8)
    }

    func test_pinch_stepsByPalier_progressiveAndCancellable() {
        XCTAssertEqual(RecentMediaDensity.columns(from: 4, scale: 1), 4, "revenu au départ, rien ne change")
        XCTAssertEqual(RecentMediaDensity.columns(from: 4, scale: 1.1), 4, "un frémissement ne franchit aucun palier")
        XCTAssertEqual(RecentMediaDensity.columns(from: 4, scale: 1.4), 3)
        XCTAssertEqual(RecentMediaDensity.columns(from: 4, scale: 2), 2, "écarter ×2 divise les colonnes par deux")
        XCTAssertEqual(RecentMediaDensity.columns(from: 4, scale: 0.5), 8, "rapprocher ×2 les double")
        XCTAssertEqual(RecentMediaDensity.columns(from: 4, scale: 10), 1)
        XCTAssertEqual(RecentMediaDensity.columns(from: 4, scale: 0), 4, "une échelle absurde ne change rien")
    }

    func test_pinchAnchor_isTheTileUnderTheFingers_atTheirHeight() {
        let frames: [Int: CGRect] = [10: CGRect(x: 0, y: 0, width: 100, height: 100),
                                     11: CGRect(x: 0, y: 110, width: 100, height: 100)]
        let anchor = RecentMediaPinchAnchor.at(CGPoint(x: 50, y: 150), frames: frames, viewport: 300)
        XCTAssertEqual(anchor?.rank, 11)
        XCTAssertEqual(anchor?.height ?? 0, 0.5, accuracy: 0.001)
    }

    func test_pinchAnchor_betweenTiles_takesTheNearest() {
        let frames: [Int: CGRect] = [3: CGRect(x: 0, y: 0, width: 100, height: 100),
                                     4: CGRect(x: 0, y: 200, width: 100, height: 100)]
        XCTAssertEqual(RecentMediaPinchAnchor.at(CGPoint(x: 50, y: 230), frames: frames, viewport: 400)?.rank, 4)
        XCTAssertNil(RecentMediaPinchAnchor.at(.zero, frames: [:], viewport: 400))
    }

    @MainActor
    func test_session_keepsTheDensity_fromOneOpeningToTheNext() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "RecentMediaGridLawsTests.density"))
        defaults.removePersistentDomain(forName: "RecentMediaGridLawsTests.density")
        let first = RecentMediaGridSession(defaults: defaults)
        XCTAssertEqual(first.columns, 4)
        first.showFewerImages()
        first.showFewerImages()
        XCTAssertEqual(first.columns, 2)
        XCTAssertEqual(RecentMediaGridSession(defaults: defaults).columns, 2, "rouverte, la Galerie garde sa densité")
        first.showMoreImages()
        XCTAssertEqual(first.columns, 3, "« Plus d'images » ajoute une colonne")
    }

    @MainActor
    func test_session_resetOnAppear_startsFromWhatTheHostAttached() {
        let session = RecentMediaGridSession(defaults: UserDefaults(suiteName: "RecentMediaGridLawsTests.reset") ?? .standard)
        session.selection.tapCircle("a")
        session.query = "mai"
        session.reset(cap: 5, committed: ["z"], activated: false)
        XCTAssertFalse(session.selection.isActive)
        XCTAssertEqual(session.selection.committed, ["z"])
        XCTAssertEqual(session.selection.cap, 5)
        XCTAssertEqual(session.query, "")
    }

    @MainActor
    func test_session_ask_replaysTheSameOptionTouchedTwice() {
        let session = RecentMediaGridSession(defaults: UserDefaults(suiteName: "RecentMediaGridLawsTests.ask") ?? .standard)
        session.ask(.send)
        let first = session.request
        session.ask(.send)
        XCTAssertEqual(session.request?.option, .send)
        XCTAssertNotEqual(session.request, first)
    }

    // MARK: - La vidéo en ligne, une seule à la fois

    func test_videoControls_areServedAtOneImagePerRowOnly() {
        XCTAssertTrue(RecentMediaDensity.servesVideoControls(columns: 1, isVideo: true))
        XCTAssertFalse(RecentMediaDensity.servesVideoControls(columns: 2, isVideo: true))
        XCTAssertFalse(RecentMediaDensity.servesVideoControls(columns: 1, isVideo: false))
    }

    func test_inlinePlayback_oneVideoAtATime_andTheCurrentOnePauses() {
        var playback = RecentMediaInlinePlayback()
        playback.toggle("a")
        XCTAssertTrue(playback.isPlaying("a"))
        playback.toggle("b")
        XCTAssertFalse(playback.isPlaying("a"), "lancer une vidéo arrête la précédente")
        XCTAssertTrue(playback.isPlaying("b"))
        playback.toggle("b")
        XCTAssertFalse(playback.isPlaying("b"))
        XCTAssertEqual(playback.current, "b", "la vidéo en pause reste la vidéo en cours")
        playback.columnsChanged(to: 2)
        XCTAssertNil(playback.current, "quitter l'image par rangée arrête tout")
    }

    func test_inlineSeek_isBoundedToTheVideo() {
        XCTAssertEqual(RecentMediaInlinePlayback.seek(from: 5, by: -10, duration: 30), 0)
        XCTAssertEqual(RecentMediaInlinePlayback.seek(from: 25, by: 10, duration: 30), 30)
        XCTAssertEqual(RecentMediaInlinePlayback.seek(from: 25, by: 10, duration: nil), 35)
        XCTAssertEqual(RecentMediaInlinePlayback.seek(from: 25, by: 10, duration: .nan), 35)
    }

    // MARK: - Une revalidation compare un coût constant

    func test_comparedRanks_coverTheEnds_inAConstantBudget() {
        XCTAssertEqual(RecentMediaRollLaw.comparedRanks(count: 0), [])
        XCTAssertEqual(RecentMediaRollLaw.comparedRanks(count: 3), [0, 1, 2])
        let ranks = RecentMediaRollLaw.comparedRanks(count: 30_000)
        XCTAssertEqual(ranks.count, 16, "30 000 médias : 16 rangs lus, pas 30 000")
        XCTAssertEqual(ranks.first, 0)
        XCTAssertEqual(ranks.last, 29_999)
        XCTAssertEqual(ranks, ranks.sorted())
    }

    // MARK: - La recherche : une date, une puce, un album

    private let paris: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Paris") ?? .current
        return calendar
    }()

    private func day(_ year: Int, _ month: Int, _ day: Int = 1) -> Date {
        paris.date(from: DateComponents(year: year, month: month, day: day)) ?? .distantPast
    }

    private func match(_ query: String, collections: [ComposerGalleryCollection] = [],
                       locale: String = "fr_FR", now: Date? = nil) -> RecentMediaSearchMatch? {
        RecentMediaSearch.match(query, collections: collections, calendar: paris,
                                locale: Locale(identifier: locale), now: now ?? day(2026, 12, 20))
    }

    func test_search_monthAndYear_jumpsToThatMonth() {
        XCTAssertEqual(match("mai 2025"), .period(start: day(2025, 5), end: day(2025, 6)))
        XCTAssertEqual(match("Août 2024"), .period(start: day(2024, 8), end: day(2024, 9)), "casse et accents ne comptent pas")
        XCTAssertEqual(match("aout 2024"), .period(start: day(2024, 8), end: day(2024, 9)))
    }

    func test_search_yearAlone_coversTheYear_monthAlone_isItsLatestPastOccurrence() {
        XCTAssertEqual(match("2023"), .period(start: day(2023, 1), end: day(2024, 1)))
        XCTAssertEqual(match("mai", now: day(2026, 3, 1)), .period(start: day(2025, 5), end: day(2025, 6)),
                       "en mars, « mai » est celui de l'an passé")
        XCTAssertEqual(match("février", now: day(2026, 3, 1)), .period(start: day(2026, 2), end: day(2026, 3)))
    }

    func test_search_mediaKind_choosesItsChip() {
        XCTAssertEqual(match(RecentMediaFilter.videos.label), .filter(.videos))
        let prefix = String(RecentMediaFilter.videos.label.prefix(4))
        XCTAssertEqual(match(prefix), .filter(.videos), "trois lettres suffisent")
    }

    func test_search_albumName_choosesTheCollection() {
        let vacances = ComposerGalleryCollection.merge([ComposerGalleryAlbum(id: "a", title: "Vacances d'été", count: 3)])
        XCTAssertEqual(match("vacan", collections: vacances), .collection(chipId: vacances[0].chipId))
        XCTAssertNil(match("va", collections: vacances), "deux lettres ne désignent rien")
        XCTAssertNil(match("   ", collections: vacances))
    }

    func test_search_monthNamesFollowTheLocale() {
        XCTAssertEqual(match("may 2025", locale: "en_US"), .period(start: day(2025, 5), end: day(2025, 6)))
    }

    /// « [ ] », entre − et +, ramène la taille d'origine ; il se tait quand on y est déjà.
    func test_density_standard_isOfferedOnlyAwayFromIt() {
        XCTAssertFalse(RecentMediaDensity.offersStandard(RecentMediaDensity.standard))
        XCTAssertTrue(RecentMediaDensity.offersStandard(1))
        XCTAssertTrue(RecentMediaDensity.offersStandard(8))
    }

    @MainActor
    func test_session_showStandardImages_returnsToTheOriginalDensity_andKeepsIt() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "recent-media-standard-\(UUID().uuidString)"))
        let session = RecentMediaGridSession(defaults: defaults)
        session.setColumns(7)
        session.showStandardImages()
        XCTAssertEqual(session.columns, RecentMediaDensity.standard)
        XCTAssertEqual(RecentMediaGridSession(defaults: defaults).columns, RecentMediaDensity.standard)
    }
}
