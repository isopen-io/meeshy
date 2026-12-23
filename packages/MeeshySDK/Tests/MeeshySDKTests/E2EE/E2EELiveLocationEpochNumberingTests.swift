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
    private static let retryDelay = E2EELiveLocationDistributionBackoff.firstDelayMs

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
        private var keysSent = 0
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
        /// Les arrêts que Bob a admis.
        var stopsReceived: Int {
            lock.withLock {
                keyReceptions.filter { reception in
                    if case .stopped? = reception { return true } else { return false }
                }.count
            }
        }
        /// Les clés qu'Alice a mises sur le fil, perdues ou refusées par Bob comprises : ce qui QUITTE son appareil.
        var keysDelivered: Int { lock.withLock { keysSent } }

        func deliver(_ signal: E2EELiveLocationSignal, conversationId: String, to peerUserId: String) async throws -> E2EELiveLocationAudience {
            let fault = lock.withLock { () -> Fault? in
                if case .key = signal { keysSent += 1 }
                return faults.isEmpty ? nil : faults.removeFirst()
            }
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

    // MARK: - Le coffre d'Alice, dont un effacement échoue ou dont un numéro est pris

    /// Le VRAI coffre d'Alice, avec deux pannes à armer : le prochain `forget(distributionId:)` lève (une base tenue par
    /// la NSE au-delà de son délai, un disque plein), ou la prochaine distribution trouve son numéro déjà pris par une
    /// autre instance, entre `nextEpoch` et elle. Tout le reste lui est délégué tel quel.
    private final class FaultyKeys: E2EELiveLocationSenderKeysProviding, @unchecked Sendable {
        private let real: E2EELiveLocationSenderKeys
        private let lock = NSLock()
        private var armed = false
        private var contended = false
        private var draws = 0

        init(_ real: E2EELiveLocationSenderKeys) { self.real = real }

        /// Les numéros demandés au coffre (`nextEpoch`), refusés compris.
        var numbersDrawn: Int { lock.withLock { draws } }

        func failNextForget() { lock.withLock { armed = true } }
        func contendNextDistribution() { lock.withLock { contended = true } }

        func forget(distributionId: String, of author: LiveLocationAuthor) throws {
            let fails = lock.withLock { () -> Bool in
                defer { armed = false }
                return armed
            }
            if fails { throw CocoaError(.fileWriteOutOfSpace) }
            try real.forget(distributionId: distributionId, of: author)
        }

        func nextEpoch(of shareId: String, by author: LiveLocationAuthor) throws -> UInt32? {
            lock.withLock { draws += 1 }
            return try real.nextEpoch(of: shareId, by: author)
        }
        func distribution(for epoch: E2EELiveLocationEpochKey, keeping sealing: E2EELiveLocationEpochKey?) throws -> Data {
            let contends = lock.withLock { () -> Bool in
                defer { contended = false }
                return contended
            }
            if contends {
                let rival = E2EELiveLocationEpochKey(
                    conversationId: epoch.conversationId, shareId: epoch.shareId,
                    distributionId: UUID().uuidString.lowercased(), epoch: epoch.epoch, window: epoch.window
                )
                _ = try real.distribution(for: rival, keeping: nil)
            }
            return try real.distribution(for: epoch, keeping: sealing)
        }
        func seal(_ padded: Data, under distributionId: String) throws -> Data { try real.seal(padded, under: distributionId) }
        func process(_ key: E2EELiveLocationKey, in transaction: any E2EERecordTransaction) throws { try real.process(key, in: transaction) }
        func open(_ sealed: Data, from author: LiveLocationAuthor) throws -> Data { try real.open(sealed, from: author) }
        func forget(shareId: String, of author: LiveLocationAuthor) throws { try real.forget(shareId: shareId, of: author) }
        func forget(shareId: String, of author: LiveLocationAuthor, in transaction: any E2EERecordTransaction) throws {
            try real.forget(shareId: shareId, of: author, in: transaction)
        }
        func forget(shareId: String, of author: LiveLocationAuthor, before epoch: UInt32) throws {
            try real.forget(shareId: shareId, of: author, before: epoch)
        }
        func stop(shareId: String, of author: LiveLocationAuthor, window: E2EELiveLocationWindow) throws {
            try real.stop(shareId: shareId, of: author, window: window)
        }
        func purgeExpired() throws { try real.purgeExpired() }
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

        func keys() -> E2EELiveLocationSenderKeys {
            E2EELiveLocationSenderKeys(local: alice.address, store: alice.store, vault: alice.vault, lock: alice.lock, now: date)
        }

        /// Une instance de l'émetteur sur le coffre d'Alice : en créer une seconde, c'est relancer l'app.
        func sender(keys: (any E2EELiveLocationSenderKeysProviding)? = nil) -> E2EELiveLocationShareSender {
            E2EELiveLocationShareSender(
                share: E2EELiveLocationShare(
                    conversationId: LiveLocationTestShare.conversation, peerUserId: E2EELiveLocationEpochNumberingTests.bob,
                    shareId: LiveLocationTestShare.shareId, window: E2EELiveLocationEpochNumberingTests.window
                ),
                local: E2EELocalDevice(userId: E2EELiveLocationEpochNumberingTests.alice, deviceId: E2EELiveLocationEpochNumberingTests.aliceDevice, registrationId: 1234),
                senderKeys: keys ?? self.keys(), courier: bob, points: bob, now: date
            )
        }

        static let fix = E2EELiveLocationFix(latitude: 48.8566, longitude: 2.3522)

        /// Le point que l'émetteur a scellé maintenant sous `seq` : ce que Bob doit en lire.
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

        func bobRows(_ kind: E2EERecordKind) throws -> [String] {
            try bob.device.vault.read { try $0.keys(of: kind) }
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

    /// Envoie une mesure et rend ce que Bob en a fait, et le point que l'émetteur a scellé (sa `seq` est celle du SDK).
    private func send(_ bench: Bench, by sender: E2EELiveLocationShareSender) async throws -> (E2EELiveLocationSendOutcome, E2EELiveLocationPointReception?, E2EELiveLocationPoint) {
        let outcome = try await sender.send(Bench.fix)
        let last = await sender.lastSequence
        let sequence = try XCTUnwrap(last, "aucun point scellé")
        let expected = try E2EELiveLocationEmitter.quantized(bench.point(seq: sequence))
        return (outcome, bench.bob.lastPoint, expected)
    }

    // MARK: - Les témoins

    /// Mutation qui le fait tomber : un numéro dérivé de la mémoire de l'instance (l'ancien `nextEpochNumber()`). La
    /// seconde instance repart à 0 : chez Alice, le bail neuf peut être évincé par ceux de l'instance précédente ; chez
    /// Bob, la clé est refusée (`staleEpoch`) et le point reste sans lien.
    func test_aSenderRelaunchedMidShare_takesANumberAboveEveryOneItDistributed_andBobReadsItsPoints() async throws {
        let bench = try makeBench()
        let first = bench.sender()
        _ = try await send(bench, by: first)
        bench.move(by: Self.aboutToAge)
        let (beforeRelaunch, _, _) = try await send(bench, by: first)
        XCTAssertEqual(beforeRelaunch, .sent(recipients: 1))
        XCTAssertEqual(bench.bob.boundEpochs, [0, 1], "la clé suivante était partie avant la relance")

        let relaunched = bench.sender()
        let (outcome, reception, expected) = try await send(bench, by: relaunched)

        XCTAssertEqual(outcome, .sent(recipients: 1))
        XCTAssertEqual(bench.bob.boundEpochs, [0, 1, 2], "la relance reprend au-dessus de tout ce qui a été distribué")
        XCTAssertEqual(reception, .admitted(expected), "le premier point de l'instance relancée s'ouvre chez Bob")
    }

    /// #25002 (constat R3 de l'audit de #24992) : le SDK possède la `seq`, et une relance ne la fait jamais reculer.
    /// Mutation qui le fait tomber : une `seq` tenue par la mémoire de l'instance (un compteur qui repart de 0, ou la `seq`
    /// que fournissait l'appelant, qui repartait de 1). Bob refuserait alors chaque point de l'instance relancée en
    /// `staleSequence`, jusqu'à ce que la nouvelle suite dépasse l'ancienne : des heures à un point par seconde.
    func test_aRelaunchedSender_sendsAFirstPointBobAdmits_aboveTheWholeSequenceOfThePreviousInstance() async throws {
        let bench = try makeBench()
        let first = bench.sender()
        var previous: [Int64] = []
        for _ in 0..<5 {
            bench.move(by: 1_000)
            let (outcome, reception, expected) = try await send(bench, by: first)
            XCTAssertEqual(outcome, .sent(recipients: 1))
            XCTAssertEqual(reception, .admitted(expected))
            previous.append(expected.seq)
        }
        let highest = try XCTUnwrap(previous.max())

        let relaunched = bench.sender()
        bench.move(by: 1_000)
        let (outcome, reception, expected) = try await send(bench, by: relaunched)

        XCTAssertEqual(outcome, .sent(recipients: 1))
        XCTAssertEqual(reception, .admitted(expected), "le premier point de l'instance relancée est admis chez Bob")
        XCTAssertGreaterThan(expected.seq, highest, "la relance ne fait pas reculer la seq")
    }

    /// Mutations qui le font tomber : une clé ratée qui reste au coffre jusqu'au bail suivant (deux clés au lieu d'une),
    /// ou un numéro réutilisé (Bob lierait 1, jamais 2).
    func test_aNextKeyLostBeforeBob_isErased_theCurrentEpochKeepsSealing_andTheRetryTakesAFreshNumber() async throws {
        let bench = try makeBench()
        let sender = bench.sender()
        _ = try await send(bench, by: sender)
        bench.move(by: Self.aboutToAge)
        bench.bob.fail(.lostBeforeBob)

        let (failed, duringFailure, expectedDuring) = try await send(bench, by: sender)
        XCTAssertEqual(failed, .sent(recipients: 1), "l'échec de la clé suivante n'empêche pas le point de partir")
        XCTAssertEqual(duringFailure, .admitted(expectedDuring))
        XCTAssertEqual(try bench.aliceRows(.senderKey).count, 1, "la clé dont la remise a échoué est effacée")

        let (held, underCurrent, expectedHeld) = try await send(bench, by: sender)
        XCTAssertEqual(held, .sent(recipients: 1))
        XCTAssertEqual(underCurrent, .admitted(expectedHeld))
        XCTAssertEqual(bench.bob.boundEpochs, [0], "aucune nouvelle clé avant le délai qui suit l'échec (#25003)")

        bench.move(by: Self.retryDelay)
        let (retried, afterRetry, expectedAfter) = try await send(bench, by: sender)
        XCTAssertEqual(retried, .sent(recipients: 1), "l'époque courante a survécu au bail de la nouvelle tentative")
        XCTAssertEqual(afterRetry, .admitted(expectedAfter))
        XCTAssertEqual(bench.bob.boundEpochs, [0, 2], "le numéro 1, consommé par la remise ratée, ne sert plus")

        bench.move(by: E2EELiveLocationEpochPolicy.leadMs)
        let (promoted, underNext, expectedNext) = try await send(bench, by: sender)
        XCTAssertEqual(promoted, .sent(recipients: 1))
        XCTAssertEqual(underNext, .admitted(expectedNext), "les points de l'époque reprise s'ouvrent chez Bob")
    }

    /// Le cas mobile ordinaire : la passerelle a accepté la clé, la réponse s'est perdue. Mutations qui le font tomber :
    /// un numéro réutilisé (la nouvelle tentative reprendrait 1 sous un autre `distributionId`, Bob la refuserait en
    /// `staleEpoch` et ne lirait aucun point de l'époque promue) ; et, depuis #25000, un destinataire qui évince l'époque 0
    /// dès qu'une troisième clé arrive, avant qu'aucun point ne soit admis sous une plus récente (le point 3, scellé
    /// sous 0 pendant le préavis, serait refusé en `unboundDistribution`). Le premier point sous l'époque promue efface
    /// chez Bob les clés qui la précèdent.
    func test_aNextKeyThatReachedBobButWhoseDeliveryThrew_isNeverReplacedUnderTheSameNumber() async throws {
        let bench = try makeBench()
        let sender = bench.sender()
        _ = try await send(bench, by: sender)
        bench.move(by: Self.aboutToAge)
        bench.bob.fail(.lostAfterBob)

        let (failed, _, _) = try await send(bench, by: sender)
        XCTAssertEqual(failed, .sent(recipients: 1))
        XCTAssertEqual(bench.bob.boundEpochs, [0, 1], "Bob a lié la clé dont l'émetteur croit la remise ratée")

        bench.move(by: Self.retryDelay)
        let (retried, duringLead, expectedDuring) = try await send(bench, by: sender)
        XCTAssertEqual(retried, .sent(recipients: 1), "l'émetteur scelle encore sous l'époque courante")
        XCTAssertEqual(bench.bob.boundEpochs, [0, 1, 2], "la nouvelle tentative prend un numéro que Bob n'a jamais vu")
        XCTAssertEqual(duringLead, .admitted(expectedDuring), "Bob lit encore l'époque 0 que l'émetteur scelle pendant le préavis")
        XCTAssertEqual(try bench.bobRows(.senderKey).count, 3, "aucun point n'est encore admis sous une époque plus récente")

        bench.move(by: E2EELiveLocationEpochPolicy.leadMs)
        let (promoted, underNext, expectedNext) = try await send(bench, by: sender)
        XCTAssertEqual(promoted, .sent(recipients: 1))
        XCTAssertEqual(underNext, .admitted(expectedNext), "les points de l'époque reprise s'ouvrent chez Bob")
        XCTAssertEqual(try bench.bobRows(.senderKey).count, 1, "le premier point sous l'époque 2 efface chez Bob les clés 0 et 1")
    }

    /// #25001 : l'effacement de la clé ratée lève, et l'émetteur scelle encore. Mutation qui le fait tomber : un bail neuf
    /// qui ne sait pas sous quelle époque l'émetteur scelle (l'ancien `keep()` gardait la plus récente des anciennes, la
    /// clé 1 jamais servie, et évinçait la 0 : le point 3 levait, et l'émetteur restait muet jusqu'à l'âge de l'époque).
    func test_aFailedKeyWhoseErasureThrew_neverEvictsTheEpochTheSenderStillSealsUnder() async throws {
        let bench = try makeBench()
        let keys = FaultyKeys(bench.keys())
        let sender = bench.sender(keys: keys)
        _ = try await send(bench, by: sender)
        bench.move(by: Self.aboutToAge)
        bench.bob.fail(.lostBeforeBob)
        keys.failNextForget()

        let (failed, duringFailure, expectedDuring) = try await send(bench, by: sender)
        XCTAssertEqual(failed, .sent(recipients: 1))
        XCTAssertEqual(duringFailure, .admitted(expectedDuring))
        XCTAssertEqual(try bench.aliceRows(.senderKey).count, 2, "l'effacement de la clé ratée a levé : elle reste au coffre")

        bench.move(by: Self.retryDelay)
        let (retried, afterRetry, expectedAfter) = try await send(bench, by: sender)
        XCTAssertEqual(retried, .sent(recipients: 1), "le bail neuf n'évince pas l'époque que l'émetteur scelle encore")
        XCTAssertEqual(afterRetry, .admitted(expectedAfter))
        XCTAssertEqual(try bench.aliceRows(.senderKey).count, 2, "la clé jamais servie s'efface dans la transaction du bail neuf")
        XCTAssertEqual(bench.bob.boundEpochs, [0, 2])

        bench.move(by: E2EELiveLocationEpochPolicy.leadMs)
        let (promoted, underNext, expectedNext) = try await send(bench, by: sender)
        XCTAssertEqual(promoted, .sent(recipients: 1))
        XCTAssertEqual(underNext, .admitted(expectedNext))
    }

    /// Mutation qui le fait tomber : une clé de premier point ratée qui reste au coffre, ou un numéro réutilisé.
    func test_aFirstKeyLostBeforeBob_isErased_andTheNextPointTakesTheNextNumber() async throws {
        let bench = try makeBench()
        let sender = bench.sender()
        bench.bob.fail(.lostBeforeBob)

        do {
            _ = try await sender.send(Bench.fix)
            XCTFail("une clé non remise ne laisse partir aucun point")
        } catch {
            XCTAssertEqual(try bench.aliceRows(.senderKey), [], "la clé dont la remise a échoué est effacée")
        }
        bench.move(by: Self.retryDelay)
        let (outcome, reception, expected) = try await send(bench, by: sender)

        XCTAssertEqual(outcome, .sent(recipients: 1))
        XCTAssertEqual(reception, .admitted(expected))
        XCTAssertEqual(bench.bob.boundEpochs, [1])
        XCTAssertEqual(try bench.aliceRows(.senderKey).count, 1)
    }

    // MARK: - Un seul émetteur, un numéro pris, une marque illisible (#25003)

    /// `epochAlreadyUsed` est transitoire : un numéro pris par une autre instance entre `nextEpoch` et la distribution
    /// saute le point, et le suivant tire un numéro neuf. Mutation qui le fait tomber : le refus qui remonte de `send`
    /// (le partage s'arrêterait sur une course qu'aucune faute n'a causée).
    func test_anEpochNumberTakenBetweenItsDrawAndItsDistribution_skipsThePoint_andTheNextPointTakesAFreshNumber() async throws {
        let bench = try makeBench()
        let keys = FaultyKeys(bench.keys())
        let sender = bench.sender(keys: keys)
        keys.contendNextDistribution()

        let contended = try await sender.send(Bench.fix)
        XCTAssertEqual(contended, .skipped(.awaitingKey))
        XCTAssertEqual(bench.bob.boundEpochs, [], "aucune clé n'est partie sous le numéro pris")

        bench.move(by: Self.retryDelay)
        let (outcome, reception, expected) = try await send(bench, by: sender)
        XCTAssertEqual(outcome, .sent(recipients: 1))
        XCTAssertEqual(reception, .admitted(expected))
        XCTAssertEqual(bench.bob.boundEpochs, [1], "le point suivant prend un numéro au-dessus de celui qui a été pris")
    }

    private var share: E2EELiveLocationShare {
        E2EELiveLocationShare(
            conversationId: LiveLocationTestShare.conversation, peerUserId: Self.bob, shareId: LiveLocationTestShare.shareId, window: Self.window
        )
    }

    private var local: E2EELocalDevice { E2EELocalDevice(userId: Self.alice, deviceId: Self.aliceDevice, registrationId: 1234) }

    /// Un seul émetteur par (appareil, partage), constat R4 de #24992 et F2 de #24997. Deux producteurs du même partage
    /// reçoivent la même instance, et Bob lit chacun de leurs points. Mutation qui la fait tomber : un registre qui rend
    /// une instance neuve à chaque demande. La première clé de la seconde, qui ne scelle sous rien, efface au coffre la
    /// clé de la première, et le troisième point lève.
    func test_twoProducersOfTheSameShare_getOneSender_andBobReadsEveryPointOfBoth() async throws {
        let bench = try makeBench()
        let registry = E2EELiveLocationSenderRegistry(now: bench.date)
        let first = try await registry.sender(for: share, local: local, senderKeys: bench.keys(), courier: bench.bob, points: bench.bob)
        let second = try await registry.sender(for: share, local: local, senderKeys: bench.keys(), courier: bench.bob, points: bench.bob)
        XCTAssertTrue(first === second, "un seul émetteur par appareil et par partage")

        for producer in [first, second, first] {
            bench.move(by: 1_000)
            let (outcome, reception, expected) = try await send(bench, by: producer)
            XCTAssertEqual(outcome, .sent(recipients: 1))
            XCTAssertEqual(reception, .admitted(expected))
        }
        XCTAssertEqual(bench.bob.boundEpochs, [0], "une seule clé pour les deux producteurs")
    }

    /// Le registre refuse le même partage sous une autre fenêtre, garde arrêté un partage arrêté tant que sa fenêtre
    /// court, et oublie un partage fini. Mutations qui le font tomber : une entrée remplacée par une demande divergente,
    /// ou un partage arrêté qui repart sous un émetteur neuf.
    func test_theRegistry_refusesAConflictingShare_keepsAStoppedShareStopped_andForgetsAnEndedOne() async throws {
        let bench = try makeBench()
        let registry = E2EELiveLocationSenderRegistry(now: bench.date)
        let sender = try await registry.sender(for: share, local: local, senderKeys: bench.keys(), courier: bench.bob, points: bench.bob)
        let longer = E2EELiveLocationShare(
            conversationId: share.conversationId, peerUserId: share.peerUserId, shareId: share.shareId,
            window: E2EELiveLocationWindow(startedAt: Self.window.startedAt, expiresAt: Self.window.expiresAt + 60_000)
        )
        do {
            _ = try await registry.sender(for: longer, local: local, senderKeys: bench.keys(), courier: bench.bob, points: bench.bob)
            XCTFail("le même partage sous une autre fenêtre est refusé")
        } catch {
            XCTAssertEqual(error as? E2EELiveLocationSenderRegistryError, .conflictingShare)
        }

        _ = try await send(bench, by: sender)
        try await sender.stop()
        let again = try await registry.sender(for: share, local: local, senderKeys: bench.keys(), courier: bench.bob, points: bench.bob)
        let afterStop = try await again.send(Bench.fix)
        XCTAssertTrue(again === sender)
        XCTAssertEqual(afterStop, .skipped(.ended), "un partage arrêté ne repart pas sous un émetteur neuf")

        bench.move(by: Self.window.expiresAt + E2EELiveLocationContract.clockToleranceMs + 1 - bench.now)
        _ = try await registry.sender(for: longer, local: local, senderKeys: bench.keys(), courier: bench.bob, points: bench.bob)
        let held = await registry.count
        XCTAssertEqual(held, 1, "le partage fini est oublié, la demande suivante ouvre une entrée neuve")
    }

    /// #25066 (constat M2) : l'arrêt d'un partage est durable. Après un arrêt puis une relance (un registre neuf, donc un
    /// émetteur neuf sur le même coffre), aucune clé ne part pour ce partage. Mutation qui le fait tomber : l'arrêt qui
    /// efface la marque d'époque (l'ancien `forget(shareId:of:)`) ; l'instance relancée repart à l'époque 0 et met une
    /// clé sur le fil, que Bob ne refuse que tant qu'il se souvient de l'arrêt.
    func test_aShareStoppedThenRelaunched_neverPutsAKeyOnTheWireAgain() async throws {
        let bench = try makeBench()
        let first = bench.sender()
        _ = try await send(bench, by: first)
        try await first.stop()
        XCTAssertEqual(bench.bob.keysDelivered, 1)

        for _ in 0..<2 {
            bench.move(by: Self.retryDelay)
            let relaunched = try await E2EELiveLocationSenderRegistry(now: bench.date)
                .sender(for: share, local: local, senderKeys: bench.keys(), courier: bench.bob, points: bench.bob)
            let outcome = try await relaunched.send(Bench.fix)
            XCTAssertEqual(outcome, .skipped(.ended))
        }

        XCTAssertEqual(bench.bob.keysDelivered, 1, "aucune clé ne part après l'arrêt, même sous un émetteur neuf")
        XCTAssertEqual(try bench.aliceRows(.senderKey), [])
        XCTAssertEqual(try bench.aliceRows(.liveLocationEpochMark).count, 1, "la pierre tombale reste au coffre")
    }

    /// #25065 : un partage qui a tiré son plafond de numéros ne distribue plus rien, même sous une instance neuve. Étendu
    /// pour #25098 (constat F-a) : il s'arrête comme un arrêt. Ses clés s'effacent, sa pierre tombale refuse tout numéro
    /// après une relance, Bob reçoit l'arrêt, et le point suivant ne rouvre pas le coffre. Mutations qui le font tomber :
    /// aucun plafond (la clé `maxEpochsPerShare` partirait vers Bob) ; l'ancien `current = nil` sans arrêt (la dernière
    /// clé reste au coffre, Bob attend, chaque point tire de nouveau un numéro).
    func test_aShareThatReachedItsEpochCap_distributesNoKey_andStopsLikeAStop() async throws {
        let bench = try makeBench()
        let last = LiveLocationTestShare.epochKey(
            distributionId: LiveLocationTestShare.distributionId(), epoch: E2EELiveLocationEpochPolicy.maxEpochsPerShare - 1, window: Self.window
        )
        _ = try bench.keys().distribution(for: last, keeping: nil)
        let keys = FaultyKeys(bench.keys())
        let sender = bench.sender(keys: keys)

        let outcome = try await sender.send(Bench.fix)
        bench.move(by: Self.retryDelay)
        let after = try await sender.send(Bench.fix)

        XCTAssertEqual(outcome, .skipped(.ended))
        XCTAssertEqual(after, .skipped(.ended))
        XCTAssertEqual(bench.bob.keysDelivered, 0)
        XCTAssertNil(bench.bob.lastPoint)
        XCTAssertEqual(bench.bob.stopsReceived, 1, "Bob est prévenu que le partage s'arrête")
        XCTAssertEqual(try bench.aliceRows(.senderKey), [], "la dernière clé s'efface")
        XCTAssertEqual(keys.numbersDrawn, 1, "le point suivant ne rouvre pas le coffre")
        let author = LiveLocationTestShare.author(Self.alice, Self.aliceDevice)
        XCTAssertThrowsError(try bench.keys().nextEpoch(of: LiveLocationTestShare.shareId, by: author)) { error in
            XCTAssertEqual(error as? E2EELiveLocationSenderKeyError, .shareStopped, "la pierre tombale tient après une relance")
        }
    }

    /// #25003 (constat R6) : une marque d'époque illisible arrête la distribution (repli fermé). Le partage ne tire plus
    /// aucun numéro, aucune clé ne part, aucun point n'est scellé. Mutation qui le fait tomber : la marque illisible
    /// effacée (l'ancien repli ouvert), qui laisse la numérotation repartir des seuls baux.
    func test_anUnreadableEpochMark_stopsTheShareFromDistributing() async throws {
        let bench = try makeBench()
        try bench.alice.vault.write { transaction in
            try transaction.save(Data(#"{"epochNumber":4}"#.utf8), as: .liveLocationEpochMark, UUID().uuidString.lowercased())
        }
        let sender = bench.sender()

        do {
            _ = try await sender.send(Bench.fix)
            XCTFail("une marque illisible ne laisse partir aucune clé")
        } catch {
            XCTAssertEqual(error as? E2EELiveLocationSenderKeyError, .numberingHalted)
        }
        XCTAssertEqual(bench.bob.boundEpochs, [])
        XCTAssertEqual(try bench.aliceRows(.senderKey), [])
        XCTAssertNil(bench.bob.lastPoint)
        XCTAssertEqual(try bench.aliceRows(.liveLocationEpochMark).count, 1, "la ligne illisible n'est pas effacée")
    }
}
