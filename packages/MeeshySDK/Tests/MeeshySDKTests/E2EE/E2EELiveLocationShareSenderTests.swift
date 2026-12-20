import Foundation
import os
import XCTest
@testable import MeeshyE2EE
@testable import MeeshySDK

/// **L'émetteur d'un partage de position en direct chiffré (#24660, lot 3b-2).** Horloge, Sender Keys, remise par
/// paire et relais simulés : ce qui se juge ici est l'ORDRE. Une clé neuve part avant tout point qu'elle scelle ; un
/// 409 Sesame fait tourner la clé ; à l'arrêt, la clé s'efface AVANT que l'arrêt ne parte.
final class E2EELiveLocationShareSenderTests: XCTestCase {
    private static let start: Int64 = 1_790_000_000_000
    private let alice = String(repeating: "a1", count: 12)
    private let bob = String(repeating: "b2", count: 12)
    private let window = E2EELiveLocationWindow(
        startedAt: E2EELiveLocationShareSenderTests.start, expiresAt: E2EELiveLocationShareSenderTests.start + 4 * 3_600_000
    )
    private var local: E2EELocalDevice { E2EELocalDevice(userId: alice, deviceId: 3, registrationId: 1234) }
    private var share: E2EELiveLocationShare {
        E2EELiveLocationShare(conversationId: LiveLocationTestShare.conversation, peerUserId: bob, shareId: LiveLocationTestShare.shareId, window: window)
    }

    // MARK: - Les doublures

    /// Ce qui s'est passé, dans l'ordre : `key:<distributionId>`, `seal:<distributionId>`, `stop`, `forget`.
    private final class Journal: @unchecked Sendable {
        private let lock = NSLock()
        private var entries: [String] = []

        func append(_ entry: String) { lock.withLock { entries.append(entry) } }
        var all: [String] { lock.withLock { entries } }
    }

    /// Ne modélise ni les baux ni leur éviction : les témoins qui en dépendent sont sur le vrai coffre
    /// (`E2EELiveLocationEpochNumberingTests`).
    private final class FakeSenderKeys: E2EELiveLocationSenderKeysProviding, @unchecked Sendable {
        let journal: Journal
        private let lock = NSLock()
        private var highest: UInt32?
        private var sealed: [E2EELiveLocationPoint] = []
        init(journal: Journal) { self.journal = journal }

        /// Les points scellés, relus par le lecteur du canal des points : ce que le SDK a écrit dans chacun.
        var sealedPoints: [E2EELiveLocationPoint] { lock.withLock { sealed } }

        func nextEpoch(of shareId: String, by author: LiveLocationAuthor) throws -> UInt32? {
            lock.withLock { highest.map { $0 + 1 } ?? 0 }
        }
        func distribution(for epoch: E2EELiveLocationEpochKey, keeping sealing: E2EELiveLocationEpochKey?) throws -> Data {
            lock.withLock { highest = max(highest ?? epoch.epoch, epoch.epoch) }
            return Data((epoch.distributionId + String(repeating: "-", count: 100)).utf8)
        }
        func forget(distributionId: String, of author: LiveLocationAuthor) throws {
            journal.append("forget-key:\(distributionId)")
        }
        func seal(_ padded: Data, under distributionId: String) throws -> Data {
            journal.append("seal:\(distributionId)")
            let origin = E2EELiveLocationOrigin(
                conversationId: LiveLocationTestShare.conversation, senderUserId: String(repeating: "a1", count: 12), senderDeviceId: 3
            )
            if case .admitted(let point) = E2EELiveLocationReader.openSealedPoint(padded, from: origin) {
                lock.withLock { sealed.append(point) }
            }
            return Data("sealed:\(distributionId)".utf8)
        }
        func process(_ key: E2EELiveLocationKey, in transaction: any E2EERecordTransaction) throws {}
        func open(_ sealed: Data, from author: LiveLocationAuthor) throws -> Data { Data() }
        func forget(shareId: String, of author: LiveLocationAuthor) throws {
            journal.append("forget:\(author.userId).\(author.deviceId):\(shareId)")
        }
        func forget(shareId: String, of author: LiveLocationAuthor, in transaction: any E2EERecordTransaction) throws {}
        func forget(shareId: String, of author: LiveLocationAuthor, before epoch: UInt32) throws {}
        func stop(shareId: String, of author: LiveLocationAuthor, window: E2EELiveLocationWindow) throws {
            journal.append("stop-share:\(author.userId).\(author.deviceId):\(shareId):\(window.expiresAt)")
        }
        func purgeExpired() throws {}
    }

