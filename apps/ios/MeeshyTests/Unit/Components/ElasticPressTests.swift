import XCTest
import SwiftUI
@testable import Meeshy

/// **#22421 — le toucher élastique des cartes de contenu repartagé** : la carte s'enfonce à 0,96 et rebondit au
/// relâché ; sous « Réduire les animations », elle s'estompe sans bouger.
@MainActor
final class ElasticPressTests: XCTestCase {

    func test_scale_pressed_sinksTo96Percent() {
        XCTAssertEqual(ElasticPressLaw.scale(pressed: true, reduceMotion: false), 0.96, accuracy: 0.0001)
        XCTAssertEqual(ElasticPressLaw.scale(pressed: false, reduceMotion: false), 1)
    }

    func test_scale_underReduceMotion_neverMoves() {
        XCTAssertEqual(ElasticPressLaw.scale(pressed: true, reduceMotion: true), 1)
        XCTAssertEqual(ElasticPressLaw.scale(pressed: false, reduceMotion: true), 1)
    }

    func test_scale_honoursTheScaleOfItsHost() {
        XCTAssertEqual(ElasticPressLaw.scale(pressed: true, reduceMotion: false, pressedScale: 0.9), 0.9, accuracy: 0.0001)
    }

    func test_opacity_fadesOnlyUnderReduceMotion() {
        XCTAssertEqual(ElasticPressLaw.opacity(pressed: true, reduceMotion: true), 0.85, accuracy: 0.0001)
        XCTAssertEqual(ElasticPressLaw.opacity(pressed: true, reduceMotion: false), 1)
        XCTAssertEqual(ElasticPressLaw.opacity(pressed: false, reduceMotion: true), 1)
    }

    func test_springs_sinkFast_andBounceBack() {
        XCTAssertEqual(ElasticPressLaw.pressResponse, 0.18)
        XCTAssertEqual(ElasticPressLaw.pressDamping, 0.8)
        XCTAssertEqual(ElasticPressLaw.releaseResponse, 0.34)
        XCTAssertEqual(ElasticPressLaw.releaseDamping, 0.5)
        XCTAssertEqual(ElasticPressLaw.settle(pressed: true), .spring(response: 0.18, dampingFraction: 0.8))
        XCTAssertEqual(ElasticPressLaw.settle(pressed: false), .spring(response: 0.34, dampingFraction: 0.5))
    }

    func test_holds_aStillFinger_andLetsGoOnceItTravels() {
        XCTAssertTrue(ElasticPressLaw.holds(translation: .zero))
        XCTAssertTrue(ElasticPressLaw.holds(translation: CGSize(width: 4, height: -6)))
        XCTAssertFalse(ElasticPressLaw.holds(translation: CGSize(width: 0, height: 24)), "un défilement relâche l'appui")
        XCTAssertFalse(ElasticPressLaw.holds(translation: CGSize(width: -30, height: 0)), "un balayage relâche l'appui")
    }

    func test_theCard_andEveryRepostCardOfTheFeed_answerThePress() throws {
        let body = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCardBody.swift")
        let story = try AppSourceGuard.unit("Meeshy/Features/Main/Views/FeedSceneAutoplay.swift")
        XCTAssertTrue(body.contains(".modifier(ElasticPress())"))
        XCTAssertTrue(story.contains("OpensCard(isEnabled: onTap != nil) { onTap?() }"), "la story repartagée")

        // Le bouton de la carte agit APRÈS son rebond (#25231) : `CardBounceButton` sous `ElasticPress`.
        for path in ["Meeshy/Features/Main/Views/FeedRepostQuoteCard.swift",
                     "Meeshy/Features/Main/Views/ReelRepostEmbedCell.swift",
                     "Meeshy/Features/Main/Views/PostDetailView+RepostEmbed.swift"] {
            let source = try AppSourceGuard.unit(path)
            XCTAssertTrue(source.contains("CardBounceButton(action:"), path)
            XCTAssertTrue(source.contains(".modifier(ElasticPress())"), path)
        }
    }

    func test_thePress_isObservedByASimultaneousGesture_neverAConsumingOne() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ElasticPress.swift")

        XCTAssertTrue(source.contains(".simultaneousGesture("))
        XCTAssertFalse(source.contains(".highPriorityGesture("))
        XCTAssertFalse(source.contains(".onTapGesture"))
    }

    // MARK: - Rebondir, puis ouvrir (#25176)

    /// L'ouverture part au sommet du dépassement, après l'instant où la carte reste enfoncée, et sous le seuil de
    /// 300 ms d'une action.
    func test_openDelay_waitsForTheBounce_underTheActionBudget() {
        let delay = ElasticPressLaw.openDelay(reduceMotion: false)
        XCTAssertGreaterThan(delay, ElasticPressLaw.tapHold)
        XCTAssertGreaterThanOrEqual(delay - ElasticPressLaw.tapHold, ElasticPressLaw.releaseResponse / 2)
        XCTAssertLessThan(delay, 0.3)
    }

    func test_openDelay_underReduceMotion_opensAtOnce() {
        XCTAssertEqual(ElasticPressLaw.openDelay(reduceMotion: true), 0)
    }

    /// La carte qui s'enfonce pose le rebond pour ce qu'elle contient ; éteinte, elle n'en pose aucun.
    func test_thePress_offersItsBounceToWhatItWraps() throws {
        let press = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Components/ElasticPress.swift"))
        XCTAssertTrue(press.contains(".environment(\\.cardBounce, isEnabled ? CardBounceAction(run: bounceThenOpen) : nil)"))
        XCTAssertTrue(press.contains("isPressed || isBouncing"))
    }
}
