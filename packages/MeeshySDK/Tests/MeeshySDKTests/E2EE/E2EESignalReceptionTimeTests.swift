import Foundation
import XCTest
@testable import MeeshyE2EE
@testable import MeeshySDK

/// **Un signal se date à l'horloge de l'appareil qui le reçoit** (#24493).
/// Modèle de menace : serveur compromis, ou contact dont un appareil est à
/// lui — il écrit `sentAt` et ne peut donc pas en faire la borne d'une attente.
final class E2EESignalReceptionTimeTests: XCTestCase {
    private let alice = String(repeating: "a1", count: 12)
    private let bob = String(repeating: "b2", count: 12)
    private let reception = Date(timeIntervalSince1970: 1_800_000_000)

    private func milliseconds(_ date: Date) -> Int64 {
        Int64((date.timeIntervalSince1970 * 1000).rounded())
    }

    private func opener(for peer: E2EETestPeer, now: @escaping @Sendable () -> Date) -> E2EEEnvelopeOpener {
        E2EEEnvelopeOpener(
            local: peer.device, cipher: peer.cipher, plaintexts: peer.plaintexts, directory: peer.directory,
            approvals: peer.approvals, signals: peer.signals, now: now
        )
    }

    func test_open_signalDatedInTheFutureByItsSender_isStoredWithTheLocalReceptionTime() async throws {
        let server = FakeE2EEServer()
        let aliceIPhone = try await E2EETestPeer.enroll(alice, on: server)
        let bobIPhone = try await E2EETestPeer.enroll(bob, on: server)
        let claimed = reception.addingTimeInterval(3650 * 86_400)
        let signal = E2EESignal(conversationId: "conv1", sentAt: claimed, action: .deleteForEveryone(target: "m1"))
        let sealed = try await aliceIPhone.sealer.seal(signal, to: bob)
        try server.relay(sealed, from: alice, conversationId: "conv1", participants: [alice, bob], messageId: "s1")
        let envelope = try XCTUnwrap(server.pending(userId: bob, deviceId: bobIPhone.device.deviceId).first)
        let localTime = reception

        guard case .signal(let received) = opener(for: bobIPhone, now: { localTime }).open(envelope) else {
            return XCTFail("signal illisible")
        }

        XCTAssertEqual(received.receivedAt, milliseconds(localTime))
        XCTAssertEqual(received.signal.sentAt, milliseconds(claimed), "ce que l'expéditeur déclare reste lisible, sans rien borner")
        XCTAssertEqual(try bobIPhone.signals.pending().map(\.receivedAt), [milliseconds(localTime)], "rangé avec son déchiffrement")
    }

    func test_pending_signalStoredBeforeReceptionWasDated_isDatedOnce_atTheFirstRead() async throws {
        let server = FakeE2EEServer()
        let bobIPhone = try await E2EETestPeer.enroll(bob, on: server)
        let legacy = E2EEReceivedSignal(
            signalId: "s1", conversationId: "conv1", senderUserId: alice, senderDeviceId: 1,
            signal: E2EESignal(conversationId: "conv1", sentAt: reception.addingTimeInterval(3650 * 86_400), action: .deleteForEveryone(target: "m1"))
        )
        try bobIPhone.vault.write { transaction in try E2EESignalRecords.save(legacy, in: transaction) }
        let first = reception
        let later = reception.addingTimeInterval(86_400)

        let dated = try E2EESignalInbox(vault: bobIPhone.vault, now: { first }).pending()
        let reread = try E2EESignalInbox(vault: bobIPhone.vault, now: { later }).pending()

        XCTAssertEqual(dated.map(\.receivedAt), [milliseconds(first)])
        XCTAssertEqual(reread.map(\.receivedAt), [milliseconds(first)], "une réception datée ne se redate pas : relire ne prolonge pas l'attente")
    }

    func test_settle_keepsTheLocalReceptionTime() async throws {
        let server = FakeE2EEServer()
        let bobIPhone = try await E2EETestPeer.enroll(bob, on: server)
        let received = E2EEReceivedSignal(
            signalId: "s1", conversationId: "conv1", senderUserId: alice, senderDeviceId: 1,
            signal: E2EESignal(conversationId: "conv1", sentAt: reception, action: .typing(active: true)),
            receivedAt: milliseconds(reception)
        )
        try bobIPhone.vault.write { transaction in try E2EESignalRecords.save(received, in: transaction) }

        try bobIPhone.signals.settle(["s1"], at: reception.addingTimeInterval(60))

        XCTAssertEqual(try bobIPhone.signals.entry(for: "s1")?.receivedAt, milliseconds(reception))
    }
}