    private final class FakeCourier: E2EELiveLocationCourier, @unchecked Sendable {
        let journal: Journal
        private let lock = NSLock()
        private var failures = 0
        private var keyTries = 0
        private var delivered: [E2EELiveLocationSignal] = []
        private var duringKey: (@Sendable () async -> Void)?
        static let audience = E2EELiveLocationAudience(
            recipients: [E2EELiveLocationRecipient(userId: String(repeating: "b2", count: 12), deviceId: 1, registrationId: 11)],
            unapprovedOwnDevices: [7]
        )

        init(journal: Journal) { self.journal = journal }

        func failNext(times: Int = 1) { lock.withLock { failures += times } }
        /// Les remises de clé tentées, échouées comprises.
        var keyAttempts: Int { lock.withLock { keyTries } }
        /// Ce qui se passe PENDANT la remise de la prochaine clé : l'émetteur est suspendu, son acteur reste ouvert.
        func duringNextKey(_ action: @escaping @Sendable () async -> Void) { lock.withLock { duringKey = action } }
        var signals: [E2EELiveLocationSignal] { lock.withLock { delivered } }

        func deliver(_ signal: E2EELiveLocationSignal, conversationId: String, to peerUserId: String) async throws -> E2EELiveLocationAudience {
            let fails = lock.withLock { () -> Bool in
                if case .key = signal { keyTries += 1 }
                guard failures > 0 else { return false }
                failures -= 1
                return true
            }
            if fails { throw URLError(.notConnectedToInternet) }
            if case .key = signal, let action = lock.withLock({ () -> (@Sendable () async -> Void)? in
                defer { duringKey = nil }
                return duringKey
            }) {
                await action()
            }
            lock.withLock { delivered.append(signal) }
            switch signal {
            case .key(let key): journal.append("key:\(key.distributionId)")
            case .stop: journal.append("stop")
            case .point: journal.append("point-pairwise")
            }
            return Self.audience
        }
    }

    private final class FakePoints: E2EELiveLocationPointTransporting, @unchecked Sendable {
        private let lock = NSLock()
        private var mismatches = 0
        private var requests: [E2EELiveLocationPointRequestBody] = []
        private var duringRelay: (@Sendable () async -> Void)?

        func refuse(times: Int) { lock.withLock { mismatches = times } }
        var relayed: [E2EELiveLocationPointRequestBody] { lock.withLock { requests } }
        /// Ce qui se passe PENDANT le prochain relais : l'émetteur est suspendu, son acteur reste ouvert.
        func duringNextRelay(_ action: @escaping @Sendable () async -> Void) { lock.withLock { duringRelay = action } }

        func relay(_ point: E2EELiveLocationPointRequestBody, conversationId: String) async throws -> E2EELiveLocationPointReceipt {
            if let action = lock.withLock({ () -> (@Sendable () async -> Void)? in
                defer { duringRelay = nil }
                return duringRelay
            }) {
                await action()
            }
            let refuses = lock.withLock { () -> Bool in
                requests.append(point)
                guard mismatches > 0 else { return false }
                mismatches -= 1
                return true
            }
            if refuses { throw E2EEDevicesMismatch(missing: [E2EEDeviceRef(userId: String(repeating: "b2", count: 12), deviceId: 2)]) }
            return E2EELiveLocationPointReceipt(recipients: point.recipients.count)
        }

        func probe() async throws -> E2EELiveLocationRelayAvailability { .offered }
    }

    private struct Bench {
        let clock: OSAllocatedUnfairLock<Int64>
        let journal: Journal
        let courier: FakeCourier
        let points: FakePoints
        let senderKeys: FakeSenderKeys
        let sender: E2EELiveLocationShareSender

        func move(to instant: Int64) { clock.withLock { $0 = instant } }
        var now: Int64 { clock.withLock { $0 } }
    }

