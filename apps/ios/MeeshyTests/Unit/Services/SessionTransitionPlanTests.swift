import XCTest
@testable import Meeshy

@MainActor
final class SessionTransitionPlanTests: XCTestCase {

    private func makeContext(userId: String? = "u1", hydrated: Bool = false, activeCall: Bool = false) -> SessionTransitionContext {
        SessionTransitionContext(userId: userId, friendshipsHydrated: hydrated, hasActiveCall: activeCall)
    }

    func test_opening_beginsByTaggingCrashReportsWithTheUserId() {
        XCTAssertEqual(SessionTransitionPlan.opening(makeContext(userId: "u42")).first, .tagCrashReports(userId: "u42"))
    }

    func test_opening_hydratesFriendshipsOnlyWhenNotHydrated() {
        XCTAssertTrue(SessionTransitionPlan.opening(makeContext(hydrated: false)).contains(.hydrateFriendships))
        XCTAssertFalse(SessionTransitionPlan.opening(makeContext(hydrated: true)).contains(.hydrateFriendships))
    }

    func test_opening_reconnectsSocketsBeforeActivatingTheStoreBridge() throws {
        let plan = SessionTransitionPlan.opening(makeContext())
        let reconnect = try XCTUnwrap(plan.firstIndex(of: .reconnectSockets))
        let bridge = try XCTUnwrap(plan.firstIndex(of: .activateConversationStoreBridge))
        XCTAssertLessThan(reconnect, bridge)
    }

    func test_opening_followsTheCurrentOrder() {
        XCTAssertEqual(SessionTransitionPlan.opening(makeContext(userId: "u1", hydrated: false)), [
            .tagCrashReports(userId: "u1"),
            .replayShareLinkAwaitingAccount,
            .startNotificationCoordinators,
            .startCache,
            .configureStoryPublishing,
            .hydrateFriendships,
            .reconnectSockets,
            .activateConversationStoreBridge,
            .promptPushPermission,
            .refreshUnreadCount,
            .reRegisterPushTokens,
            .startEndToEnd(userId: "u1"),
            .migrateKeychain,
        ])
    }

    func test_closing_untagsFirst_clearsFriendshipsBeforeUnbindingCache() throws {
        let plan = SessionTransitionPlan.closing(makeContext())
        XCTAssertEqual(plan.first, .untagCrashReports)
        let friendships = try XCTUnwrap(plan.firstIndex(of: .clearFriendships))
        let cache = try XCTUnwrap(plan.firstIndex(of: .unbindCache))
        XCTAssertLessThan(friendships, cache)
    }

    func test_closing_endsAnActiveCallBeforeDisconnectingSockets() throws {
        let plan = SessionTransitionPlan.closing(makeContext(activeCall: true))
        let endCall = try XCTUnwrap(plan.firstIndex(of: .endActiveCall))
        let disconnect = try XCTUnwrap(plan.firstIndex(of: .disconnectSockets))
        XCTAssertLessThan(endCall, disconnect)
    }

    func test_closing_withoutActiveCall_hasNoEndCall() {
        XCTAssertFalse(SessionTransitionPlan.closing(makeContext(activeCall: false)).contains(.endActiveCall))
    }

    func test_closing_followsTheCurrentOrder() {
        XCTAssertEqual(SessionTransitionPlan.closing(makeContext(activeCall: true)), [
            .untagCrashReports,
            .resetNotifications,
            .clearFriendships,
            .clearComposerRecents,
            .clearTranslationOffers,
            .clearLastScreen,
            .clearStickerReads,
            .clearE2EESessions,
            .stopEndToEnd,
            .unbindCache,
            .unregisterVoIP,
            .endActiveCall,
            .disconnectSockets,
            .stopSocketRelays,
            .cancelBackgroundTasks,
        ])
    }

    /// Les contacts partagés depuis le panneau d'ajout ne survivent pas au compte (#22446).
    func test_closing_anySession_clearsTheComposerRecents() {
        XCTAssertTrue(SessionTransitionPlan.closing(makeContext(activeCall: false)).contains(.clearComposerRecents))
    }

    /// Un sticker de bibliothèque lu par ce compte ne se peint pas pour le suivant (#23147).
    func test_closing_anySession_clearsTheStickerReads() {
        XCTAssertTrue(SessionTransitionPlan.closing(makeContext(activeCall: false)).contains(.clearStickerReads))
    }

    func test_closing_cancelsBackgroundTasksLast() {
        XCTAssertEqual(SessionTransitionPlan.closing(makeContext()).last, .cancelBackgroundTasks)
    }

    /// #23147 — les images fixes des stickers par référence s'oublient avec les stickers de bibliothèque : une
    /// session suivante ne reçoit rien de la précédente.
    func test_clearStickerReads_alsoPurgesTheSceneStills() throws {
        let appRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let source = try String(contentsOf: appRoot.appendingPathComponent("Meeshy/MeeshyApp+Lifecycle.swift"), encoding: .utf8)
        let step = try XCTUnwrap(source.range(of: "case .clearStickerReads:"))
        let following = source[step.upperBound...].prefix(160)
        XCTAssertTrue(following.contains("UserStickerStore.shared.purge()"))
        XCTAssertTrue(following.contains("StickerRefStill.purge()"))
    }

    /// #26351 — ce qu'un sticker de pack a déjà dessiné, et les lignes lues d'avance, s'oublient dans la même
    /// étape : la session suivante repart d'une mémoire vide.
    func test_clearStickerReads_alsoPurgesWhatPackStickersAlreadyDrew() throws {
        let appRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let source = try String(contentsOf: appRoot.appendingPathComponent("Meeshy/MeeshyApp+Lifecycle.swift"), encoding: .utf8)
        let step = try XCTUnwrap(source.range(of: "case .clearStickerReads:"))
        let end = try XCTUnwrap(source.range(of: "case .clearE2EESessions:", range: step.upperBound..<source.endIndex))
        let body = source[step.upperBound..<end.lowerBound]
        XCTAssertTrue(body.contains("StickerRefMemory.purge()"))
        XCTAssertTrue(body.contains("StickerRefWarmUp.forget()"))
    }
}
