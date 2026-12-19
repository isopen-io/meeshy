import Foundation
import os
import XCTest
@_spi(Testing) @testable import MeeshyE2EE
@testable import MeeshySDK

/// **Un numéro d'époque de position en direct ne sert jamais deux fois (#24992, constat B1 de l'audit du lot 3b-2).**
/// Tout est réel sauf le réseau : le coffre et les Sender Keys d'Alice, l'émetteur, et chez Bob le récepteur par paire,
/// le registre (`LiveLocationKeyLedger`) et le récepteur des points. Une même horloge simulée les règle tous.
///
/// Modèle de menace : réseau mobile qui perd une remise ou sa réponse, système qui tue l'app au milieu d'un partage.
/// Aucun des deux ne doit rendre le partage illisible chez Bob (`staleEpoch`) ni rendre l'émetteur muet (une clé
/// courante évincée par un bail neuf).
final class E2EELiveLocationEpochNumberingTests: XCTestCase {
    private static let start: Int64 = 1_790_000_000_000
    private static let alice = String(repeating: "a1", count: 12)
    private static let bob = String(repeating: "b2", count: 12)
    private static let aliceDevice: UInt32 = 3
    private static let window = E2EELiveLocationWindow(startedAt: start, expiresAt: start + 4 * 3_600_000)
    private static let aboutToAge = E2EELiveLocationEpochPolicy.maxAgeMs - E2EELiveLocationEpochPolicy.leadMs

    // MARK: - Bob, au bout du fil

    /// Le fil d'Alice vers Bob : la clé passe par le VRAI récepteur par paire (lecteur, registre, libsignal), le point
    /// par le VRAI récepteur des points. Une remise peut se perdre avant Bob, ou après lui (réponse perdue).
    private final class BobOnTheWire: E2EELiveLocationCourier, E2EELiveLocationPointTransporting, @unchecked Sendable {
        enum Fault { case lostBeforeBob, lostAfterBob }

        let device: E2EETestDevice
        let keys: E2EELiveLocationSenderKeys
        private let pairwise: E2EELiveLocationPairwiseReceiver
        private let points: E2EELiveLocationPointReceiver
        private let lock = NSLock()
        private var faults: [Fault] = []
        private var keyReceptions: [E2EELiveLocationPairwiseReception?] = []
        private var pointReceptions: [E2EELiveLocationPointReception] = []

        init(device: E2EETestDevice, now: @escaping @Sendable () -> Date) {
            let ledger = LiveLocationKeyLedger(now: now)
            let keys = E2EELiveLocationSenderKeys(local: device.address, store: device.store, vault: device.vault, lock: device.lock, now: now)
            self.device = device
            self.keys = keys
            self.pairwise = E2EELiveLocationPairwiseReceiver(ledger: ledger, senderKeys: keys)
            self.points = E2EELiveLocationPointReceiver(ledger: ledger, senderKeys: keys)
        }

        func fail(_ fault: Fault) { lock.withLock { faults.append(fault) } }

        var boundEpochs: [UInt32] {
            lock.withLock {
                keyReceptions.compactMap { reception -> UInt32? in
                    guard case .keyBound(let binding)? = reception else { return nil }
                    return binding.epoch
                }
            }
        }

        var lastPoint: E2EELiveLocationPointReception? { lock.withLock { pointReceptions.last } }

        func deliver(_ signal: E2EELiveLocationSignal, conversationId: String, to peerUserId: String) async throws -> E2EELiveLocationAudience {
            let fault = lock.withLock { () -> Fault? in faults.isEmpty ? nil : faults.removeFirst() }
            if fault == .lostBeforeBob { throw URLError(.notConnectedToInternet) }
            let plaintext = try signal.encoded()
            let origin = E2EELiveLocationOrigin(
                conversationId: conversationId, senderUserId: E2EELiveLocationEpochNumberingTests.alice,
                senderDeviceId: E2EELiveLocationEpochNumberingTests.aliceDevice
            )
            let receiver = pairwise
            let reception = try device.vault.write { transaction in try receiver.receive(plaintext, from: origin, in: transaction) }
            lock.withLock { keyReceptions.append(reception) }
            if fault == .lostAfterBob { throw URLError(.networkConnectionLost) }
            return E2EELiveLocationAudience(
                recipients: [E2EELiveLocationRecipient(userId: E2EELiveLocationEpochNumberingTests.bob, deviceId: 1, registrationId: 11)],
                unapprovedOwnDevices: []
            )
        }

        func relay(_ point: E2EELiveLocationPointRequestBody, conversationId: String) async throws -> E2EELiveLocationPointReceipt {
            let served = E2EELiveLocationPointServed(
                conversationId: conversationId, senderUserId: E2EELiveLocationEpochNumberingTests.alice,
                senderDeviceId: point.senderDeviceId, body: point.body, relayedAt: "2026-12-19T12:00:00.000Z"
            )
            let reception = try points.receive(served)
            lock.withLock { pointReceptions.append(reception) }
            return E2EELiveLocationPointReceipt(recipients: point.recipients.count)
        }