    private func makeBench() -> Bench {
        let clock = OSAllocatedUnfairLock(initialState: Self.start + 1_000)
        let journal = Journal()
        let courier = FakeCourier(journal: journal)
        let points = FakePoints()
        let senderKeys = FakeSenderKeys(journal: journal)
        let sender = E2EELiveLocationShareSender(
            share: share, local: local, senderKeys: senderKeys, courier: courier, points: points,
            now: { Date(timeIntervalSince1970: Double(clock.withLock { $0 }) / 1000) }
        )
        return Bench(clock: clock, journal: journal, courier: courier, points: points, senderKeys: senderKeys, sender: sender)
    }

    private let fix = E2EELiveLocationFix(latitude: 48.8566, longitude: 2.3522)

    /// L'arrêt au coffre : les clés du partage s'effacent et sa pierre tombale tient jusqu'au terme de sa fenêtre (#25066).
    private var stopShare: String { "stop-share:\(alice).3:\(LiveLocationTestShare.shareId):\(window.expiresAt)" }

    private func keys(_ bench: Bench) -> [E2EELiveLocationKey] {
        bench.courier.signals.compactMap { signal in
            guard case .key(let key) = signal else { return nil }
            return key
        }
    }

    // MARK: - Les témoins

    func test_theFirstPoint_distributesAKeyFirst_thenSealsUnderIt_andRelaysToItsAudience() async throws {
        let bench = makeBench()

        let outcome = try await bench.sender.send(fix)

        let key = try XCTUnwrap(keys(bench).first)
        XCTAssertEqual(outcome, .sent(recipients: 1))
        XCTAssertEqual(bench.journal.all, ["key:\(key.distributionId)", "seal:\(key.distributionId)"])
        XCTAssertEqual(key.epoch, 0)
        XCTAssertTrue(E2EELiveLocationContract.isDistributionId(key.distributionId))
        XCTAssertEqual(key.header.authorUserId, alice)
        XCTAssertEqual(key.header.authorDeviceId, 3)
        let relayed = try XCTUnwrap(bench.points.relayed.first)
        XCTAssertEqual(relayed.senderDeviceId, 3)
        XCTAssertEqual(relayed.recipients, FakeCourier.audience.recipients, "les points vont à ceux qui ont reçu la clé")
        XCTAssertEqual(relayed.unapprovedOwnDevices, [7])
        let usage = await bench.sender.currentEpoch
        XCTAssertEqual(usage?.sealedPoints, 1)
    }

    func test_aSecondPointOfTheSameEpoch_distributesNoKey() async throws {
        let bench = makeBench()
        _ = try await bench.sender.send(fix)

        _ = try await bench.sender.send(fix)

        XCTAssertEqual(keys(bench).count, 1)
        XCTAssertEqual(bench.points.relayed.count, 2)
    }

    func test_nearingAnHour_theNextKeyLeavesAhead_andTakesOverAtTheHour() async throws {
        let bench = makeBench()
        _ = try await bench.sender.send(fix)
        let first = try XCTUnwrap(keys(bench).first)

        bench.move(to: bench.now + E2EELiveLocationEpochPolicy.maxAgeMs - E2EELiveLocationEpochPolicy.leadMs)
        _ = try await bench.sender.send(fix)
        let second = try XCTUnwrap(keys(bench).last)
        XCTAssertEqual(second.epoch, 1)
        XCTAssertEqual(bench.journal.all.last, "seal:\(first.distributionId)", "sous l'ancienne clé, tant que la nouvelle n'a pas fait son préavis")

        bench.move(to: bench.now + E2EELiveLocationEpochPolicy.leadMs)
        _ = try await bench.sender.send(fix)
        XCTAssertEqual(keys(bench).count, 2, "la clé suivante était déjà partie")
        XCTAssertEqual(bench.journal.all.last, "seal:\(second.distributionId)")
    }

    func test_aMembershipChange_rotatesTheKeyAtOnce() async throws {
        let bench = makeBench()
        _ = try await bench.sender.send(fix)

        await bench.sender.noteMembersChanged()
        _ = try await bench.sender.send(fix)

        XCTAssertEqual(keys(bench).map(\.epoch), [0, 1])
        XCTAssertEqual(bench.journal.all.last, "seal:\(keys(bench)[1].distributionId)")
    }

