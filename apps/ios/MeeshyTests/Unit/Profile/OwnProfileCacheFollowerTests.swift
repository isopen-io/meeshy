import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// #24912 — ce que j'écris sur mon compte repeint ma fiche gardée par le cache (sous mon identifiant ET sous mon pseudo) :
/// une fois par changement réel, jamais pour une session sans compte.
@MainActor
final class OwnProfileCacheFollowerTests: XCTestCase {

    private final class Repaints: @unchecked Sendable {
        var users: [MeeshyUser] = []
    }

    private func follow(_ accounts: PassthroughSubject<MeeshyUser?, Never>,
                        into repaints: Repaints, expecting count: Int) -> (AnyCancellable, XCTestExpectation) {
        let done = expectation(description: "repaints")
        done.expectedFulfillmentCount = count
        let watch = OwnProfileCacheFollower.watch(accounts.eraseToAnyPublisher()) { me in
            await MainActor.run { repaints.users.append(me) }
            done.fulfill()
        }
        return (watch, done)
    }

    func test_watch_bioEdited_repaintsWithTheEditedAccount() async {
        let accounts = PassthroughSubject<MeeshyUser?, Never>()
        let repaints = Repaints()
        let (watch, done) = follow(accounts, into: repaints, expecting: 2)

        accounts.send(MeeshyUser(id: "u-me", username: "me", bio: "Ancienne"))
        accounts.send(MeeshyUser(id: "u-me", username: "me", bio: "Nouvelle"))
        await fulfillment(of: [done], timeout: 2)

        XCTAssertEqual(repaints.users.map(\.bio), ["Ancienne", "Nouvelle"])
        watch.cancel()
    }

    func test_watch_sameEditsTwice_repaintsOnce() async {
        let accounts = PassthroughSubject<MeeshyUser?, Never>()
        let repaints = Repaints()
        let (watch, done) = follow(accounts, into: repaints, expecting: 1)
        done.assertForOverFulfill = true

        accounts.send(MeeshyUser(id: "u-me", username: "me", bio: "Même"))
        accounts.send(MeeshyUser(id: "u-me", username: "me", bio: "Même", isOnline: true))
        await fulfillment(of: [done], timeout: 2)

        XCTAssertEqual(repaints.users.count, 1)
        watch.cancel()
    }

    func test_watch_signedOut_neverRepaints() async {
        let accounts = PassthroughSubject<MeeshyUser?, Never>()
        let repaints = Repaints()
        let (watch, done) = follow(accounts, into: repaints, expecting: 1)
        done.isInverted = true

        accounts.send(nil)
        await fulfillment(of: [done], timeout: 0.3)

        XCTAssertTrue(repaints.users.isEmpty)
        watch.cancel()
    }
}
