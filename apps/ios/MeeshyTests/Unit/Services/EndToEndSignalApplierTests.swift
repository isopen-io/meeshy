import Combine
import Foundation
import MeeshyE2EE
import MeeshySDK
import XCTest
@testable import Meeshy

/// **Un signal chiffré reçu ne s'applique que s'il est autorisé** (#13142, #13060) :
/// la suppression pour tous d'un message n'efface son clair que si elle vient
/// de son AUTEUR authentifié, la vue unique ne se consomme que depuis MES
/// appareils, et un signal qui devance son message attend.
final class EndToEndSignalApplierTests: XCTestCase {
    private let me = "u-me"
    private let peer = "u-peer"
    private let conversation = "c1"

    nonisolated final class SignalingStub: EndToEndSignalingProviding, @unchecked Sendable {
        private let lock = NSLock()
        private var pending: [E2EEReceivedSignal]
        private(set) var settled: [String] = []

        init(_ pending: [E2EEReceivedSignal]) { self.pending = pending }

        func send(_ signal: E2EESignal, from userId: String, to peerUserId: String, wake: Bool) async throws -> E2EESignalReceipt {
            E2EESignalReceipt(signalId: "s", envelopes: 1)
        }

        func pendingSignals(as account: String) async -> [E2EEReceivedSignal] { lock.withLock { pending } }

        func settleSignals(_ signalIds: [String], as account: String) async {
            lock.withLock {
                settled += signalIds
                pending.removeAll { signalIds.contains($0.signalId) }
            }
        }

        var settledIds: [String] { lock.withLock { settled } }
    }

    actor PersistenceSpy: EndToEndSignalPersisting {
        private(set) var calls: [String] = []
        var refuse = false

        func setRefuse(_ value: Bool) { refuse = value }

        private func record(_ call: String) throws {
            if refuse { throw CocoaError(.fileWriteUnknown) }
            calls.append(call)
        }

        func markDeleted(localId: String, deletedAt: Date, sparingOpenedViewOnce: Bool, expired: Bool, origin: PlaintextErasureOrigin) async throws {
            try record("deleted:\(localId):\(origin == .authenticated ? "auth" : "announced")")
        }

        func markViewOnceOpened(localId: String, at date: Date, origin: PlaintextErasureOrigin) async throws {
            try record("viewOnce:\(localId):\(origin == .authenticated ? "auth" : "announced")")
        }

        func appendReaction(
            localId: String, reactionId: String, messageId: String, participantId: String?,
            emoji: String, maxCount: Int?, ownerUserId: String?
        ) async throws {
            try record("react:\(localId):\(emoji):\(ownerUserId ?? "-")")
        }

        func removeReaction(
            localId: String, emoji: String, participantId: String?, ownerUserId: String?,
            aggregateCount: Int?, aggregateParticipantIds: [String]?
        ) async throws {
            try record("unreact:\(localId):\(emoji):\(ownerUserId ?? "-")")
        }

        func updatePinned(localId: String, pinnedAt: Date?, pinnedBy: String?) async throws {
            try record("pin:\(localId):\(pinnedAt == nil ? "off" : "on")")
        }

        /// Toutes les lignes `m…` sont dans `c1`, les lignes `x…` dans `c2`.
        func conversationIds(of messageIds: [String]) async throws -> [String: String] {
            messageIds.reduce(into: [:]) { rows, id in
                if id.hasPrefix("m") { rows[id] = "c1" } else if id.hasPrefix("x") { rows[id] = "c2" }
            }
        }
    }

