import XCTest
import MeeshySDK
@testable import Meeshy

/// #26334 — **un message au bout de sa durée de vie part de tout ce que l'appareil tient de lui**, et de rien d'autre.
@MainActor
final class MessageLifetimeWithdrawalTests: XCTestCase {

    private static let suite = "MessageLifetimeWithdrawalTests"

    @MainActor
    private final class Calls {
        nonisolated deinit {}
        var silenced: Set<String> = []
        var previews: [Set<String>] = []
        var banners: [Set<String>] = []
        var caches: [[DepartedMessage]] = []
    }

    private struct Fixture {
        let sut: MessageLifetimeWithdrawal
        let calls: Calls
        let starred: StarredMessagesStore
        let drafts: DraftStore
        let versions: EditHistoryStore
    }

    private func makeSUT() throws -> Fixture {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: Self.suite))
        let starred = StarredMessagesStore(userDefaults: defaults)
        let drafts = DraftStore(userDefaults: defaults)
        let versions = EditHistoryStore(userDefaults: defaults)
        starred.clearAll()
        drafts.clearAll()
        versions.clearAll()
        let calls = Calls()
        let sut = MessageLifetimeWithdrawal(
            starred: starred, drafts: drafts, versions: versions,
            silence: { calls.silenced.insert($0) },
            previews: { calls.previews.append($0) },
            banners: { calls.banners.append($0) },
            caches: { calls.caches.append($0) }
        )
        return Fixture(sut: sut, calls: calls, starred: starred, drafts: drafts, versions: versions)
    }

    private func favorite(_ id: String) -> StarredMessageSnapshot {
        StarredMessageSnapshot(
            id: id, conversationId: "c-1", conversationName: "Awa", conversationAccentColor: "6366F1", senderUserId: "u-awa",
            senderName: "Awa", contentPreview: "Bonjour", attachmentKind: nil, starredAt: Date(), sentAt: Date()
        )
    }

    func test_withdraw_takesTheMessageOutOfEverythingTheDeviceHolds() async throws {
        let fx = try makeSUT()
        fx.starred.toggle(favorite("m-1"))
        fx.starred.toggle(favorite("m-2"))
        fx.versions.recordRevision(messageId: "m-1", previousContent: "avant")
        fx.versions.recordRevision(messageId: "m-2", previousContent: "avant")
        fx.drafts.save(MessageDraft(text: "ma réponse", replyToId: "m-1"), for: "c-1")
        fx.drafts.save(MessageDraft(text: "une autre", replyToId: "m-9"), for: "c-2")
        let departed = [DepartedMessage(localId: "cid-1", serverId: "m-1", conversationId: "c-1")]

        await fx.sut.withdraw(departed)

        XCTAssertEqual(fx.starred.snapshots.map(\.id), ["m-2"])
        XCTAssertFalse(fx.versions.hasHistory(for: "m-1"))
        XCTAssertTrue(fx.versions.hasHistory(for: "m-2"))
        XCTAssertEqual(fx.calls.silenced, ["cid-1", "m-1"])
        XCTAssertEqual(fx.calls.previews, [["cid-1", "m-1"]])
        XCTAssertEqual(fx.calls.banners, [["cid-1", "m-1"]])
        XCTAssertEqual(fx.calls.caches, [departed])
    }

    func test_withdraw_theDraftKeepsItsText_withoutItsQuote() async throws {
        let fx = try makeSUT()
        fx.drafts.save(MessageDraft(text: "ma réponse", replyToId: "m-1"), for: "c-1")
        fx.drafts.save(MessageDraft(text: "une autre", replyToId: "m-9"), for: "c-2")

        await fx.sut.withdraw([DepartedMessage(localId: "m-1", serverId: "m-1", conversationId: "c-1")])

        XCTAssertNil(fx.drafts.load(for: "c-1")?.replyToId)
        XCTAssertEqual(fx.drafts.load(for: "c-1")?.text, "ma réponse")
        XCTAssertEqual(fx.drafts.load(for: "c-2")?.replyToId, "m-9", "la citation d'un message resté ne bouge pas")
    }

    func test_withdraw_nothing_touchesNothing() async throws {
        let fx = try makeSUT()
        fx.starred.toggle(favorite("m-1"))

        await fx.sut.withdraw([])

        XCTAssertTrue(fx.starred.isStarred(messageId: "m-1"))
        XCTAssertTrue(fx.calls.previews.isEmpty)
        XCTAssertTrue(fx.calls.caches.isEmpty)
    }
}