    /// Une rotation jette la clé suivante déjà partie : elle s'efface du coffre. Mutation qui le fait tomber : retirer
    /// `retire(dropped.key)` de la branche `.rotate`, ce qui laisse au coffre une clé que plus rien ne servira.
    func test_aMembershipChange_afterTheNextKeyLeft_erasesThatDroppedKey() async throws {
        let bench = makeBench()
        _ = try await bench.sender.send(fix)
        bench.move(to: bench.now + E2EELiveLocationEpochPolicy.maxAgeMs - E2EELiveLocationEpochPolicy.leadMs)
        _ = try await bench.sender.send(fix)
        let dropped = try XCTUnwrap(keys(bench).last)
        XCTAssertEqual(dropped.epoch, 1)

        await bench.sender.noteMembersChanged()
        _ = try await bench.sender.send(fix)

        XCTAssertEqual(keys(bench).map(\.epoch), [0, 1, 2])
        XCTAssertTrue(bench.journal.all.contains("forget-key:\(dropped.distributionId)"),
                      "la clé suivante jetée par la rotation reste au coffre")
        XCTAssertEqual(bench.journal.all.last, "seal:\(keys(bench)[2].distributionId)")
    }

    /// #24997 : un changement de membres noté PENDANT la remise de la clé tournée fait tourner de nouveau, et aucun point ne
    /// part sous la clé dont l'audience précède ce changement. Mutation qui le fait tomber : remettre le drapeau à zéro
    /// après l'`await` de la remise (le changement est effacé, le point part sous la clé 1).
    func test_aMembershipChangeNotedWhileTheRotatedKeyIsInFlight_rotatesOnceMore_beforeAnyPointIsSealed() async throws {
        let bench = makeBench()
        _ = try await bench.sender.send(fix)
        let sender = bench.sender
        bench.courier.duringNextKey { await sender.noteMembersChanged() }
        await bench.sender.noteMembersChanged()

        let outcome = try await bench.sender.send(fix)

        XCTAssertEqual(outcome, .sent(recipients: 1))
        let distributed = keys(bench)
        XCTAssertEqual(distributed.map(\.epoch), [0, 1, 2], "le changement noté pendant la remise fait tourner de nouveau")
        guard distributed.count == 3 else { return }
        XCTAssertFalse(bench.journal.all.contains("seal:\(distributed[1].distributionId)"),
                       "aucun point sous la clé dont l'audience précède le changement")
        XCTAssertEqual(bench.journal.all.last, "seal:\(distributed[2].distributionId)")
    }

    /// #24997 : relever le drapeau avant la remise ne doit pas le perdre quand la remise échoue. Mutation qui le fait
    /// tomber : le remettre à zéro avant l'`await` sans le rétablir en cas d'échec (le point 3 partirait sous la clé 0,
    /// que l'appareil retiré lit encore).
    func test_aMembershipRotationWhoseKeyIsNotDelivered_stillRotatesAtTheNextPoint() async throws {
        let bench = makeBench()
        _ = try await bench.sender.send(fix)
        await bench.sender.noteMembersChanged()
        bench.courier.failNext()

        do {
            _ = try await bench.sender.send(fix)
            XCTFail("une clé tournée non remise ne laisse partir aucun point")
        } catch {
            XCTAssertEqual(bench.points.relayed.count, 1)
        }
        let deferred = try await bench.sender.send(fix)
        XCTAssertEqual(deferred, .skipped(.awaitingKey), "pendant le délai, aucun point ne part sous la clé que l'appareil retiré lit encore")
        XCTAssertEqual(bench.points.relayed.count, 1)
        bench.move(to: bench.now + E2EELiveLocationDistributionBackoff.firstDelayMs)
        let outcome = try await bench.sender.send(fix)

        XCTAssertEqual(outcome, .sent(recipients: 1))
        let distributed = keys(bench)
        XCTAssertEqual(distributed.map(\.epoch), [0, 2], "le numéro 1, consommé par la remise ratée, ne sert plus")
        guard distributed.count == 2 else { return }
        XCTAssertEqual(bench.journal.all.last, "seal:\(distributed[1].distributionId)")
    }