    /// Ce que le coffre sait d'un contact : appareils connus, changement non lu.
    nonisolated final class PeerSecurityStub: EndToEndPeerSecurityProviding, @unchecked Sendable {
        private let lock = NSLock()
        private var standings: [String: EndToEndPeerStanding]
        private var asked: [String] = []

        init(_ standings: [String: EndToEndPeerStanding] = [:]) { self.standings = standings }

        func unreadSecurityChanges(of peerUserId: String, as account: String) async -> [E2EEPeerIdentityChange] { [] }
        func markSecurityChangesRead(_ ids: Set<String>, of peerUserId: String, as account: String) async {}

        func securityStanding(of peerUserId: String, as account: String) async -> EndToEndPeerStanding {
            lock.withLock {
                asked.append(peerUserId)
                return standings[peerUserId] ?? .settled
            }
        }

        func settle(_ peerUserId: String) { lock.withLock { standings[peerUserId] = .settled } }

        var securityRevisions: AnyPublisher<Void, Never> { Empty().eraseToAnyPublisher() }
        var askedPeers: [String] { lock.withLock { asked } }
    }

    private static let unreadChange = EndToEndPeerStanding(devicesKnown: true, hasUnreadChange: true)
    private static let unknownDevices = EndToEndPeerStanding(devicesKnown: false, hasUnreadChange: false)

    private func received(
        _ action: E2EESignalAction, from sender: String, id: String = "s1", sentAt: Date = Date(),
        device: UInt32 = 1, receivedAt: Date = Date()
    ) -> E2EEReceivedSignal {
        E2EEReceivedSignal(
            signalId: id, conversationId: conversation, senderUserId: sender, senderDeviceId: device,
            signal: E2EESignal(conversationId: conversation, sentAt: sentAt, action: action).authored(by: sender, deviceId: device),
            receivedAt: Int64((receivedAt.timeIntervalSince1970 * 1000).rounded())
        )
    }

    /// Un clair écrit par l'appareil `device` de `author` ; `nil` : un client
    /// plus ancien, qui ne signait pas son appareil.
    private func message(by author: String, device: UInt32? = 1) -> E2EEPlaintextEntry {
        let content = E2EEContent(text: "bonjour", language: nil, replyTo: nil, conversationId: conversation, clientMessageId: nil, sentAt: Date())
        return .readable(device.map { content.authored(by: author, deviceId: $0) } ?? content, senderUserId: author)
    }

    private func applier(
        _ signals: SignalingStub, vault: [String: E2EEPlaintextEntry], persistence: PersistenceSpy,
        typing: @escaping @MainActor @Sendable (EndToEndTypingSignal) -> Void = { _ in },
        peerSecurity: PeerSecurityStub = PeerSecurityStub(),
        now: @escaping @Sendable () -> Date = { Date() }
    ) -> EndToEndSignalApplier {
        let plaintexts = MockEndToEndMessaging()
        vault.forEach { plaintexts.store($0.value, for: $0.key) }
        return EndToEndSignalApplier(
            signaling: signals, plaintexts: plaintexts, persistence: { persistence }, typing: typing, peerSecurity: peerSecurity, now: now
        )
    }

    // MARK: - Une suppression signée d'une clé pas encore lue (#13196, #24342)

    func test_drain_deletionFromAPeerWhoseKeyChangeIsUnread_masksWithoutEmptyingTheVault_andWaits() async {
        let signals = SignalingStub([received(.deleteForEveryone(target: "m1"), from: peer)])
        let spy = PersistenceSpy()

        await applier(signals, vault: ["m1": message(by: peer)], persistence: spy, peerSecurity: PeerSecurityStub([peer: Self.unreadChange]))
            .drain(as: me)

        let calls = await spy.calls
        XCTAssertEqual(calls, ["deleted:m1:announced"], "la ligne se masque, le clair reste au coffre")
        XCTAssertEqual(signals.settledIds, [], "le signal retenu attend que l'alerte soit lue")
    }

    func test_drain_deletionFromAPeerWhoseDevicesAreNotKnown_masksWithoutEmptyingTheVault() async {
        let signals = SignalingStub([received(.deleteForEveryone(target: "m1"), from: peer)])
        let spy = PersistenceSpy()

        await applier(signals, vault: ["m1": message(by: peer)], persistence: spy, peerSecurity: PeerSecurityStub([peer: Self.unknownDevices]))
            .drain(as: me)

        let calls = await spy.calls
        XCTAssertEqual(calls, ["deleted:m1:announced"], "sans appareils connus, aucune trace n'aurait pu naître : rien ne s'efface")
        XCTAssertEqual(signals.settledIds, [])
    }

