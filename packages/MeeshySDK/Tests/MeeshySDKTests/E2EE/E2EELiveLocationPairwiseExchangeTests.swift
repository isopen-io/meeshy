import Foundation
import XCTest
@testable import MeeshyE2EE
@testable import MeeshySDK

/// **Les clés et les arrêts de position en direct par paire (#24660, lot 3b-2)**, entre installations réelles
/// (libsignal, stores scellés) et une passerelle qui applique Sesame. La clé est interceptée DANS la transaction du
/// déchiffrement, avant la boîte des signaux : elle ne s'y range jamais en attente, et sa distribution n'y est jamais
/// écrite. Modèle de menace : serveur compromis (il ne voit que des chiffrés), client antérieur (il ne garde que le
/// genre du signal), point poussé par le mauvais canal (refusé).
final class E2EELiveLocationPairwiseExchangeTests: XCTestCase {
    private let alice = String(repeating: "a1", count: 12)
    private let bob = String(repeating: "b2", count: 12)

    /// La route des signaux, vue de la fausse passerelle : Sesame, puis une enveloppe par génération.
    private final class ServerSignalTransport: E2EESignalTransporting, @unchecked Sendable {
        let server: FakeE2EEServer
        let sender: String
        let peer: String
        private let lock = NSLock()
        private var relayed = 0
        private var wakes: [Bool] = []

        init(server: FakeE2EEServer, sender: String, peer: String) {
            self.server = server
            self.sender = sender
            self.peer = peer
        }

        var wakeRequests: [Bool] { lock.withLock { wakes } }

        func relay(_ sealed: E2EESealedMessage, conversationId: String, wake: Bool) async throws -> E2EESignalReceipt {
            let id = lock.withLock { () -> String in
                relayed += 1
                wakes.append(wake)
                return "ll\(relayed)"
            }
            try server.relay(sealed, from: sender, conversationId: conversationId, participants: [sender, peer], messageId: id)
            return E2EESignalReceipt(signalId: id, envelopes: sealed.envelopes.count)
        }
    }

    private final class Receptions: @unchecked Sendable {
        private let lock = NSLock()
        private var all: [E2EELiveLocationPairwiseReception] = []

        func record(_ reception: E2EELiveLocationPairwiseReception) { lock.withLock { all.append(reception) } }
        var recorded: [E2EELiveLocationPairwiseReception] { lock.withLock { all } }
    }

    private struct Bench {
        let server: FakeE2EEServer
        let aliceIPhone: E2EETestPeer
        let transport: ServerSignalTransport
        let courier: E2EELiveLocationPairwiseCourier
        let window: E2EELiveLocationWindow

        var aliceDevice: UInt32 { aliceIPhone.device.deviceId }
    }

    private func makeBench(_ server: FakeE2EEServer = FakeE2EEServer()) async throws -> Bench {
        let aliceIPhone = try await E2EETestPeer.enroll(alice, on: server)
        let transport = ServerSignalTransport(server: server, sender: alice, peer: bob)
        return Bench(
            server: server, aliceIPhone: aliceIPhone, transport: transport,
            courier: E2EELiveLocationPairwiseCourier(sealer: aliceIPhone.sealer, transport: transport),
            window: LiveLocationTestShare.window()
        )
    }