    /// Un 409 sous une clé qu'un point a déjà traversée dit qu'un appareil a changé : la clé tourne et le point repart une
    /// fois. Réécrit pour #25065 : le premier point passe d'abord, sans quoi le 409 compterait comme une distribution ratée.
    func test_aSesameRefusalOfThePoint_rotatesTheKey_andResendsTheSamePointOnce() async throws {
        let bench = makeBench()
        _ = try await bench.sender.send(fix)
        bench.points.refuse(times: 1)

        let outcome = try await bench.sender.send(fix)

        XCTAssertEqual(outcome, .sent(recipients: 1))
        let distributed = keys(bench).map(\.distributionId)
        XCTAssertEqual(distributed.count, 2)
        guard distributed.count == 2 else { return }
        let expected = [distributed[0], distributed[0], distributed[1]].map { Data("sealed:\($0)".utf8).base64EncodedString() }
        XCTAssertEqual(bench.points.relayed.map(\.body), expected)
    }

    /// Réécrit pour #25065 : le premier point passe d'abord, puis le relais refuse le second, et la clé tournée aussi.
    func test_aSesameRefusalThatPersists_skipsThePoint() async throws {
        let bench = makeBench()
        _ = try await bench.sender.send(fix)
        bench.points.refuse(times: 5)

        let outcome = try await bench.sender.send(fix)

        XCTAssertEqual(outcome, .skipped(.audienceUnresolved))
        XCTAssertEqual(bench.points.relayed.count, 3)
        XCTAssertEqual(keys(bench).count, 2)
    }

    /// #25065 (constat M1) : un 409 sous une clé qu'aucun point n'a encore traversée compte comme une distribution ratée.
    /// Le point est sauté (`awaitingKey`), jamais scellé sous la clé à remplacer, et la clé suivante attend le délai.
    /// Mutation qui le fait tomber : une remise de clé réussie qui remet le délai à zéro (l'ancien `backoff.succeeded()`),
    /// la seconde clé partirait aussitôt.
    func test_aSesameRefusalUnderAKeyNoPointHasCrossed_countsAsAFailedDistribution() async throws {
        let bench = makeBench()
        bench.points.refuse(times: 1)

        let refused = try await bench.sender.send(fix)
        XCTAssertEqual(refused, .skipped(.awaitingKey))
        XCTAssertEqual(keys(bench).count, 1)
        XCTAssertEqual(bench.points.relayed.count, 1)

        bench.move(to: bench.now + E2EELiveLocationDistributionBackoff.firstDelayMs)
        let outcome = try await bench.sender.send(fix)
        XCTAssertEqual(outcome, .sent(recipients: 1))
        XCTAssertEqual(keys(bench).count, 2)
    }

    /// #25065 (constat M1) : un relais qui rend 409 à CHAQUE point ne force plus une clé par point. Mutation qui le fait
    /// tomber : le délai remis à zéro par chaque remise de clé réussie (60 tentatives en 30 points), ou un point scellé
    /// sous une clé déjà refusée.
    func test_thirtyPointsUnderARelayThatAlwaysRefuses_distributeAtMostSixKeys() async throws {
        for relayedFirst in [false, true] {
            let bench = makeBench()
            if relayedFirst { _ = try await bench.sender.send(fix) }
            let before = bench.journal.all.count
            bench.points.refuse(times: 1_000)
            var outcomes: [E2EELiveLocationSendOutcome] = []
            for second in Int64(1)...30 {
                bench.move(to: Self.start + 1_000 + second * 1_000)
                outcomes.append(try await bench.sender.send(fix))
            }

            XCTAssertLessThanOrEqual(bench.courier.keyAttempts, 6, "relayé d'abord : \(relayedFirst)")
            XCTAssertFalse(outcomes.contains(.sent(recipients: 1)))
            let seals = bench.journal.all.dropFirst(before).filter { $0.hasPrefix("seal:") }
            XCTAssertEqual(Set(seals).count, seals.count, "jamais deux points sous une même clé refusée")
        }
    }