    func test_drain_retainedDeletion_onceTheAlertIsRead_emptiesTheVault_andIsSettled() async {
        let signals = SignalingStub([received(.deleteForEveryone(target: "m1"), from: peer)])
        let spy = PersistenceSpy()
        let security = PeerSecurityStub([peer: Self.unreadChange])
        let sut = applier(signals, vault: ["m1": message(by: peer)], persistence: spy, peerSecurity: security)
        await sut.drain(as: me)

        security.settle(peer)
        await sut.drain(as: me)

        let calls = await spy.calls
        XCTAssertEqual(calls, ["deleted:m1:announced", "deleted:m1:auth"], "« Compris » rend la suppression légitime à son effet")
        XCTAssertEqual(signals.settledIds, ["s1"])
    }

    func test_drain_retainedDeletion_whileTheAlertStaysUnread_isMaskedOnlyOnce() async {
        let signals = SignalingStub([received(.deleteForEveryone(target: "m1"), from: peer)])
        let spy = PersistenceSpy()
        let sut = applier(signals, vault: ["m1": message(by: peer)], persistence: spy, peerSecurity: PeerSecurityStub([peer: Self.unreadChange]))

        await sut.drain(as: me)
        await sut.drain(as: me)

        let calls = await spy.calls
        XCTAssertEqual(calls, ["deleted:m1:announced"])
    }

    func test_drain_retainedDeletion_olderThanTheRetention_isForgotten_vaultUntouched() async {
        let old = Date().addingTimeInterval(-EndToEndSignalApplier.awaitLimit - 60)
        let signals = SignalingStub([received(.deleteForEveryone(target: "m1"), from: peer, receivedAt: old)])
        let spy = PersistenceSpy()

        await applier(signals, vault: ["m1": message(by: peer)], persistence: spy, peerSecurity: PeerSecurityStub([peer: Self.unreadChange]))
            .drain(as: me)

        let calls = await spy.calls
        XCTAssertEqual(calls, ["deleted:m1:announced"])
        XCTAssertEqual(signals.settledIds, ["s1"])
    }

    func test_drain_deletionFromASettledPeer_stillEmptiesTheVault() async {
        let signals = SignalingStub([received(.deleteForEveryone(target: "m1"), from: peer)])
        let spy = PersistenceSpy()
        let security = PeerSecurityStub()

        await applier(signals, vault: ["m1": message(by: peer)], persistence: spy, peerSecurity: security).drain(as: me)

        let calls = await spy.calls
        XCTAssertEqual(calls, ["deleted:m1:auth"])
        XCTAssertEqual(security.askedPeers, [peer], "la garde a bien été interrogée")
    }

    func test_drain_myOwnDeletionFromAnotherDevice_isNeverHeldByAPeerAlert() async {
        let signals = SignalingStub([received(.deleteForEveryone(target: "m1"), from: me)])
        let spy = PersistenceSpy()
        let security = PeerSecurityStub([me: .unknown, peer: .unknown])

        await applier(signals, vault: ["m1": message(by: me)], persistence: spy, peerSecurity: security).drain(as: me)

        let calls = await spy.calls
        XCTAssertEqual(calls, ["deleted:m1:auth"])
        XCTAssertEqual(security.askedPeers, [], "mes appareils passent par l'épingle, pas par l'alerte")
    }

    func test_drain_reactionFromAPeerWhoseKeyChangeIsUnread_appliesAsBefore() async {
        let signals = SignalingStub([received(.reaction(target: "m1", emoji: "👍", removed: false), from: peer)])
        let spy = PersistenceSpy()
        let security = PeerSecurityStub([peer: Self.unreadChange])

        await applier(signals, vault: ["m1": message(by: me)], persistence: spy, peerSecurity: security).drain(as: me)

        let calls = await spy.calls
        XCTAssertEqual(calls, ["react:m1:👍:\(peer)"])
        XCTAssertEqual(security.askedPeers, [], "seule la suppression pour tous est gardée")
        XCTAssertEqual(signals.settledIds, ["s1"])
    }

