import XCTest
@testable import Meeshy

/// « Que ce soit le composant qui grandit après son toucher, et de même lors de
/// la fermeture » (#25934) : d'où l'on part, où l'on se referme, et le repli.
final class MediaZoomLawTests: XCTestCase {

    private let grid = MediaZoomLaw.id(.conversation, "a")
    private let neighbour = MediaZoomLaw.id(.conversation, "b")

    // MARK: - L'identité

    func test_id_memePieceSurDeuxSurfaces_resteUnique() {
        let ids = MediaZoomLaw.Surface.allCases.map { MediaZoomLaw.id($0, "m1") }
        XCTAssertEqual(Set(ids).count, MediaZoomLaw.Surface.allCases.count)
        XCTAssertFalse(ids.contains(MediaZoomLaw.nowhere))
    }

    func test_placeID_estCeluiDuPorteurDePleinEcran() {
        XCTAssertEqual(MediaZoomLaw.placeID(latitude: 4.05, longitude: 9.7), MediaZoomLaw.id(.place, "4.05,9.7"))
    }

    // MARK: - L'ouverture

    func test_opening_vignetteALEcran_partDElle() {
        XCTAssertEqual(MediaZoomLaw.opening(from: grid, isOnScreen: { _ in true }, reduceMotion: false), grid)
    }

    func test_opening_sansVignetteVisible_rendLaPresentationHabituelle() {
        XCTAssertNil(MediaZoomLaw.opening(from: grid, isOnScreen: { _ in false }, reduceMotion: false))
        XCTAssertNil(MediaZoomLaw.opening(from: nil, isOnScreen: { _ in true }, reduceMotion: false))
    }

    func test_opening_mouvementReduit_neZoomePas() {
        XCTAssertNil(MediaZoomLaw.opening(from: grid, isOnScreen: { _ in true }, reduceMotion: true))
    }

    // MARK: - La fermeture

    private func closing(_ displayed: String?, sharesLot: Bool, visible: Set<String>) -> String {
        MediaZoomLaw.closing(opening: grid, displayed: displayed, sharesLot: sharesLot,
                             isOnScreen: { visible.contains($0) })
    }

    func test_closing_sansFeuilleter_revientALaVignetteTouchee() {
        XCTAssertEqual(closing(nil, sharesLot: false, visible: []), grid)
        XCTAssertEqual(closing(grid, sharesLot: false, visible: []), grid)
    }

    func test_closing_apresFeuilletage_viseLaPieceMontree() {
        XCTAssertEqual(closing(neighbour, sharesLot: true, visible: [grid, neighbour]), neighbour)
        XCTAssertEqual(closing(neighbour, sharesLot: false, visible: [grid, neighbour]), neighbour)
    }

    func test_closing_pieceCacheeDuMemeLot_revientALaCaseDOuverture() {
        XCTAssertEqual(closing(neighbour, sharesLot: true, visible: [grid]), grid,
                       "la case « +N » et le carrousel cachent la pièce, pas son message")
    }

    func test_closing_pieceDUnAutreMessageHorsEcran_neDesignePasLaMauvaise() {
        XCTAssertEqual(closing(neighbour, sharesLot: false, visible: [grid]), MediaZoomLaw.nowhere)
    }

    // MARK: - La visibilité

    private let viewport = CGRect(x: 0, y: 0, width: 390, height: 844)

    func test_isUsable_vignetteEntiere() {
        XCTAssertTrue(MediaZoomLaw.isUsable(frame: CGRect(x: 20, y: 200, width: 120, height: 120), in: viewport))
    }

    func test_isUsable_horsEcranOuEnLisere_nEstPasUneSource() {
        XCTAssertFalse(MediaZoomLaw.isUsable(frame: CGRect(x: 20, y: 900, width: 120, height: 120), in: viewport))
        XCTAssertFalse(MediaZoomLaw.isUsable(frame: CGRect(x: 20, y: -115, width: 120, height: 120), in: viewport))
        XCTAssertFalse(MediaZoomLaw.isUsable(frame: .zero, in: viewport))
    }

    func test_isUsable_carteHauteAMoitieVisible() {
        XCTAssertTrue(MediaZoomLaw.isUsable(frame: CGRect(x: 0, y: 700, width: 390, height: 1200), in: viewport))
    }

    // MARK: - Le réel grandit depuis sa carte

    private let screen = CGSize(width: 390, height: 844)
    private let card = CGRect(x: 12, y: 200, width: 366, height: 457)

    private func pose(_ progress: Double, card: CGRect?, reduceMotion: Bool = false) -> ReelGrowth.Pose {
        ReelGrowth.pose(progress: progress, card: card, cardRadius: 20, screen: screen, reduceMotion: reduceMotion)
    }

    func test_pose_depart_epouseLaCarte() {
        let start = pose(0, card: card)
        XCTAssertEqual(start.window.width * start.scale, card.width, accuracy: 0.01)
        XCTAssertEqual(start.window.height * start.scale, card.height, accuracy: 0.01)
        XCTAssertEqual(start.cornerRadius * start.scale, 20, accuracy: 0.01)
        XCTAssertEqual(start.center.x, card.midX, accuracy: 0.01)
        XCTAssertEqual(start.center.y, card.midY, accuracy: 0.01)
        XCTAssertEqual(start.opacity, 0)
    }

    func test_pose_arrivee_estLePleinEcranSansReste() {
        for origin in [card, nil] {
            let end = pose(1, card: origin)
            XCTAssertEqual(end.window.width, screen.width, accuracy: 0.01)
            XCTAssertEqual(end.window.height, screen.height, accuracy: 0.01)
            XCTAssertEqual(end.cornerRadius, 0, accuracy: 0.01)
            XCTAssertEqual(end.scale, 1, accuracy: 0.001)
            XCTAssertEqual(end.opacity, 1)
        }
    }