    /// #25041 (constat F5) : un arrêt survenu pendant un relais refusé en 409 ne distribue aucune clé. Le premier point a
    /// été relayé sous la clé 0, donc le délai ne retient pas la rotation qui suit le 409. Mutation qui le fait tomber :
    /// `isStopped` testé après `settleEpoch()` seulement (l'ancienne boucle) ; la rotation voit `current == nil` et
    /// distribue une clé après l'arrêt.
    func test_aStopWhileARefusedPointIsInFlight_distributesNoKeyAfterTheStop() async throws {
        let bench = makeBench()
        _ = try await bench.sender.send(fix)
        let sender = bench.sender
        bench.points.refuse(times: 1)
        bench.points.duringNextRelay { try? await sender.stop() }

        let outcome = try await bench.sender.send(fix)

        XCTAssertEqual(outcome, .skipped(.ended))
        XCTAssertEqual(keys(bench).count, 1, "aucune clé ne part après l'arrêt")
        XCTAssertEqual(bench.points.relayed.count, 2, "le point refusé ne repart pas")
        XCTAssertTrue(bench.courier.signals.contains { if case .stop = $0 { return true } else { return false } })
    }

    func test_aKeyThatCouldNotBeDelivered_sealsNoPoint() async throws {
        let bench = makeBench()
        bench.courier.failNext()

        do {
            _ = try await bench.sender.send(fix)
            XCTFail("une clé non remise ne laisse partir aucun point")
        } catch {
            XCTAssertTrue(bench.points.relayed.isEmpty)
            XCTAssertFalse(bench.journal.all.contains { $0.hasPrefix("seal:") })
        }
        let deferred = try await bench.sender.send(fix)
        XCTAssertEqual(deferred, .skipped(.awaitingKey), "le point suivant attend le délai avant de redistribuer")
        XCTAssertEqual(bench.courier.keyAttempts, 1)
        bench.move(to: bench.now + E2EELiveLocationDistributionBackoff.firstDelayMs)
        let next = try await bench.sender.send(fix)
        XCTAssertEqual(next, .sent(recipients: 1), "le point d'après le délai redistribue")
    }

    /// #25003 (constat R5) : une remise de clé ratée n'est retentée qu'après un délai qui double à chaque échec, mesuré
    /// sur l'horloge injectée. Un succès remet le délai à zéro. Mutation qui le fait tomber : une tentative à chaque point
    /// (31 remises en 30 s au lieu de 5), ou un délai qui ne revient pas au premier palier après un succès.
    func test_failedKeyDistributions_areRetriedAfterADelayThatDoubles_andASuccessResetsIt() async throws {
        let bench = makeBench()
        bench.courier.failNext(times: 4)
        var attemptedAt: [Int64] = []
        var outcomes: [E2EELiveLocationSendOutcome] = []
        for second in Int64(0)...30 {
            bench.move(to: Self.start + 1_000 + second * 1_000)
            let before = bench.courier.keyAttempts
            outcomes.append((try? await bench.sender.send(fix)) ?? .skipped(.audienceUnresolved))
            if bench.courier.keyAttempts > before { attemptedAt.append(second) }
        }
        XCTAssertEqual(attemptedAt, [0, 2, 6, 14, 30])
        XCTAssertEqual(outcomes.last, .sent(recipients: 1))
        XCTAssertEqual(bench.points.relayed.count, 1, "aucun point ne part sans clé")

        await bench.sender.noteMembersChanged()
        bench.courier.failNext()
        bench.move(to: bench.now + 1_000)
        _ = try? await bench.sender.send(fix)
        bench.move(to: bench.now + 1_000)
        let during = try await bench.sender.send(fix)
        bench.move(to: bench.now + 1_000)
        let after = try await bench.sender.send(fix)
        XCTAssertEqual(during, .skipped(.awaitingKey))
        XCTAssertEqual(after, .sent(recipients: 1), "après un succès, le délai repart du premier palier")
        XCTAssertEqual(bench.courier.keyAttempts, 7)
    }