    /// Alice distribue l'époque 0 de son partage et la remet par paire à chaque appareil de la conversation.
    private func deliverKey(_ bench: Bench, epoch: UInt32 = 0) async throws -> (E2EELiveLocationKey, E2EELiveLocationAudience) {
        let epochKey = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: epoch, window: bench.window)
        let distribution = try bench.aliceIPhone.senderKeys.distribution(for: epochKey, keeping: nil)
        let key = LiveLocationTestShare.key(alice, bench.aliceDevice, distribution: distribution, epochKey: epochKey)
        let audience = try await bench.courier.deliver(.key(key), conversationId: LiveLocationTestShare.conversation, to: bob)
        return (key, audience)
    }

    private func sealedPoint(_ bench: Bench, seq: Int64, under key: E2EELiveLocationKey) throws -> (E2EELiveLocationPointServed, E2EELiveLocationPoint) {
        let point = LiveLocationTestShare.point(alice, bench.aliceDevice, seq: seq, window: bench.window)
        let padded = try XCTUnwrap(E2EELiveLocationEmitter.prepared(point))
        let sealed = try bench.aliceIPhone.senderKeys.seal(padded, under: key.distributionId)
        let quantized = try E2EELiveLocationEmitter.quantized(point)
        return (LiveLocationTestShare.served(sealed, from: alice, bench.aliceDevice), quantized)
    }

    func test_aKeyFromAlice_isBoundOnEachOfBobsDevices_settledAtOnce_andHerPointsOpen() async throws {
        let bench = try await makeBench()
        let ledgers = [LiveLocationKeyLedger(), LiveLocationKeyLedger()]
        let bobIPhone = try await E2EETestPeer.enroll(bob, on: bench.server, liveLocation: ledgers[0])
        let bobMac = try await E2EETestPeer.enroll(bob, on: bench.server, liveLocation: ledgers[1])

        let (key, audience) = try await deliverKey(bench)

        XCTAssertEqual(Set(audience.recipients.map(\.deviceId)), [bobIPhone.device.deviceId, bobMac.device.deviceId])
        XCTAssertEqual(bench.transport.wakeRequests, [false], "une clé ne réveille personne")
        for (receiver, ledger) in zip([bobIPhone, bobMac], ledgers) {
            let envelope = try XCTUnwrap(bench.server.pending(userId: bob, deviceId: receiver.device.deviceId).first)
            guard case .signal(let marker) = receiver.opener.open(envelope) else { return XCTFail("clé illisible") }
            XCTAssertNotNil(marker.settledAt, "réglée dans la transaction de son déchiffrement")
            XCTAssertEqual(try receiver.signals.pending(), [], "une clé ne s'attend jamais dans la boîte des signaux")
            let (served, point) = try sealedPoint(bench, seq: 1, under: key)
            let points = E2EELiveLocationPointReceiver(ledger: ledger, senderKeys: receiver.senderKeys)
            XCTAssertEqual(try points.receive(served), .admitted(point))
        }
    }

    func test_theSameKeyEnvelopeOpenedTwice_isAppliedOnce() async throws {
        let bench = try await makeBench()
        let receptions = Receptions()
        let bobIPhone = try await E2EETestPeer.enroll(bob, on: bench.server, liveLocation: LiveLocationKeyLedger()) { receptions.record($0) }
        _ = try await deliverKey(bench)
        let envelope = try XCTUnwrap(bench.server.pending(userId: bob, deviceId: bobIPhone.device.deviceId).first)

        let first = bobIPhone.opener.open(envelope)
        let second = bobIPhone.opener.open(envelope)

        XCTAssertEqual(first, second, "la socket et le rattrapage qui se croisent rendent le même verdict")
        XCTAssertEqual(receptions.recorded.count, 1)
        guard case .keyBound = receptions.recorded.first else { return XCTFail("clé non liée : \(receptions.recorded)") }
    }

    func test_aPointPushedPairwise_isRefusedAsWrongChannel_andNeverPending() async throws {
        let bench = try await makeBench()
        let receptions = Receptions()
        let bobIPhone = try await E2EETestPeer.enroll(bob, on: bench.server, liveLocation: LiveLocationKeyLedger()) { receptions.record($0) }
        let point = try E2EELiveLocationEmitter.quantized(LiveLocationTestShare.point(alice, bench.aliceDevice, seq: 1, window: bench.window))

        _ = try await bench.courier.deliver(.point(point), conversationId: LiveLocationTestShare.conversation, to: bob)
        let envelope = try XCTUnwrap(bench.server.pending(userId: bob, deviceId: bobIPhone.device.deviceId).first)

        guard case .signal(let marker) = bobIPhone.opener.open(envelope) else { return XCTFail("enveloppe jugée illisible") }
        XCTAssertNotNil(marker.settledAt)
        XCTAssertEqual(receptions.recorded, [.wrongChannel])
        XCTAssertEqual(try bobIPhone.signals.pending(), [])
        XCTAssertNil(try JSONEncoder().encode(marker).range(of: Data("48.8566".utf8)), "la marque ne garde jamais la position")
    }

    func test_aStopFromAlice_erasesHerKeys_andHerNextPointIsRefused() async throws {
        let bench = try await makeBench()
        let ledger = LiveLocationKeyLedger()
        let receptions = Receptions()
        let bobIPhone = try await E2EETestPeer.enroll(bob, on: bench.server, liveLocation: ledger) { receptions.record($0) }
        let (key, _) = try await deliverKey(bench)
        let stop = E2EELiveLocationStop(header: LiveLocationTestShare.header(alice, bench.aliceDevice), shareId: LiveLocationTestShare.shareId)
        _ = try await bench.courier.deliver(.stop(stop), conversationId: LiveLocationTestShare.conversation, to: bob)

        for envelope in bench.server.pending(userId: bob, deviceId: bobIPhone.device.deviceId) {
            _ = bobIPhone.opener.open(envelope)
        }

        XCTAssertEqual(receptions.recorded.last, .stopped(LiveLocationTestShare.author(alice, bench.aliceDevice), shareId: LiveLocationTestShare.shareId))
        XCTAssertEqual(try bobIPhone.vault.read { try $0.keys(of: .senderKey) }, [], "la clé d'Alice est effacée chez Bob")
        XCTAssertEqual(try bobIPhone.vault.read { try $0.keys(of: .liveLocationKeyLease) }, [])
        let (served, _) = try sealedPoint(bench, seq: 2, under: key)
        let points = E2EELiveLocationPointReceiver(ledger: ledger, senderKeys: bobIPhone.senderKeys)
        XCTAssertEqual(try points.receive(served), .refused(.unboundDistribution))
    }

    func test_aClientWithoutTheReceiver_keepsOnlyTheKindOfTheKey_neverItsDistribution() async throws {
        let bench = try await makeBench()
        let oldBob = try await E2EETestPeer.enroll(bob, on: bench.server)
        let (key, _) = try await deliverKey(bench)
        let envelope = try XCTUnwrap(bench.server.pending(userId: bob, deviceId: oldBob.device.deviceId).first)

        guard case .signal(let received) = oldBob.opener.open(envelope) else { return XCTFail("un client antérieur doit régler la clé, pas la perdre") }
        XCTAssertEqual(received.signal.action, .unknown(kind: E2EELiveLocationContract.keyKind))
        let pending = try oldBob.signals.pending()
        let stored = try JSONEncoder().encode(try XCTUnwrap(pending.first))
        XCTAssertNil(stored.range(of: Data(key.distribution.utf8)), "la distribution ne se range jamais chez un client qui ne sait pas la lire")
        XCTAssertNil(stored.range(of: Data(key.distributionId.utf8)))
        XCTAssertEqual(try oldBob.vault.read { try $0.keys(of: .senderKey) }, [])
    }

    func test_nothingOfTheShareReachesTheWireInClear() async throws {
        let bench = try await makeBench()
        _ = try await E2EETestPeer.enroll(bob, on: bench.server, liveLocation: LiveLocationKeyLedger())

        let (key, _) = try await deliverKey(bench)

        let wire = bench.server.wire.reduce(Data(), +)
        for clear in [key.distribution, key.distributionId, LiveLocationTestShare.shareId, E2EELiveLocationContract.keyKind] {
            XCTAssertNil(wire.range(of: Data(clear.utf8)), "« \(clear) » ne passe jamais en clair")
        }
    }
}
