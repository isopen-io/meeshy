import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// #24912 — la fiche ouverte lit l'humeur de la racine qui suit les statuts, et apprend chaque changement, y compris
/// quand la racine se déclare après l'ouverture.
@MainActor
final class LiveProfileMoodsTests: XCTestCase {

    func test_mood_followedSource_servesItsMood() {
        let sut = LiveProfileMoods()
        sut.follow(mood: { $0 == "u-bob" ? "🎉" : nil }, changes: Empty().eraseToAnyPublisher())

        XCTAssertEqual(sut.mood(of: "u-bob"), "🎉")
        XCTAssertNil(sut.mood(of: "u-alice"))
    }

    func test_moodTap_followedSource_servesItsTap_andNothingWithoutAMood() {
        let sut = LiveProfileMoods()
        var touched: CGPoint?
        sut.follow(mood: { $0 == "u-bob" ? "🎉" : nil },
                   tap: { $0 == "u-bob" ? { touched = $0 } : nil },
                   changes: Empty().eraseToAnyPublisher())

        sut.moodTap(of: "u-bob")?(CGPoint(x: 3, y: 4))

        XCTAssertEqual(touched, CGPoint(x: 3, y: 4), "toucher l'humeur d'une fiche ouverte la déplie comme partout")
        XCTAssertNil(sut.moodTap(of: "u-alice"))
    }

    func test_moodTap_noSourceYet_isNil() {
        XCTAssertNil(LiveProfileMoods().moodTap(of: "u-bob"))
    }

    func test_moodChanges_sourceDeclaredAfterTheSheetSubscribed_isHeard() {
        let sut = LiveProfileMoods()
        var heard = 0
        let watch = sut.moodChanges().sink { heard += 1 }

        let statuses = PassthroughSubject<Void, Never>()
        sut.follow(mood: { _ in "🎉" }, changes: statuses.eraseToAnyPublisher())
        statuses.send(())

        XCTAssertEqual(heard, 1, "la source qui arrive après l'ouverture fait entendre ses changements")
        watch.cancel()
    }

    func test_moodChanges_sourceDeclaredBeforeTheSheetSubscribed_isHeard() {
        let sut = LiveProfileMoods()
        let statuses = PassthroughSubject<Void, Never>()
        sut.follow(mood: { _ in "🎉" }, changes: statuses.eraseToAnyPublisher())
        var heard = 0
        let watch = sut.moodChanges().sink { heard += 1 }

        XCTAssertEqual(heard, 0, "rien ne s'annonce à l'abonnement")
        statuses.send(())

        XCTAssertEqual(heard, 1)
        watch.cancel()
    }

    func test_moodChanges_noSourceYet_saysNothing() {
        let sut = LiveProfileMoods()
        var heard = 0
        let watch = sut.moodChanges().sink { heard += 1 }

        XCTAssertEqual(heard, 0)
        watch.cancel()
    }
}