    /// #25003 : pendant le préavis, une clé suivante ratée n'est retentée qu'après le délai, et chaque point part encore
    /// sous l'époque courante. Mutation qui le fait tomber : le délai ignoré sur la branche `distributeNext`.
    func test_aNextKeyThatFailsDuringTheLead_isRetriedAfterTheDelay_whileEveryPointStillLeaves() async throws {
        let bench = makeBench()
        _ = try await bench.sender.send(fix)
        let first = try XCTUnwrap(keys(bench).first)
        let lead = bench.now + E2EELiveLocationEpochPolicy.maxAgeMs - E2EELiveLocationEpochPolicy.leadMs
        bench.courier.failNext(times: 2)
        var attemptedAt: [Int64] = []
        for second in Int64(0)...6 {
            bench.move(to: lead + second * 1_000)
            let before = bench.courier.keyAttempts
            let outcome = try await bench.sender.send(fix)
            XCTAssertEqual(outcome, .sent(recipients: 1))
            XCTAssertEqual(bench.journal.all.last, "seal:\(first.distributionId)")
            if bench.courier.keyAttempts > before { attemptedAt.append(second) }
        }
        XCTAssertEqual(attemptedAt, [0, 2, 6])
        XCTAssertEqual(keys(bench).map(\.epoch), [0, 3])
    }

    func test_stop_forgetsTheKeysBeforeTheStopLeaves_andNothingIsSentAfter() async throws {
        let bench = makeBench()
        _ = try await bench.sender.send(fix)

        try await bench.sender.stop()

        XCTAssertEqual(Array(bench.journal.all.suffix(2)), [stopShare, "stop"], "la pierre tombale est posée avant que l'arrêt ne parte")
        guard case .stop(let stop) = bench.courier.signals.last else { return XCTFail("aucun arrêt remis") }
        XCTAssertEqual(stop.shareId, LiveLocationTestShare.shareId)
        let after = try await bench.sender.send(fix)
        XCTAssertEqual(after, .skipped(.ended))
        XCTAssertEqual(bench.points.relayed.count, 1)
    }

    func test_aStopPastTheWindow_onlyForgetsTheKeys() async throws {
        let bench = makeBench()
        _ = try await bench.sender.send(fix)
        bench.move(to: window.expiresAt + E2EELiveLocationContract.clockToleranceMs + 1)

        try await bench.sender.stop()

        XCTAssertEqual(bench.journal.all.last, stopShare)
        XCTAssertFalse(bench.courier.signals.contains { if case .stop = $0 { return true } else { return false } })
    }

    func test_aFixOutsideTheContract_orAfterTheWindow_isSkipped_andDistributesNoKey() async throws {
        let bench = makeBench()

        let outside = try await bench.sender.send(E2EELiveLocationFix(latitude: 91, longitude: 2.3522))
        bench.move(to: window.expiresAt + 1)
        let late = try await bench.sender.send(fix)

        XCTAssertEqual(outside, .skipped(.unpreparable))
        XCTAssertEqual(late, .skipped(.ended))
        XCTAssertTrue(bench.courier.signals.isEmpty, "aucune clé pour un point qui ne part pas")
    }

    /// #25002 : le SDK écrit l'en-tête, le partage, la fenêtre et la `seq` de chaque point. La `seq` croît d'un point à
    /// l'autre et saute d'une époque à la suivante. Mutation qui le fait tomber : une `seq` qui repart à 0 à chaque
    /// époque (le premier point de l'époque 1 aurait la `seq` 0).
    func test_theSenderStampsEachPoint_withItsShare_itsClock_andASequenceThatGrowsAcrossEpochs() async throws {
        let bench = makeBench()
        _ = try await bench.sender.send(fix)
        bench.move(to: bench.now + 1_000)
        _ = try await bench.sender.send(fix)
        await bench.sender.noteMembersChanged()
        _ = try await bench.sender.send(fix)

        let sealed = bench.senderKeys.sealedPoints
        XCTAssertEqual(sealed.map(\.seq), [0, 1, E2EELiveLocationEpochPolicy.sequenceStride])
        XCTAssertEqual(sealed.map(\.header.sentAt), [Self.start + 1_000, Self.start + 2_000, Self.start + 2_000])
        XCTAssertTrue(sealed.allSatisfy { $0.shareId == LiveLocationTestShare.shareId && $0.window == window })
        XCTAssertTrue(sealed.allSatisfy { $0.header.authorUserId == alice && $0.header.authorDeviceId == 3 })
        let last = await bench.sender.lastSequence
        XCTAssertEqual(last, E2EELiveLocationEpochPolicy.sequenceStride)
    }
}