    func test_erasureOrigin_isAuthenticatedOnlyForKnownDevicesWithNothingUnread() {
        let deletion = received(.deleteForEveryone(target: "m1"), from: peer)
        let origin = { (standing: EndToEndPeerStanding?) in
            EndToEndSignalErasure.origin(of: deletion, target: self.message(by: self.peer), sender: standing, localUserId: self.me)
        }

        XCTAssertEqual(origin(.settled), .authenticated)
        XCTAssertEqual(origin(Self.unreadChange), .announced)
        XCTAssertEqual(origin(Self.unknownDevices), .announced)
        XCTAssertEqual(origin(.unknown), .announced)
        XCTAssertEqual(origin(nil), .announced, "un contact dont rien n'est su n'efface rien")
    }

    // MARK: - L'appareil qui supprime est celui qui a écrit, ou un appareil vérifié (#24493)

    func test_drain_deletionFromAnotherUnverifiedDeviceOfTheAuthor_masksWithoutEmptyingTheVault_andWaits() async {
        let signals = SignalingStub([received(.deleteForEveryone(target: "m1"), from: peer, device: 2)])
        let spy = PersistenceSpy()

        await applier(signals, vault: ["m1": message(by: peer, device: 1)], persistence: spy).drain(as: me)

        let calls = await spy.calls
        XCTAssertEqual(calls, ["deleted:m1:announced"], "un appareil entré sans alerte ne vide pas le coffre")
        XCTAssertEqual(signals.settledIds, [], "il attend que l'appareil soit vérifié")
    }

    func test_drain_deletionFromAVerifiedDeviceOfTheAuthor_emptiesTheVault() async {
        let signals = SignalingStub([received(.deleteForEveryone(target: "m1"), from: peer, device: 2)])
        let spy = PersistenceSpy()
        let verified = EndToEndPeerStanding(devicesKnown: true, hasUnreadChange: false, verifiedDevices: [2])

        await applier(signals, vault: ["m1": message(by: peer, device: 1)], persistence: spy, peerSecurity: PeerSecurityStub([peer: verified]))
            .drain(as: me)

        let calls = await spy.calls
        XCTAssertEqual(calls, ["deleted:m1:auth"])
        XCTAssertEqual(signals.settledIds, ["s1"])
    }

    func test_drain_deletionFromAVerifiedDevice_whileAChangeIsUnread_stillOnlyMasks() async {
        let signals = SignalingStub([received(.deleteForEveryone(target: "m1"), from: peer, device: 2)])
        let spy = PersistenceSpy()
        let unread = EndToEndPeerStanding(devicesKnown: true, hasUnreadChange: true, verifiedDevices: [2])

        await applier(signals, vault: ["m1": message(by: peer, device: 1)], persistence: spy, peerSecurity: PeerSecurityStub([peer: unread]))
            .drain(as: me)

        let calls = await spy.calls
        XCTAssertEqual(calls, ["deleted:m1:announced"])
    }

    func test_drain_deletionOfAPlaintextWithoutAuthorDevice_masksUnlessTheDeviceIsVerified() async {
        let signals = SignalingStub([received(.deleteForEveryone(target: "m1"), from: peer)])
        let spy = PersistenceSpy()

        await applier(signals, vault: ["m1": message(by: peer, device: nil)], persistence: spy).drain(as: me)

        let calls = await spy.calls
        XCTAssertEqual(calls, ["deleted:m1:announced"], "sans appareil auteur, rien ne dit que c'est le même")
        XCTAssertEqual(signals.settledIds, [])
    }

    func test_erasureOrigin_myOwnDeletion_isNotBoundToTheAuthorDevice() {
        let mine = received(.deleteForEveryone(target: "m1"), from: me, device: 3)

        XCTAssertEqual(
            EndToEndSignalErasure.origin(of: mine, target: message(by: me, device: 1), sender: nil, localUserId: me), .authenticated,
            "mes appareils passent par l'épingle"
        )
    }