        func probe() async throws -> E2EELiveLocationRelayAvailability { .offered }
    }

    // MARK: - Le banc

    private struct Bench {
        let clock: OSAllocatedUnfairLock<Int64>
        let alice: E2EETestDevice
        let bob: BobOnTheWire

        var now: Int64 { clock.withLock { $0 } }
        func move(by milliseconds: Int64) { clock.withLock { $0 += milliseconds } }

        var date: @Sendable () -> Date {
            let clock = clock
            return { Date(timeIntervalSince1970: Double(clock.withLock { $0 }) / 1000) }
        }

        /// Une instance de l'émetteur sur le coffre d'Alice : en créer une seconde, c'est relancer l'app.
        func sender() -> E2EELiveLocationShareSender {
            let keys = E2EELiveLocationSenderKeys(local: alice.address, store: alice.store, vault: alice.vault, lock: alice.lock, now: date)
            return E2EELiveLocationShareSender(
                share: E2EELiveLocationShare(
                    conversationId: LiveLocationTestShare.conversation, peerUserId: E2EELiveLocationEpochNumberingTests.bob,
                    shareId: LiveLocationTestShare.shareId, window: E2EELiveLocationEpochNumberingTests.window
                ),
                local: E2EELocalDevice(userId: E2EELiveLocationEpochNumberingTests.alice, deviceId: E2EELiveLocationEpochNumberingTests.aliceDevice, registrationId: 1234),
                senderKeys: keys, courier: bob, points: bob, now: date
            )
        }

        func point(seq: Int64) -> E2EELiveLocationPoint {
            E2EELiveLocationPoint(
                header: E2EELiveLocationHeader(
                    conversationId: LiveLocationTestShare.conversation, sentAt: now,
                    authorUserId: E2EELiveLocationEpochNumberingTests.alice, authorDeviceId: E2EELiveLocationEpochNumberingTests.aliceDevice
                ),
                shareId: LiveLocationTestShare.shareId, seq: seq, window: E2EELiveLocationEpochNumberingTests.window,
                latitude: 48.8566, longitude: 2.3522
            )
        }

        func aliceRows(_ kind: E2EERecordKind) throws -> [String] {
            try alice.vault.read { try $0.keys(of: kind) }
        }
    }

    private func makeBench() throws -> Bench {
        let clock = OSAllocatedUnfairLock(initialState: Self.start + 1_000)
        let now: @Sendable () -> Date = { Date(timeIntervalSince1970: Double(clock.withLock { $0 }) / 1000) }
        let alice = try E2EETestDevice.make(userId: Self.alice, deviceId: Self.aliceDevice)
        let bobDevice = try E2EETestDevice.make(userId: Self.bob)
        let bob = BobOnTheWire(device: bobDevice, now: now)
        return Bench(clock: clock, alice: alice, bob: bob)
    }

    /// Envoie un point et rend ce que Bob en a fait.
    private func send(_ bench: Bench, by sender: E2EELiveLocationShareSender, seq: Int64) async throws -> (E2EELiveLocationSendOutcome, E2EELiveLocationPointReception?, E2EELiveLocationPoint) {
        let point = bench.point(seq: seq)
        let expected = try E2EELiveLocationEmitter.quantized(point)
        let outcome = try await sender.send(point)
        return (outcome, bench.bob.lastPoint, expected)
    }

    // MARK: - Les témoins

    /// Mutation qui le fait tomber : un numéro dérivé de la mémoire de l'instance (l'ancien `nextEpochNumber()`). La
    /// seconde instance repart à 0 : chez Alice, le bail neuf peut être évincé par ceux de l'instance précédente ; chez
    /// Bob, la clé est refusée (`staleEpoch`) et le point reste sans lien.
    func test_aSenderRelaunchedMidShare_takesANumberAboveEveryOneItDistributed_andBobReadsItsPoints() async throws {
        let bench = try makeBench()
        let first = bench.sender()
        _ = try await send(bench, by: first, seq: 1)
        bench.move(by: Self.aboutToAge)
        let (beforeRelaunch, _, _) = try await send(bench, by: first, seq: 2)
        XCTAssertEqual(beforeRelaunch, .sent(recipients: 1))
        XCTAssertEqual(bench.bob.boundEpochs, [0, 1], "la clé suivante était partie avant la relance")

        let relaunched = bench.sender()
        let (outcome, reception, expected) = try await send(bench, by: relaunched, seq: 3)

        XCTAssertEqual(outcome, .sent(recipients: 1))
        XCTAssertEqual(bench.bob.boundEpochs, [0, 1, 2], "la relance reprend au-dessus de tout ce qui a été distribué")
        XCTAssertEqual(reception, .admitted(expected), "le premier point de l'instance relancée s'ouvre chez Bob")
    }

