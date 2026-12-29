import XCTest
import MeeshySDK
@testable import Meeshy

/// Une seule lecture de mes amis pour toutes les surfaces (#26653).
@MainActor
final class AcceptedFriendsReaderTests: XCTestCase {

    private final class Kept {
        var friends: [[FriendRequestUser]] = []
        var version = 0
        var askedFriendIds = 0
        nonisolated deinit {}
    }

    private func onePage(_ friendId: String = "lea") -> MockFriendService {
        let service = MockFriendService()
        let request = FriendRequestFixture.make(
            id: "r1", senderId: friendId, receiverId: "me", status: "accepted", senderUsername: friendId
        )
        service.allFriendRequestsResult = .success(
            FriendRequestFixture.makePaginated(requests: [request], total: 1, hasMore: false, limit: 100, offset: 0)
        )
        return service
    }

    func test_twoScreensReadingTogether_walkTheFriendsOnce_andKeepTheAnswer() async throws {
        let service = onePage()
        let kept = Kept()
        let reader = AcceptedFriendsReader(friendService: service, save: { kept.friends.append($0) },
                                           friendshipVersion: { kept.version })

        async let friendsScreen = reader.friends(currentUserId: "me")
        async let newConversation = reader.friends(currentUserId: "me")
        let (first, second) = try await (friendsScreen, newConversation)

        XCTAssertEqual(service.allFriendRequestsCallCount, 1)
        XCTAssertEqual(first.map(\.id), ["lea"])
        XCTAssertEqual(second.map(\.id), ["lea"])
        XCTAssertEqual(kept.friends.map { $0.map(\.id) }, [["lea"]])
    }

    /// Une amitié apparue depuis relit : la réponse d'avant ne la porte pas.
    func test_aFriendshipThatChanged_isReadAgain() async throws {
        let service = onePage()
        let kept = Kept()
        let reader = AcceptedFriendsReader(friendService: service, friendshipVersion: { kept.version })

        _ = try await reader.friends(currentUserId: "me")
        kept.version += 1
        _ = try await reader.friends(currentUserId: "me")

        XCTAssertEqual(service.allFriendRequestsCallCount, 2)
    }

    /// Une amitié défaite pendant le parcours, ici ou sur un autre de mes appareils (#19366) : la page lue avant elle ne la
    /// ramène ni à l'écran ni dans le cache.
    func test_aFriendWhoLeftDuringTheRead_doesNotComeBack() async throws {
        let kept = Kept()
        let reader = AcceptedFriendsReader(
            friendService: onePage(), save: { kept.friends.append($0) }, friendshipVersion: { kept.version },
            friendIds: { kept.askedFriendIds += 1; return kept.askedFriendIds == 1 ? ["lea", "tom"] : ["tom"] }
        )

        let served = try await reader.friends(currentUserId: "me")

        XCTAssertEqual(served.map(\.id), [])
        XCTAssertEqual(kept.friends.map { $0.map(\.id) }, [[]])
    }

    /// Le compte quitté pendant la lecture : ses amis n'entrent pas dans le cache que le suivant lira.
    func test_anAccountLeftDuringTheRead_leavesNothingInTheCache() async throws {
        let kept = Kept()
        let reader = AcceptedFriendsReader(friendService: onePage(), save: { kept.friends.append($0) },
                                           friendshipVersion: { kept.version }, isSignedIn: { $0 == "someoneElse" })

        _ = try await reader.friends(currentUserId: "me")

        XCTAssertTrue(kept.friends.isEmpty)
    }

    // MARK: - La feuille « ajouter à l'appel »

    func test_callSheet_withAFreshCache_asksNothing() async {
        let service = onePage()
        var shown: [[String]] = []

        await CallInviteFriendsLoader.load(
            reader: AcceptedFriendsReader(friendService: service), currentUserId: "me",
            cached: { .fresh([FriendRequestUser(id: "kept", username: "kept")], age: 1) },
            show: { shown.append($0.map(\.id)) }
        )

        XCTAssertEqual(shown, [["kept"]])
        XCTAssertEqual(service.allFriendRequestsCallCount, 0)
    }

    func test_callSheet_offline_keepsTheCachedFriends() async {
        let service = MockFriendService()
        service.allFriendRequestsResult = .failure(NSError(domain: "test", code: -1009))
        var shown: [[String]] = []

        await CallInviteFriendsLoader.load(
            reader: AcceptedFriendsReader(friendService: service), currentUserId: "me",
            cached: { .stale([FriendRequestUser(id: "kept", username: "kept")], age: 9_000) },
            show: { shown.append($0.map(\.id)) }
        )

        XCTAssertEqual(shown, [["kept"]])
    }

    func test_callSheet_withAStaleCache_paintsItThenTheServedFriends() async {
        var shown: [[String]] = []

        await CallInviteFriendsLoader.load(
            reader: AcceptedFriendsReader(friendService: onePage()), currentUserId: "me",
            cached: { .stale([FriendRequestUser(id: "kept", username: "kept")], age: 9_000) },
            show: { shown.append($0.map(\.id)) }
        )

        XCTAssertEqual(shown, [["kept"], ["lea"]])
    }
}
