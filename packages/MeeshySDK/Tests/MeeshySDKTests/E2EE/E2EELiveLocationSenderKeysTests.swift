import Foundation
import LibSignalClient
import XCTest
@_spi(Testing) @testable import MeeshyE2EE

/// **Les Sender Keys de la position en direct (#24660, lot 3b-2)**, entre deux appareils réels (libsignal
/// `group_cipher`, stores scellés). Modèle de menace : serveur qui rejoue un point ou l'attribue à un autre auteur,
/// appareil volé après la fin d'un partage (la clé ne doit plus exister au coffre).
final class E2EELiveLocationSenderKeysTests: XCTestCase {
    private let alice = String(repeating: "a1", count: 12)
    private let bob = String(repeating: "b2", count: 12)
    private let mallory = String(repeating: "c3", count: 12)

    private struct Device {
        let test: E2EETestDevice
        let keys: E2EELiveLocationSenderKeys
    }

    private func device(_ userId: String, _ deviceId: UInt32 = 1, now: @escaping @Sendable () -> Date = { Date() }) throws -> Device {
        let test = try E2EETestDevice.make(userId: userId, deviceId: deviceId)
        return Device(test: test, keys: E2EELiveLocationSenderKeys(local: test.address, store: test.store, vault: test.vault, lock: test.lock, now: now))
    }

