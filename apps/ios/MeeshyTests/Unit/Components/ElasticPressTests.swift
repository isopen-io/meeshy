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
        let story = try AppSourceGuard.unit("Meeshy/Features/Stories/Views/StoryRepostEmbedCell.swift")
        XCTAssertTrue(body.contains(".modifier(ElasticPress())"))
        XCTAssertTrue(story.contains(".modifier(ElasticPress())"))

        for path in ["Meeshy/Features/Main/Views/FeedRepostQuoteCard.swift",
                     "Meeshy/Features/Main/Views/ReelRepostEmbedCell.swift",
                     "Meeshy/Features/Main/Views/PostDetailView+RepostEmbed.swift"] {
            let source = try AppSourceGuard.unit(path)
            XCTAssertTrue(source.contains(".buttonStyle(ElasticPressButtonStyle())"), path)
        }
    }

    func test_thePress_isObservedByASimultaneousGesture_neverAConsumingOne() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ElasticPress.swift")

        XCTAssertTrue(source.contains(".simultaneousGesture("))
        XCTAssertFalse(source.contains(".highPriorityGesture("))
        XCTAssertFalse(source.contains(".onTapGesture"))
    }
}
