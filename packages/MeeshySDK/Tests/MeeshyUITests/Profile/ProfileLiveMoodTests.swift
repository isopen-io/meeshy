import Combine
import XCTest
import MeeshySDK
@testable import MeeshyUI

/// #24912 — l'humeur de la fiche ouverte suit la source vivante de l'app : une humeur posée ou retirée pendant
/// que la fiche est ouverte s'y voit sans la rouvrir. Sans source vivante, l'instantané remis à l'ouverture reste.
@MainActor
final class ProfileLiveMoodTests: XCTestCase {

    private final class Moods: ProfileMoodProviding {
        var byUser: [String: String] = [:]
        let subject = PassthroughSubject<Void, Never>()
        func mood(of userId: String) -> String? { byUser[userId] }
        func moodChanges() -> AnyPublisher<Void, Never> { subject.eraseToAnyPublisher() }
    }

    func test_read_liveSourceKnowsAMood_servesIt() {
        let moods = Moods()
        moods.byUser["u-bob"] = "🎉"
        XCTAssertEqual(ProfileLiveMood.read(moods, userId: "u-bob"), .some("🎉"))
    }

    func test_shown_liveSourceSaysNoMood_hidesTheOpeningSnapshot() {
        let live = ProfileLiveMood.read(Moods(), userId: "u-bob")
        XCTAssertNil(ProfileLiveMood.shown(live: live, snapshot: "😴"))
    }

    func test_shown_liveMood_winsOverTheSnapshot() {
        XCTAssertEqual(ProfileLiveMood.shown(live: .some("🎉"), snapshot: "😴"), "🎉")
    }

    func test_read_noLiveSource_keepsTheSnapshot() {
        let live = ProfileLiveMood.read(nil, userId: "u-bob")
        XCTAssertEqual(ProfileLiveMood.shown(live: live, snapshot: "😴"), "😴")
    }

    func test_read_profileNotResolvedYet_keepsTheSnapshot() {
        let moods = Moods()
        moods.byUser["u-bob"] = "🎉"
        XCTAssertEqual(ProfileLiveMood.shown(live: ProfileLiveMood.read(moods, userId: nil), snapshot: "😴"), "😴")
    }
}