    /// L'auteur distribue une époque, le destinataire range sa distribution sous cet auteur.
    @discardableResult
    private func share(
        from author: Device, to receiver: Device, epoch: UInt32 = 0, shareId: String = LiveLocationTestShare.shareId,
        window: E2EELiveLocationWindow = LiveLocationTestShare.window()
    ) throws -> E2EELiveLocationEpochKey {
        let epochKey = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: epoch, shareId: shareId, window: window)
        let distribution = try author.keys.distribution(for: epochKey)
        let key = LiveLocationTestShare.key(author.test.address.userId, author.test.address.deviceId, distribution: distribution, epochKey: epochKey)
        try receiver.test.vault.write { try receiver.keys.process(key, in: $0) }
        return epochKey
    }

    private func padded(_ author: Device, seq: Int64, window: E2EELiveLocationWindow) throws -> Data {
        let point = LiveLocationTestShare.point(author.test.address.userId, author.test.address.deviceId, seq: seq, window: window)
        return try XCTUnwrap(E2EELiveLocationEmitter.prepared(point))
    }

    private func rows(_ kind: E2EERecordKind, of device: Device) throws -> [String] {
        try device.test.vault.read { try $0.keys(of: kind) }
    }

    func test_aPointSealedByAlice_opensOnBobsDevice_underAlicesKey_atTheSealedTier() throws {
        let aliceIPhone = try device(alice, 3)
        let bobIPhone = try device(bob)
        let window = LiveLocationTestShare.window()
        let epoch = try share(from: aliceIPhone, to: bobIPhone, window: window)
        let clear = try padded(aliceIPhone, seq: 1, window: window)

        let sealed = try aliceIPhone.keys.seal(clear, under: epoch.distributionId)

        XCTAssertNotNil(E2EELiveLocationPointReceiver.sealedPoint(sealed.base64EncodedString()), "le palier du relais : 592 à 672 octets, 0x33 en tête")
        XCTAssertEqual(try bobIPhone.keys.open(sealed, from: LiveLocationTestShare.author(alice, 3)), clear)
        XCTAssertNil(sealed.range(of: Data("48.8566".utf8)), "aucune coordonnée en clair dans le scellé")
    }

    func test_aPointReplayed_isRefusedByLibsignal() throws {
        let aliceIPhone = try device(alice, 3)
        let bobIPhone = try device(bob)
        let window = LiveLocationTestShare.window()
        let epoch = try share(from: aliceIPhone, to: bobIPhone, window: window)
        let sealed = try aliceIPhone.keys.seal(try padded(aliceIPhone, seq: 1, window: window), under: epoch.distributionId)
        _ = try bobIPhone.keys.open(sealed, from: LiveLocationTestShare.author(alice, 3))

        XCTAssertThrowsError(try bobIPhone.keys.open(sealed, from: LiveLocationTestShare.author(alice, 3))) { error in
            XCTAssertTrue(error is SignalError, "un rejeu est un verdict libsignal, pas une panne")
        }
    }

    func test_aPointSealedByMalloryUnderAlicesDistributionId_neverOpensAsAlices() throws {
        let aliceIPhone = try device(alice, 3)
        let malloryPhone = try device(mallory, 3)
        let bobIPhone = try device(bob)
        let window = LiveLocationTestShare.window()
        let epoch = try share(from: aliceIPhone, to: bobIPhone, window: window)
        _ = try malloryPhone.keys.distribution(for: epoch)
        let forged = try malloryPhone.keys.seal(try padded(malloryPhone, seq: 1, window: window), under: epoch.distributionId)

        XCTAssertThrowsError(try bobIPhone.keys.open(forged, from: LiveLocationTestShare.author(alice, 3))) { error in
            XCTAssertTrue(error is SignalError, "la signature de la Sender Key d'Alice refuse le point de Mallory")
        }
    }

    func test_aPointOfAnAuthorWhoseKeyNeverArrived_isUndecryptable() throws {
        let aliceIPhone = try device(alice, 3)
        let bobIPhone = try device(bob)
        let window = LiveLocationTestShare.window()
        let epoch = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), window: window)
        _ = try aliceIPhone.keys.distribution(for: epoch)
        let sealed = try aliceIPhone.keys.seal(try padded(aliceIPhone, seq: 1, window: window), under: epoch.distributionId)

        XCTAssertThrowsError(try bobIPhone.keys.open(sealed, from: LiveLocationTestShare.author(alice, 3))) { error in
            XCTAssertTrue(error is SignalError)
        }
    }

    func test_forget_erasesTheKeyAndItsLease_onBothDevices_andNothingOpensAnymore() throws {
        let aliceIPhone = try device(alice, 3)
        let bobIPhone = try device(bob)
        let window = LiveLocationTestShare.window()
        let epoch = try share(from: aliceIPhone, to: bobIPhone, window: window)
        let sealed = try aliceIPhone.keys.seal(try padded(aliceIPhone, seq: 1, window: window), under: epoch.distributionId)
        let next = try padded(aliceIPhone, seq: 2, window: window)

        try bobIPhone.keys.forget(shareId: LiveLocationTestShare.shareId, of: LiveLocationTestShare.author(alice, 3))
        try aliceIPhone.keys.forget(shareId: LiveLocationTestShare.shareId, of: LiveLocationTestShare.author(alice, 3))

        for device in [aliceIPhone, bobIPhone] {
            XCTAssertEqual(try rows(.senderKey, of: device), [])
            XCTAssertEqual(try rows(.liveLocationKeyLease, of: device), [])
        }
        XCTAssertThrowsError(try bobIPhone.keys.open(sealed, from: LiveLocationTestShare.author(alice, 3)))
        XCTAssertThrowsError(try aliceIPhone.keys.seal(next, under: epoch.distributionId), "l'émetteur ne scelle plus rien sous une clé effacée")
    }

    func test_forget_touchesOnlyTheShareOfItsAuthor() throws {
        let aliceIPhone = try device(alice, 3)
        let malloryPhone = try device(mallory, 3)
        let bobIPhone = try device(bob)
        let window = LiveLocationTestShare.window()
        let alices = try share(from: aliceIPhone, to: bobIPhone, window: window)
        try share(from: malloryPhone, to: bobIPhone, window: window)

        try bobIPhone.keys.forget(shareId: LiveLocationTestShare.shareId, of: LiveLocationTestShare.author(mallory, 3))

        let sealed = try aliceIPhone.keys.seal(try padded(aliceIPhone, seq: 1, window: window), under: alices.distributionId)
        XCTAssertNoThrow(try bobIPhone.keys.open(sealed, from: LiveLocationTestShare.author(alice, 3)), "le même shareId chez un autre auteur ne touche pas Alice")
        XCTAssertEqual(try rows(.liveLocationKeyLease, of: bobIPhone).count, 1)
    }

    func test_onlyTheTwoLatestEpochsOfAShare_areKept() throws {
        let aliceIPhone = try device(alice, 3)
        let bobIPhone = try device(bob)
        let window = LiveLocationTestShare.window()
        let first = try share(from: aliceIPhone, to: bobIPhone, epoch: 0, window: window)
        let oldSealed = try aliceIPhone.keys.seal(try padded(aliceIPhone, seq: 1, window: window), under: first.distributionId)
        try share(from: aliceIPhone, to: bobIPhone, epoch: 1, window: window)
        let third = try share(from: aliceIPhone, to: bobIPhone, epoch: 2, window: window)
        let sealed = try aliceIPhone.keys.seal(try padded(aliceIPhone, seq: 2, window: window), under: third.distributionId)

        XCTAssertEqual(try rows(.liveLocationKeyLease, of: bobIPhone).count, E2EELiveLocationSenderKeys.epochsKept)
        XCTAssertEqual(try rows(.senderKey, of: bobIPhone).count, E2EELiveLocationSenderKeys.epochsKept)
        XCTAssertEqual(try rows(.senderKey, of: aliceIPhone).count, E2EELiveLocationSenderKeys.epochsKept, "l'émetteur oublie aussi sa propre clé ancienne")
        XCTAssertThrowsError(try bobIPhone.keys.open(oldSealed, from: LiveLocationTestShare.author(alice, 3)))
        XCTAssertNoThrow(try bobIPhone.keys.open(sealed, from: LiveLocationTestShare.author(alice, 3)))
    }

    func test_purgeExpired_erasesAKeyOnceItsShareEndedLongerThanTheRetention() throws {
        let window = LiveLocationTestShare.window()
        let erasedAfter = window.expiresAt + E2EELiveLocationContract.keyRetentionMs
        let later = Date(timeIntervalSince1970: Double(erasedAfter + 1) / 1000)
        let aliceIPhone = try device(alice, 3)
        let bobNow = try device(bob)
        try share(from: aliceIPhone, to: bobNow, window: window)
        let bobLater = Device(
            test: bobNow.test,
            keys: E2EELiveLocationSenderKeys(local: bobNow.test.address, store: bobNow.test.store, vault: bobNow.test.vault, lock: bobNow.test.lock, now: { later })
        )

        try bobNow.keys.purgeExpired()
        XCTAssertEqual(try rows(.senderKey, of: bobNow).count, 1, "dans sa garde, la clé reste")
        try bobLater.keys.purgeExpired()

        XCTAssertEqual(try rows(.senderKey, of: bobLater), [])
        XCTAssertEqual(try rows(.liveLocationKeyLease, of: bobLater), [])
    }

    /// #24992, point 4 de l'audit : le refus vient de la SIGNATURE XEdDSA, pas d'une chaîne inconnue. Mutation qui le
    /// fait tomber : un déchiffrement sans vérification. Un octet changé au milieu du chiffré AES-CBC ne brouille que
    /// deux blocs et laisse le remplissage intact, un octet changé dans la signature ne touche pas le chiffré : les deux
    /// s'ouvriraient. Le point intact s'ouvre ensuite, donc aucun refus n'a consommé d'itération.
    func test_aByteChangedInAlicesSealedPoint_isRefusedByTheSignature_andTheIntactPointStillOpens() throws {
        let aliceIPhone = try device(alice, 3)
        let bobIPhone = try device(bob)
        let window = LiveLocationTestShare.window()
        let epoch = try share(from: aliceIPhone, to: bobIPhone, window: window)
        let sealed = try aliceIPhone.keys.seal(try padded(aliceIPhone, seq: 1, window: window), under: epoch.distributionId)
        let author = LiveLocationTestShare.author(alice, 3)

        for offset in [sealed.count / 2, sealed.count - 1] {
            var tampered = sealed
            let position = tampered.startIndex + offset
            tampered[position] ^= 0x01
            XCTAssertEqual(tampered.count, sealed.count, "taille gardée")
            XCTAssertThrowsError(try bobIPhone.keys.open(tampered, from: author), "octet \(offset)") { error in
                guard let failure = error as? SignalError else { return XCTFail("un refus libsignal attendu, pas \(error)") }
                if case .invalidSenderKeySession = failure { XCTFail("refusé par une chaîne inconnue, pas par la signature") }
                if case .duplicatedMessage = failure { XCTFail("refusé comme un rejeu, pas par la signature") }
            }
        }
        XCTAssertNoThrow(try bobIPhone.keys.open(sealed, from: author))
    }

    /// #24992 : `keep()` n'évince jamais le bail qu'il vient d'écrire, ni une époque de numéro supérieur. Bob range ici
    /// les époques 1, 2 puis 0, comme un registre neuf (relance) les admettrait. Mutation qui le fait tomber : l'ancien
    /// tri qui garde les deux plus hautes et efface la clé qu'il vient de ranger.
    func test_keep_neverEvictsTheLeaseItJustWrote_norAnEpochAboveIt() throws {
        let aliceIPhone = try device(alice, 3)
        let bobIPhone = try device(bob)
        let window = LiveLocationTestShare.window()
        let zero = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: 0, window: window)
        let zeroDistribution = try aliceIPhone.keys.distribution(for: zero)
        let underZero = try aliceIPhone.keys.seal(try padded(aliceIPhone, seq: 1, window: window), under: zero.distributionId)
        let one = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: 1, window: window)
        let oneDistribution = try aliceIPhone.keys.distribution(for: one)
        let two = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: 2, window: window)
        let twoDistribution = try aliceIPhone.keys.distribution(for: two)
        let underTwo = try aliceIPhone.keys.seal(try padded(aliceIPhone, seq: 2, window: window), under: two.distributionId)

        for (epochKey, distribution) in [(one, oneDistribution), (two, twoDistribution), (zero, zeroDistribution)] {
            let key = LiveLocationTestShare.key(alice, 3, distribution: distribution, epochKey: epochKey)
            try bobIPhone.test.vault.write { try bobIPhone.keys.process(key, in: $0) }
        }

        let author = LiveLocationTestShare.author(alice, 3)
        XCTAssertNoThrow(try bobIPhone.keys.open(underZero, from: author), "la clé qui vient d'être rangée n'est pas évincée")
        XCTAssertNoThrow(try bobIPhone.keys.open(underTwo, from: author), "ni une époque de numéro supérieur")
    }

    /// #24992 : un numéro d'époque ne sert qu'une fois, même quand sa clé a été effacée (remise ratée) et pour une
    /// nouvelle instance sur le même coffre (relance). Mutations qui le font tomber : une marque non écrite ou effacée
    /// avec la clé (`nextEpoch` rendrait 0), une `distribution(for:)` qui ne refuse pas un numéro consommé.
    func test_anEpochNumber_isConsumedOnce_evenAfterItsKeyIsErased_andAcrossInstances() throws {
        let aliceIPhone = try device(alice, 3)
        let author = LiveLocationTestShare.author(alice, 3)
        let window = LiveLocationTestShare.window()
        XCTAssertEqual(try aliceIPhone.keys.nextEpoch(of: LiveLocationTestShare.shareId, by: author), 0)
        let first = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: 0, window: window)
        _ = try aliceIPhone.keys.distribution(for: first)

        try aliceIPhone.keys.forget(distributionId: first.distributionId, of: author)
        let relaunched = E2EELiveLocationSenderKeys(
            local: aliceIPhone.test.address, store: aliceIPhone.test.store, vault: aliceIPhone.test.vault, lock: aliceIPhone.test.lock
        )

        XCTAssertEqual(try rows(.senderKey, of: aliceIPhone), [], "la clé est effacée")
        XCTAssertEqual(try relaunched.nextEpoch(of: LiveLocationTestShare.shareId, by: author), 1, "son numéro reste consommé")
        let reused = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: 0, window: window)
        XCTAssertThrowsError(try relaunched.distribution(for: reused)) { error in
            XCTAssertEqual(error as? E2EELiveLocationSenderKeyError, .epochAlreadyUsed)
        }
        XCTAssertEqual(try rows(.senderKey, of: aliceIPhone), [], "un numéro refusé ne crée aucune clé")
        XCTAssertEqual(try relaunched.nextEpoch(of: LiveLocationTestShare.otherShareId, by: author), 0, "chaque partage a sa propre suite")
    }

    func test_theEpochMark_isErasedWithItsShare_andAfterTheRetention() throws {
        let window = LiveLocationTestShare.window()
        let later = Date(timeIntervalSince1970: Double(window.expiresAt + E2EELiveLocationContract.keyRetentionMs + 1) / 1000)
        let aliceIPhone = try device(alice, 3)
        let author = LiveLocationTestShare.author(alice, 3)
        for shareId in [LiveLocationTestShare.shareId, LiveLocationTestShare.otherShareId] {
            let epoch = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), shareId: shareId, window: window)
            _ = try aliceIPhone.keys.distribution(for: epoch)
        }
        XCTAssertEqual(try rows(.liveLocationEpochMark, of: aliceIPhone).count, 2)

        try aliceIPhone.keys.forget(shareId: LiveLocationTestShare.shareId, of: author)
        XCTAssertEqual(try rows(.liveLocationEpochMark, of: aliceIPhone).count, 1, "l'arrêt efface la marque de son partage, et d'elle seule")
        let aliceLater = E2EELiveLocationSenderKeys(
            local: aliceIPhone.test.address, store: aliceIPhone.test.store, vault: aliceIPhone.test.vault, lock: aliceIPhone.test.lock,
            now: { later }
        )
        try aliceLater.purgeExpired()

        XCTAssertEqual(try rows(.liveLocationEpochMark, of: aliceIPhone), [])
    }

    func test_aDistributionIdThatIsNotALowercaseUUIDv4_isRefusedBeforeAnyKeyIsCreated() throws {
        let aliceIPhone = try device(alice, 3)
        let epoch = LiveLocationTestShare.epochKey(distributionId: UUID().uuidString, window: LiveLocationTestShare.window())

        XCTAssertThrowsError(try aliceIPhone.keys.distribution(for: epoch)) { error in
            XCTAssertEqual(error as? E2EELiveLocationSenderKeyError, .invalidDistributionId)
        }
        XCTAssertEqual(try rows(.senderKey, of: aliceIPhone), [])
    }
}