    // MARK: - L'attente se compte à l'horloge de CET appareil (#24493)

    func test_drain_retainedDeletion_datedInTheFutureByItsSender_isForgottenOnLocalReceptionTime() async {
        let deletion = received(
            .deleteForEveryone(target: "m1"), from: peer, sentAt: Date(timeIntervalSinceNow: 3650 * 86_400),
            receivedAt: Date(timeIntervalSinceNow: -EndToEndSignalApplier.awaitLimit - 60)
        )
        let signals = SignalingStub([deletion])
        let spy = PersistenceSpy()

        await applier(signals, vault: ["m1": message(by: peer)], persistence: spy, peerSecurity: PeerSecurityStub([peer: Self.unreadChange]))
            .drain(as: me)

        XCTAssertEqual(signals.settledIds, ["s1"], "un `sentAt` futur ne prolonge pas l'attente")
    }

    func test_drain_retainedDeletion_datedLongAgoByItsSender_stillWaitsFromLocalReception() async {
        let deletion = received(
            .deleteForEveryone(target: "m1"), from: peer, sentAt: Date(timeIntervalSinceNow: -EndToEndSignalApplier.awaitLimit - 60)
        )
        let signals = SignalingStub([deletion])
        let spy = PersistenceSpy()

        await applier(signals, vault: ["m1": message(by: peer)], persistence: spy, peerSecurity: PeerSecurityStub([peer: Self.unreadChange]))
            .drain(as: me)

        XCTAssertEqual(signals.settledIds, [], "un `sentAt` ancien n'abrège pas l'attente")
    }

    func test_drain_signalAheadOfItsMessage_waitsOnTheInjectedLocalClock() async {
        let reception = Date(timeIntervalSince1970: 1_800_000_000)
        let signals = SignalingStub([received(.deleteForEveryone(target: "m9"), from: peer, receivedAt: reception)])
        let clock = SignalClock(reception.addingTimeInterval(EndToEndSignalApplier.awaitLimit - 60))
        let sut = applier(signals, vault: [:], persistence: PersistenceSpy(), now: { clock.now })

        await sut.drain(as: me)
        XCTAssertEqual(signals.settledIds, [])

        clock.advance(by: 120)
        await sut.drain(as: me)
        XCTAssertEqual(signals.settledIds, ["s1"])
    }

    func test_theAuthorsDeletion_erasesTheMessage_authenticated() async {
        let signals = SignalingStub([received(.deleteForEveryone(target: "m1"), from: peer)])
        let spy = PersistenceSpy()

        await applier(signals, vault: ["m1": message(by: peer)], persistence: spy).drain(as: me)

        let calls = await spy.calls
        XCTAssertEqual(calls, ["deleted:m1:auth"])
        XCTAssertEqual(signals.settledIds, ["s1"])
    }

    func test_aDeletionSignedBySomeoneElse_touchesNothing_andIsSettled() async {
        let signals = SignalingStub([received(.deleteForEveryone(target: "m1"), from: peer)])
        let spy = PersistenceSpy()

        await applier(signals, vault: ["m1": message(by: me)], persistence: spy).drain(as: me)

        let calls = await spy.calls
        XCTAssertEqual(calls, [], "un pair ne supprime pas MON message")
        XCTAssertEqual(signals.settledIds, ["s1"])
    }

    func test_aViewOnceOpenedOnMyOtherDevice_isConsumedHere_butAPeerCannotConsumeIt() async {
        let signals = SignalingStub([
            received(.viewOnceOpened(target: "m1"), from: me, id: "s1"),
            received(.viewOnceOpened(target: "m2"), from: peer, id: "s2"),
        ])
        let spy = PersistenceSpy()

        await applier(signals, vault: ["m1": message(by: peer), "m2": message(by: peer)], persistence: spy).drain(as: me)

        let calls = await spy.calls
        XCTAssertEqual(calls, ["viewOnce:m1:auth"])
        XCTAssertEqual(signals.settledIds, ["s1", "s2"])
    }