    func test_pose_laFenetreNeDebordeJamaisLeLecteur() {
        for step in 0...10 {
            let mid = pose(Double(step) / 10, card: card)
            XCTAssertLessThanOrEqual(mid.window.width, screen.width + 0.01)
            XCTAssertLessThanOrEqual(mid.window.height, screen.height + 0.01)
        }
    }

    func test_pose_sansCarte_seRetireEnFondu() {
        let gone = pose(0, card: nil)
        XCTAssertEqual(gone.scale, ReelGrowth.recededScale)
        XCTAssertEqual(gone.opacity, 0)
    }

    func test_pose_mouvementReduit_estUnFonduSansDeplacement() {
        let mid = pose(0.5, card: card, reduceMotion: true)
        XCTAssertEqual(mid.window, screen)
        XCTAssertEqual(mid.scale, 1)
        XCTAssertEqual(mid.opacity, 0.5)
    }

    // MARK: - Le relais de la pièce montrée

    @MainActor
    func test_focus_suitLaPieceMontree_etSOublieALOuvertureSuivante() {
        let focus = MediaZoomFocus()
        focus.begin(surface: .conversation, sharesLot: { _ in false })
        focus.show("b")
        XCTAssertEqual(focus.closing(opening: grid), MediaZoomLaw.nowhere, "aucune vignette n'est montée ici")
        focus.begin(surface: .conversation, sharesLot: { _ in false })
        XCTAssertEqual(focus.closing(opening: grid), grid)
    }

    // MARK: - Le registre

    @MainActor
    func test_registre_celluleRecyclee_changeDePiece() {
        let host = UIViewController()
        host.view.frame = viewport
        let anchor = MediaZoomAnchorView(frame: CGRect(x: 10, y: 10, width: 100, height: 100))
        host.view.addSubview(anchor)
        let first = "test-recycle:1", second = "test-recycle:2"

        anchor.carry(first)
        XCTAssertTrue(MediaZoomAnchors.shared.isOnScreen(first))
        anchor.carry(second)
        XCTAssertFalse(MediaZoomAnchors.shared.isOnScreen(first))
        XCTAssertTrue(MediaZoomAnchors.shared.isOnScreen(second))
        anchor.removeFromSuperview()
        XCTAssertFalse(MediaZoomAnchors.shared.isOnScreen(second), "une cellule en réserve n'est plus à l'écran")
        anchor.carry(nil)
    }

    @MainActor
    func test_registre_filEteintSousLeLecteur_nEstUneCibleQuALaFermeture() {
        let host = UIViewController()
        host.view.frame = viewport
        let feed = UIView(frame: viewport)
        feed.alpha = 0
        host.view.addSubview(feed)
        let anchor = MediaZoomAnchorView(frame: CGRect(x: 10, y: 10, width: 100, height: 100))
        feed.addSubview(anchor)

        XCTAssertNil(anchor.usableHost)
        XCTAssertNotNil(anchor.host(evenDimmed: true))
    }

    // MARK: - Le câblage

    private func source(_ path: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/" + path))
    }

    func test_chaqueVignetteTouchable_estUneSource() throws {
        let sources: [(String, String)] = [
            ("Main/Views/Bubble/BubbleStandardLayout+Media.swift", "MediaZoomLaw.id(.conversation, attachment.id)"),
            ("Main/Views/Bubble/BubbleCarouselView.swift", "MediaZoomLaw.id(.conversation, attachment.id)"),
            ("Focal/Row/FocalAttachmentBlock.swift", "MediaZoomLaw.id(.conversation, attachment.id)"),
            ("Main/Views/ConversationMediaViews.swift", "MediaZoomLaw.id(.audio, attachment.id)"),
            ("Main/Components/MediaHub/ConversationMediaHubView.swift", "MediaZoomLaw.id(.hub, $0.id)"),
            ("Main/Views/FeedPostCard+Media.swift", "MediaZoomLaw.id(.post, media.id)"),
            ("Main/Views/FeedPostCardCarousel.swift", "MediaZoomLaw.id(.post, media[index].id)"),
            ("Main/Views/PostDetailView+Media.swift", "MediaZoomLaw.id(.detail, media.id)"),
            ("Main/Views/CommentMediaView.swift", "MediaZoomLaw.id(.comment, media.id)"),
            ("Main/Views/FeedPostLocationView.swift", "MediaZoomSource.place(place"),
            ("Main/Views/FeedPostCard.swift", "MediaZoomSource.publication(post.id"),
            ("Main/Views/FeedPostRow.swift", "MediaZoomSource.publication(post.id"),
            ("Main/Views/RootViewComponents.swift", "MediaZoomSource.publication(post.id"),
        ]
        for (path, needle) in sources {
            XCTAssertTrue(try source(path).contains(needle), path)
        }
    }

    func test_lePleinEcran_ditLaPieceQuIlMontre() throws {
        XCTAssertTrue(try source("Main/Views/ConversationMediaGalleryView+PageLifecycle.swift").contains("zoomFocus?.show(newID)"))
        XCTAssertTrue(try source("Main/Views/AudioFullscreenView.swift").contains("zoomFocus?.show("))
        XCTAssertTrue(try source("Main/Views/ReelsPlayerView.swift").contains("noteDisplayed(newId)"))
    }

    func test_laSourceDOuverture_estFigeeALaNaissanceDuContenu() throws {
        let cover = try source("Main/Views/MediaZoom/ZoomCover.swift")
        XCTAssertTrue(cover.contains("@State private var opening: String?"),
                      "changer de branche en plein écran recréerait le contenu et couperait la lecture")
    }
}