    /// Mutations qui le font tomber : une clé ratée qui reste au coffre (le bail suivant évince alors l'époque 0, que
    /// l'émetteur scelle encore, et le point 3 lève), ou un numéro réutilisé (Bob lierait 1, jamais 2).
    func test_aNextKeyLostBeforeBob_isErased_theCurrentEpochKeepsSealing_andTheRetryTakesAFreshNumber() async throws {
        let bench = try makeBench()
        let sender = bench.sender()
        _ = try await send(bench, by: sender, seq: 1)
        bench.move(by: Self.aboutToAge)
        bench.bob.fail(.lostBeforeBob)

        let (failed, duringFailure, expectedDuring) = try await send(bench, by: sender, seq: 2)
        XCTAssertEqual(failed, .sent(recipients: 1), "l'échec de la clé suivante n'empêche pas le point de partir")
        XCTAssertEqual(duringFailure, .admitted(expectedDuring))
        XCTAssertEqual(try bench.aliceRows(.senderKey).count, 1, "la clé dont la remise a échoué est effacée")

        let (retried, afterRetry, expectedAfter) = try await send(bench, by: sender, seq: 3)
        XCTAssertEqual(retried, .sent(recipients: 1), "l'époque courante a survécu au bail de la nouvelle tentative")
        XCTAssertEqual(afterRetry, .admitted(expectedAfter))
        XCTAssertEqual(bench.bob.boundEpochs, [0, 2], "le numéro 1, consommé par la remise ratée, ne sert plus")

        bench.move(by: E2EELiveLocationEpochPolicy.leadMs)
        let (promoted, underNext, expectedNext) = try await send(bench, by: sender, seq: 4)
        XCTAssertEqual(promoted, .sent(recipients: 1))
        XCTAssertEqual(underNext, .admitted(expectedNext), "les points de l'époque reprise s'ouvrent chez Bob")
    }

    /// Le cas mobile ordinaire : la passerelle a accepté la clé, la réponse s'est perdue. Mutation qui le fait tomber :
    /// un numéro réutilisé. La nouvelle tentative reprendrait 1 sous un autre `distributionId` : Bob la refuserait
    /// (`staleEpoch`) et ne lirait aucun point de l'époque promue.
    func test_aNextKeyThatReachedBobButWhoseDeliveryThrew_isNeverReplacedUnderTheSameNumber() async throws {
        let bench = try makeBench()
        let sender = bench.sender()
        _ = try await send(bench, by: sender, seq: 1)
        bench.move(by: Self.aboutToAge)
        bench.bob.fail(.lostAfterBob)

        let (failed, _, _) = try await send(bench, by: sender, seq: 2)
        XCTAssertEqual(failed, .sent(recipients: 1))
        XCTAssertEqual(bench.bob.boundEpochs, [0, 1], "Bob a lié la clé dont l'émetteur croit la remise ratée")

        let (retried, duringLead, _) = try await send(bench, by: sender, seq: 3)
        XCTAssertEqual(retried, .sent(recipients: 1), "l'émetteur scelle encore sous l'époque courante")
        XCTAssertEqual(bench.bob.boundEpochs, [0, 1, 2], "la nouvelle tentative prend un numéro que Bob n'a jamais vu")
        XCTAssertEqual(duringLead, .refused(.unboundDistribution),
                       "résidu connu, #25000 : Bob a délié l'époque 0 que l'émetteur scelle encore pendant le préavis ; ce témoin passe à .admitted avec son correctif")

        bench.move(by: E2EELiveLocationEpochPolicy.leadMs)
        let (promoted, underNext, expectedNext) = try await send(bench, by: sender, seq: 4)
        XCTAssertEqual(promoted, .sent(recipients: 1))
        XCTAssertEqual(underNext, .admitted(expectedNext), "les points de l'époque reprise s'ouvrent chez Bob")
    }

    /// Mutation qui le fait tomber : une clé de premier point ratée qui reste au coffre, ou un numéro réutilisé.
    func test_aFirstKeyLostBeforeBob_isErased_andTheNextPointTakesTheNextNumber() async throws {
        let bench = try makeBench()
        let sender = bench.sender()
        bench.bob.fail(.lostBeforeBob)

        do {
            _ = try await sender.send(bench.point(seq: 1))
            XCTFail("une clé non remise ne laisse partir aucun point")
        } catch {
            XCTAssertEqual(try bench.aliceRows(.senderKey), [], "la clé dont la remise a échoué est effacée")
        }
        let (outcome, reception, expected) = try await send(bench, by: sender, seq: 2)

        XCTAssertEqual(outcome, .sent(recipients: 1))
        XCTAssertEqual(reception, .admitted(expected))
        XCTAssertEqual(bench.bob.boundEpochs, [1])
        XCTAssertEqual(try bench.aliceRows(.senderKey).count, 1)
    }
}