    func test_aSignalAheadOfItsMessage_waits_andIsDroppedAfterTheRetention() async {
        let fresh = SignalingStub([received(.deleteForEveryone(target: "m9"), from: peer)])
        let stale = SignalingStub([received(.deleteForEveryone(target: "m9"), from: peer, receivedAt: Date(timeIntervalSinceNow: -EndToEndSignalApplier.awaitLimit - 60))])
        let spy = PersistenceSpy()

        await applier(fresh, vault: [:], persistence: spy).drain(as: me)
        await applier(stale, vault: [:], persistence: spy).drain(as: me)

        XCTAssertEqual(fresh.settledIds, [], "il attend son message")
        XCTAssertEqual(stale.settledIds, ["s1"])
        let calls = await spy.calls
        XCTAssertEqual(calls, [])
    }

    func test_reactionsAndPins_applyUnderTheirAuthenticatedSender() async {
        let signals = SignalingStub([
            received(.reaction(target: "m1", emoji: "👍", removed: false), from: peer, id: "s1"),
            received(.reaction(target: "m1", emoji: "👍", removed: true), from: peer, id: "s2"),
            received(.pin(target: "m1", pinned: true), from: peer, id: "s3"),
        ])
        let spy = PersistenceSpy()

        await applier(signals, vault: ["m1": message(by: me)], persistence: spy).drain(as: me)

        let calls = await spy.calls
        XCTAssertEqual(calls, ["react:m1:👍:u-peer", "unreact:m1:👍:u-peer", "pin:m1:on"])
    }

    @MainActor
    func test_aPeersFreshTyping_isShown_aStaleOneIsNot() async {
        let shown = TypingBox()
        let signals = SignalingStub([
            received(.typing(active: true), from: peer, id: "s1"),
            received(.typing(active: true), from: peer, id: "s2", sentAt: Date(timeIntervalSinceNow: -120)),
        ])

        await applier(signals, vault: [:], persistence: PersistenceSpy(), typing: { shown.signals.append($0) }).drain(as: me)

        XCTAssertEqual(shown.signals, [EndToEndTypingSignal(conversationId: conversation, userId: peer, active: true)])
        XCTAssertEqual(signals.settledIds, ["s1", "s2"])
    }

    func test_aReactionOnAnUndecryptableMessageOfAnotherConversation_isRefused() async {
        let signals = SignalingStub([
            received(.reaction(target: "x1", emoji: "👍", removed: false), from: peer, id: "s1"),
            received(.reaction(target: "m1", emoji: "👍", removed: false), from: peer, id: "s2"),
        ])
        let spy = PersistenceSpy()

        await applier(signals, vault: ["x1": .undecryptable, "m1": .undecryptable], persistence: spy).drain(as: me)

        let calls = await spy.calls
        XCTAssertEqual(calls, ["react:m1:👍:u-peer"], "un serveur ne range pas un signal sur un message d'une autre conversation")
        XCTAssertEqual(signals.settledIds, ["s1", "s2"])
    }

    func test_aStorageRefusal_keepsTheSignalPending() async {
        let signals = SignalingStub([received(.deleteForEveryone(target: "m1"), from: peer)])
        let spy = PersistenceSpy()
        await spy.setRefuse(true)

        await applier(signals, vault: ["m1": message(by: peer)], persistence: spy).drain(as: me)

        XCTAssertEqual(signals.settledIds, [], "la base a refusé « pas maintenant » : il se rejouera")
    }
}

@MainActor
private final class TypingBox {
    var signals: [EndToEndTypingSignal] = []
}

private nonisolated final class SignalClock: @unchecked Sendable {
    private let lock = NSLock()
    private var date: Date

    init(_ date: Date) { self.date = date }

    var now: Date { lock.withLock { date } }
    func advance(by interval: TimeInterval) { lock.withLock { date = date.addingTimeInterval(interval) } }
}
