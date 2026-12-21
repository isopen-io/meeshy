import Foundation
import XCTest
@_spi(Testing) @testable import MeeshyE2EE
@testable import MeeshySDK

/// **L'ouverture d'un point servi par `e2ee:live-location-point` (#24660, lot 3b-2)**, entre deux appareils réels.
/// Modèle de menace : serveur compromis qui rejoue un point, en change l'ordre, l'attribue à un autre émetteur ou à
/// une autre conversation, ou sert un corps qui n'est pas un point scellé. Chaque cas se refuse à une étape NOMMÉE.
final class E2EELiveLocationPointReceiverTests: XCTestCase {
    private let alice = String(repeating: "a1", count: 12)
    private let bob = String(repeating: "b2", count: 12)
    private let mallory = String(repeating: "c3", count: 12)
    private let aliceDevice: UInt32 = 3

    private struct Bench {
        let alice: E2EELiveLocationSenderKeys
        let receiver: E2EELiveLocationPointReceiver
        let key: E2EELiveLocationKey
        let window: E2EELiveLocationWindow
    }

    /// Alice distribue une époque ; Bob l'admet au registre PUIS la range, comme le récepteur par paire.
    private func makeBench() throws -> Bench {
        let aliceDev = try E2EETestDevice.make(userId: alice, deviceId: aliceDevice)
        let bobDev = try E2EETestDevice.make(userId: bob)
        let aliceKeys = E2EELiveLocationSenderKeys(local: aliceDev.address, store: aliceDev.store, vault: aliceDev.vault, lock: aliceDev.lock)
        let bobKeys = E2EELiveLocationSenderKeys(local: bobDev.address, store: bobDev.store, vault: bobDev.vault, lock: bobDev.lock)
        let window = LiveLocationTestShare.window()
        let epochKey = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), window: window)
        let distribution = try aliceKeys.distribution(for: epochKey, keeping: nil)
        let key = LiveLocationTestShare.key(alice, aliceDevice, distribution: distribution, epochKey: epochKey)
        let ledger = LiveLocationKeyLedger()
        let admission = ledger.admitKey(key)
        guard case .bound = admission else {
            XCTFail("le registre refuse une clé bien formée : \(admission)")
            throw E2EELiveLocationError.outsideContract
        }
        try bobDev.vault.write { try bobKeys.process(key, in: $0) }
        return Bench(alice: aliceKeys, receiver: E2EELiveLocationPointReceiver(ledger: ledger, senderKeys: bobKeys), key: key, window: window)
    }

    private func seal(_ bench: Bench, _ point: E2EELiveLocationPoint) throws -> Data {
        let padded = try XCTUnwrap(E2EELiveLocationEmitter.prepared(point))
        return try bench.alice.seal(padded, under: bench.key.distributionId)
    }

    private func alicesPoint(_ bench: Bench, seq: Int64) -> E2EELiveLocationPoint {
        LiveLocationTestShare.point(alice, aliceDevice, seq: seq, window: bench.window)
    }

    func test_aPointOfAlice_servedAsAlices_isAdmitted() throws {
        let bench = try makeBench()
        let point = alicesPoint(bench, seq: 1)
        let sealed = try seal(bench, point)
        let quantized = try E2EELiveLocationEmitter.quantized(point)

        XCTAssertEqual(try bench.receiver.receive(LiveLocationTestShare.served(sealed, from: alice, aliceDevice)), .admitted(quantized))
    }

    func test_aPointServedUnderAnotherSender_findsNoBinding() throws {
        let bench = try makeBench()
        let sealed = try seal(bench, alicesPoint(bench, seq: 1))

        XCTAssertEqual(try bench.receiver.receive(LiveLocationTestShare.served(sealed, from: mallory, aliceDevice)), .refused(.unboundDistribution))
        XCTAssertEqual(try bench.receiver.receive(LiveLocationTestShare.served(sealed, from: alice, aliceDevice + 1)), .refused(.unboundDistribution))
    }

    func test_aPointServedInAnotherConversation_findsNoBinding() throws {
        let bench = try makeBench()
        let sealed = try seal(bench, alicesPoint(bench, seq: 1))

        XCTAssertEqual(
            try bench.receiver.receive(LiveLocationTestShare.served(sealed, from: alice, aliceDevice, in: "conv-autre")),
            .refused(.unboundDistribution)
        )
    }

    func test_aReplayedPoint_isUndecryptable() throws {
        let bench = try makeBench()
        let served = LiveLocationTestShare.served(try seal(bench, alicesPoint(bench, seq: 1)), from: alice, aliceDevice)
        _ = try bench.receiver.receive(served)

        XCTAssertEqual(try bench.receiver.receive(served), .refused(.undecryptable))
    }

    func test_anOlderPointArrivingLate_isRefusedByTheLedger() throws {
        let bench = try makeBench()
        let older = try seal(bench, alicesPoint(bench, seq: 3))
        let newer = try seal(bench, alicesPoint(bench, seq: 5))
        _ = try bench.receiver.receive(LiveLocationTestShare.served(newer, from: alice, aliceDevice))

        XCTAssertEqual(try bench.receiver.receive(LiveLocationTestShare.served(older, from: alice, aliceDevice)), .refused(.ledger(.staleSequence)))
    }

    func test_aPointWhoseInnerAuthorIsNotTheBoundAuthor_isRefusedAtOpening() throws {
        let bench = try makeBench()
        let sealed = try seal(bench, LiveLocationTestShare.point(mallory, aliceDevice, seq: 1, window: bench.window))

        XCTAssertEqual(
            try bench.receiver.receive(LiveLocationTestShare.served(sealed, from: alice, aliceDevice)),
            .refused(.opening(.other(.misattributedAuthor)))
        )
    }

    func test_aPointWhoseInnerConversationIsNotTheBoundOne_isRefusedAtOpening() throws {
        let bench = try makeBench()
        let sealed = try seal(bench, LiveLocationTestShare.point(alice, aliceDevice, seq: 1, window: bench.window, in: "conv-autre"))

        XCTAssertEqual(
            try bench.receiver.receive(LiveLocationTestShare.served(sealed, from: alice, aliceDevice)),
            .refused(.opening(.other(.misattributedConversation)))
        )
    }

    func test_aBodyThatIsNotASealedPointOfTheTier_isRefusedBeforeAnyDecryption() throws {
        let bench = try makeBench()
        let point = alicesPoint(bench, seq: 1)
        let sealed = try seal(bench, point)
        let quantized = try E2EELiveLocationEmitter.quantized(point)
        var wrongVersion = sealed
        wrongVersion[wrongVersion.startIndex] = 0x22
        let bodies = [
            "",
            "pas du base64",
            Data(repeating: 0x33, count: 64).base64EncodedString(),
            wrongVersion.base64EncodedString(),
            (sealed + Data(repeating: 0, count: 400)).base64EncodedString(),
        ]

        for body in bodies {
            let served = E2EELiveLocationPointServed(
                conversationId: LiveLocationTestShare.conversation, senderUserId: alice, senderDeviceId: aliceDevice,
                body: body, relayedAt: "2026-12-19T12:00:00.000Z"
            )
            XCTAssertEqual(try bench.receiver.receive(served), .refused(.notASealedPoint), "corps de \(body.count) caractères")
        }
        XCTAssertEqual(
            try bench.receiver.receive(LiveLocationTestShare.served(sealed, from: alice, aliceDevice)), .admitted(quantized),
            "aucun corps refusé n'a consommé d'itération"
        )
    }
}
