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
        let distribution = try author.keys.distribution(for: epochKey, keeping: nil)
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
        _ = try malloryPhone.keys.distribution(for: epoch, keeping: nil)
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
        _ = try aliceIPhone.keys.distribution(for: epoch, keeping: nil)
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

    /// #25000 : un destinataire garde une époque plus ancienne tant qu'aucun point n'est admis sous une plus récente, et au
    /// plus trois. Au-delà, la plus ancienne (celle que l'auteur scelle encore) et la plus récente restent : celle du
    /// milieu s'efface. Mutation qui le fait tomber : l'ancienne règle des deux plus récentes, qui effaçait la clé 0 que
    /// l'auteur scelle encore quand une clé réputée perdue l'avait atteint.
    func test_aReceiver_keepsAtMostThreeEpochs_andBeyond_erasesTheOneBetweenTheOldestAndTheNewest() throws {
        let aliceIPhone = try device(alice, 3)
        let bobIPhone = try device(bob)
        let window = LiveLocationTestShare.window()
        let zero = try share(from: aliceIPhone, to: bobIPhone, epoch: 0, window: window)
        let underZero = try aliceIPhone.keys.seal(try padded(aliceIPhone, seq: 1, window: window), under: zero.distributionId)
        let one = try share(from: aliceIPhone, to: bobIPhone, epoch: 1, window: window)
        let underOne = try aliceIPhone.keys.seal(try padded(aliceIPhone, seq: 2, window: window), under: one.distributionId)
        try share(from: aliceIPhone, to: bobIPhone, epoch: 2, window: window)
        XCTAssertEqual(try rows(.senderKey, of: bobIPhone).count, 3, "trois époques tiennent sans éviction")

        let three = try share(from: aliceIPhone, to: bobIPhone, epoch: 3, window: window)
        let underThree = try aliceIPhone.keys.seal(try padded(aliceIPhone, seq: 3, window: window), under: three.distributionId)

        let author = LiveLocationTestShare.author(alice, 3)
        XCTAssertEqual(try rows(.liveLocationKeyLease, of: bobIPhone).count, E2EELiveLocationSenderKeys.epochsKept)
        XCTAssertEqual(try rows(.senderKey, of: bobIPhone).count, E2EELiveLocationSenderKeys.epochsKept)
        XCTAssertNoThrow(try bobIPhone.keys.open(underZero, from: author), "la plus ancienne reste")
        XCTAssertThrowsError(try bobIPhone.keys.open(underOne, from: author), "celle du milieu est effacée")
        XCTAssertNoThrow(try bobIPhone.keys.open(underThree, from: author))
    }

    /// #25041 (constat F4) : la borne du coffre d'un destinataire est DURE par partage, quel que soit l'ordre d'arrivée des
    /// époques. Un auteur qui rejoue des numéros bas après la relance du registre de Bob ne fait plus grossir le coffre :
    /// la clé qui arrive reste, la plus haute aussi. Mutation qui le fait tomber : l'ancien filtre sur les époques plus
    /// anciennes que la clé neuve (une clé plus basse que toutes n'évinçait rien, le coffre montait à huit clés).
    func test_aReceiver_keepsAtMostThreeEpochsPerShare_evenWhenAnAuthorReplaysLowerNumbers() throws {
        let aliceBefore = try device(alice, 3)
        let bobIPhone = try device(bob)
        let window = LiveLocationTestShare.window()
        let author = LiveLocationTestShare.author(alice, 3)
        var highest: E2EELiveLocationEpochKey?
        for epoch: UInt32 in [10, 11, 12] {
            highest = try share(from: aliceBefore, to: bobIPhone, epoch: epoch, window: window)
        }
        let highestKey = try XCTUnwrap(highest)
        let underHighest = try aliceBefore.keys.seal(try padded(aliceBefore, seq: 1, window: window), under: highestKey.distributionId)

        var replaying: (device: Device, key: E2EELiveLocationEpochKey)?
        for epoch: UInt32 in [5, 4, 3, 2, 1] {
            let relaunchedAlice = try device(alice, 3)
            let replayed = try share(from: relaunchedAlice, to: bobIPhone, epoch: epoch, window: window)
            replaying = (relaunchedAlice, replayed)
            XCTAssertLessThanOrEqual(try rows(.senderKey, of: bobIPhone).count, E2EELiveLocationSenderKeys.epochsKept, "époque \(epoch)")
            XCTAssertLessThanOrEqual(try rows(.liveLocationKeyLease, of: bobIPhone).count, E2EELiveLocationSenderKeys.epochsKept)
        }
        let lowest = try XCTUnwrap(replaying)
        let underLowest = try lowest.device.keys.seal(try padded(lowest.device, seq: 1, window: window), under: lowest.key.distributionId)

        XCTAssertNoThrow(try bobIPhone.keys.open(underLowest, from: author), "la clé qui vient d'arriver reste")
        XCTAssertNoThrow(try bobIPhone.keys.open(underHighest, from: author), "la plus haute reste")
    }

    /// #25098 (constat F-c) : la borne DURE vaut aussi pour une clé qui arrive AU MILIEU des époques gardées. 10, 11 et 12,
    /// puis 1 sous toutes, puis 11 sous un auteur relancé, entre 1 et 12 : jamais plus de trois clés. La plus ancienne, la
    /// plus haute et celle qui arrive restent ; l'ancienne 11, au milieu, part. Mutation qui le fait tomber : l'ancien
    /// filtre sur les époques plus anciennes que la clé neuve, gardé sur la branche « milieu » (seule l'époque 1 est plus
    /// ancienne que 11, rien n'est évincé, le coffre monte à quatre clés).
    func test_aReceiver_keepsAtMostThreeEpochsPerShare_whenAKeyArrivesBetweenTheKeptOnes() throws {
        let bobIPhone = try device(bob)
        let window = LiveLocationTestShare.window()
        let author = LiveLocationTestShare.author(alice, 3)
        var sealed: [UInt32: [Data]] = [:]
        let before = try device(alice, 3)
        for epoch: UInt32 in [10, 11, 12] {
            let key = try share(from: before, to: bobIPhone, epoch: epoch, window: window)
            let point = try before.keys.seal(try padded(before, seq: 1, window: window), under: key.distributionId)
            sealed[epoch, default: []].append(point)
        }
        for epoch: UInt32 in [1, 11] {
            let relaunched = try device(alice, 3)
            let key = try share(from: relaunched, to: bobIPhone, epoch: epoch, window: window)
            let point = try relaunched.keys.seal(try padded(relaunched, seq: 1, window: window), under: key.distributionId)
            sealed[epoch, default: []].append(point)
            XCTAssertLessThanOrEqual(try rows(.senderKey, of: bobIPhone).count, E2EELiveLocationSenderKeys.epochsKept, "époque \(epoch)")
            XCTAssertLessThanOrEqual(try rows(.liveLocationKeyLease, of: bobIPhone).count, E2EELiveLocationSenderKeys.epochsKept)
        }

        let one = try XCTUnwrap(sealed[1]?.first)
        let elevens = try XCTUnwrap(sealed[11])
        let twelve = try XCTUnwrap(sealed[12]?.first)
        XCTAssertEqual(elevens.count, 2)
        XCTAssertNoThrow(try bobIPhone.keys.open(one, from: author), "la plus ancienne reste")
        XCTAssertNoThrow(try bobIPhone.keys.open(twelve, from: author), "la plus haute reste")
        XCTAssertNoThrow(try bobIPhone.keys.open(elevens[1], from: author), "la clé qui vient d'arriver reste")
        XCTAssertThrowsError(try bobIPhone.keys.open(elevens[0], from: author), "l'ancienne 11, au milieu, part")
    }

    /// #25000 : le premier point admis sous une époque efface les clés des époques plus anciennes de ce partage, et d'elles
    /// seules (`forget(shareId:of:before:)`).
    func test_forgetBefore_erasesOnlyTheOlderEpochsOfThatShareOfThatAuthor() throws {
        let aliceIPhone = try device(alice, 3)
        let malloryPhone = try device(mallory, 3)
        let bobIPhone = try device(bob)
        let window = LiveLocationTestShare.window()
        try share(from: aliceIPhone, to: bobIPhone, epoch: 0, window: window)
        let one = try share(from: aliceIPhone, to: bobIPhone, epoch: 1, window: window)
        let underOne = try aliceIPhone.keys.seal(try padded(aliceIPhone, seq: 1, window: window), under: one.distributionId)
        try share(from: aliceIPhone, to: bobIPhone, epoch: 0, shareId: LiveLocationTestShare.otherShareId, window: window)
        try share(from: malloryPhone, to: bobIPhone, epoch: 0, window: window)

        try bobIPhone.keys.forget(shareId: LiveLocationTestShare.shareId, of: LiveLocationTestShare.author(alice, 3), before: 1)

        XCTAssertEqual(try rows(.senderKey, of: bobIPhone).count, 3, "l'époque 0 de ce partage d'Alice, et elle seule, est effacée")
        XCTAssertNoThrow(try bobIPhone.keys.open(underOne, from: LiveLocationTestShare.author(alice, 3)))
    }

    /// #25001 : l'émetteur déclare l'époque sous laquelle il scelle ; le bail neuf ne l'évince jamais, et la clé jamais servie
    /// entre elle et la neuve s'efface dans la même transaction. Mutation qui le fait tomber : l'ancien `keep()`, qui
    /// gardait la plus récente des anciennes (la clé 1 ratée) et évinçait la 0 que l'émetteur scelle encore.
    func test_aNewEpochKeepingTheSealedOne_neverEvictsIt_andErasesTheNeverServedKeyBetween() throws {
        let aliceIPhone = try device(alice, 3)
        let bobIPhone = try device(bob)
        let window = LiveLocationTestShare.window()
        let zero = try share(from: aliceIPhone, to: bobIPhone, epoch: 0, window: window)
        let one = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: 1, window: window)
        _ = try aliceIPhone.keys.distribution(for: one, keeping: zero)
        let two = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: 2, window: window)
        _ = try aliceIPhone.keys.distribution(for: two, keeping: zero)

        XCTAssertEqual(try rows(.senderKey, of: aliceIPhone).count, 2, "l'époque scellée et la neuve")
        let underZero = try aliceIPhone.keys.seal(try padded(aliceIPhone, seq: 1, window: window), under: zero.distributionId)
        XCTAssertNoThrow(try bobIPhone.keys.open(underZero, from: LiveLocationTestShare.author(alice, 3)))
        XCTAssertThrowsError(
            try aliceIPhone.keys.seal(try padded(aliceIPhone, seq: 2, window: window), under: one.distributionId),
            "la clé jamais servie est effacée"
        )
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

    /// #24992 : `keep()` n'évince jamais le bail qu'il vient d'écrire, ni, tant que la borne tient, une époque de numéro
    /// supérieur. Bob range ici les époques 1, 2 puis 0, comme un registre neuf (relance) les admettrait. Mutation qui le
    /// fait tomber : l'ancien tri qui garde les deux plus hautes et efface la clé qu'il vient de ranger.
    func test_keep_neverEvictsTheLeaseItJustWrote_norAnEpochAboveIt() throws {
        let aliceIPhone = try device(alice, 3)
        let bobIPhone = try device(bob)
        let window = LiveLocationTestShare.window()
        let zero = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: 0, window: window)
        let zeroDistribution = try aliceIPhone.keys.distribution(for: zero, keeping: nil)
        let underZero = try aliceIPhone.keys.seal(try padded(aliceIPhone, seq: 1, window: window), under: zero.distributionId)
        let one = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: 1, window: window)
        let oneDistribution = try aliceIPhone.keys.distribution(for: one, keeping: nil)
        let two = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: 2, window: window)
        let twoDistribution = try aliceIPhone.keys.distribution(for: two, keeping: nil)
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
    /// avec la clé (`nextEpoch` rendrait 0), une `distribution(for:keeping:)` qui ne refuse pas un numéro consommé.
    func test_anEpochNumber_isConsumedOnce_evenAfterItsKeyIsErased_andAcrossInstances() throws {
        let aliceIPhone = try device(alice, 3)
        let author = LiveLocationTestShare.author(alice, 3)
        let window = LiveLocationTestShare.window()
        XCTAssertEqual(try aliceIPhone.keys.nextEpoch(of: LiveLocationTestShare.shareId, by: author), 0)
        let first = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: 0, window: window)
        _ = try aliceIPhone.keys.distribution(for: first, keeping: nil)

        try aliceIPhone.keys.forget(distributionId: first.distributionId, of: author)
        let relaunched = E2EELiveLocationSenderKeys(
            local: aliceIPhone.test.address, store: aliceIPhone.test.store, vault: aliceIPhone.test.vault, lock: aliceIPhone.test.lock
        )

        XCTAssertEqual(try rows(.senderKey, of: aliceIPhone), [], "la clé est effacée")
        XCTAssertEqual(try relaunched.nextEpoch(of: LiveLocationTestShare.shareId, by: author), 1, "son numéro reste consommé")
        let reused = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: 0, window: window)
        XCTAssertThrowsError(try relaunched.distribution(for: reused, keeping: nil)) { error in
            XCTAssertEqual(error as? E2EELiveLocationSenderKeyError, .epochAlreadyUsed)
        }
        XCTAssertEqual(try rows(.senderKey, of: aliceIPhone), [], "un numéro refusé ne crée aucune clé")
        XCTAssertEqual(try relaunched.nextEpoch(of: LiveLocationTestShare.otherShareId, by: author), 0, "chaque partage a sa propre suite")
    }

    /// #25065 : un partage ne tire pas plus de `maxEpochsPerShare` numéros, relance comprise, puisque la marque les compte.
    /// Mutation qui le fait tomber : aucun plafond (`nextEpoch` rendrait le numéro suivant, et une app qui se relance en
    /// boucle distribuerait une clé par relance).
    func test_aShare_drawsNoEpochNumberBeyondItsCap_evenAfterARelaunch() throws {
        let aliceIPhone = try device(alice, 3)
        let author = LiveLocationTestShare.author(alice, 3)
        let window = LiveLocationTestShare.window()
        let cap = E2EELiveLocationEpochPolicy.maxEpochsPerShare
        let last = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: cap - 1, window: window)
        _ = try aliceIPhone.keys.distribution(for: last, keeping: nil)
        let relaunched = E2EELiveLocationSenderKeys(
            local: aliceIPhone.test.address, store: aliceIPhone.test.store, vault: aliceIPhone.test.vault, lock: aliceIPhone.test.lock
        )

        XCTAssertNil(try relaunched.nextEpoch(of: LiveLocationTestShare.shareId, by: author))
        let beyond = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: cap, window: window)
        XCTAssertThrowsError(try relaunched.distribution(for: beyond, keeping: nil)) { error in
            XCTAssertEqual(error as? E2EELiveLocationSenderKeyError, .shareExhausted)
        }
        XCTAssertEqual(try rows(.senderKey, of: aliceIPhone).count, 1, "aucune clé au-delà du plafond")
        XCTAssertEqual(try relaunched.nextEpoch(of: LiveLocationTestShare.otherShareId, by: author), 0, "le plafond est par partage")
    }

    private func keys(of device: Device, at instant: Int64) -> E2EELiveLocationSenderKeys {
        E2EELiveLocationSenderKeys(
            local: device.test.address, store: device.test.store, vault: device.test.vault, lock: device.test.lock,
            now: { Date(timeIntervalSince1970: Double(instant) / 1000) }
        )
    }

    /// #25066 (constat M2) : l'arrêt d'un partage remplace sa marque d'époque par une pierre tombale, qui fait refuser
    /// `nextEpoch` et `distribution` (`shareStopped`), relance comprise, au moins jusqu'à `expiresAt + clockToleranceMs`
    /// et jusqu'au terme de la marque qu'elle remplace. Effacer les clés d'un partage ne libère plus son numéro. Réécrit :
    /// l'ancien témoin voulait que l'arrêt efface la marque, ce qui laissait une instance relancée repartir à 0.
    func test_theStopOfAShare_buriesItsEpochMark_andRefusesItsNumbering_untilItsTerm() throws {
        let window = LiveLocationTestShare.window()
        let term = window.expiresAt + E2EELiveLocationContract.keyRetentionMs
        let aliceIPhone = try device(alice, 3)
        let author = LiveLocationTestShare.author(alice, 3)
        for shareId in [LiveLocationTestShare.shareId, LiveLocationTestShare.otherShareId] {
            let epoch = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), shareId: shareId, window: window)
            _ = try aliceIPhone.keys.distribution(for: epoch, keeping: nil)
        }
        try aliceIPhone.keys.forget(shareId: LiveLocationTestShare.otherShareId, of: author)
        XCTAssertEqual(try aliceIPhone.keys.nextEpoch(of: LiveLocationTestShare.otherShareId, by: author), 1, "effacer les clés ne libère pas le numéro")

        try aliceIPhone.keys.stop(shareId: LiveLocationTestShare.shareId, of: author, window: window)
        try aliceIPhone.keys.stop(shareId: LiveLocationTestShare.shareId, of: author, window: window)
        let relaunched = keys(of: aliceIPhone, at: window.expiresAt + E2EELiveLocationContract.clockToleranceMs)
        try relaunched.purgeExpired()

        XCTAssertThrowsError(try relaunched.nextEpoch(of: LiveLocationTestShare.shareId, by: author)) { error in
            XCTAssertEqual(error as? E2EELiveLocationSenderKeyError, .shareStopped)
        }
        let fresh = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: 5, window: window)
        XCTAssertThrowsError(try relaunched.distribution(for: fresh, keeping: nil)) { error in
            XCTAssertEqual(error as? E2EELiveLocationSenderKeyError, .shareStopped)
        }
        XCTAssertEqual(try rows(.senderKey, of: aliceIPhone), [], "l'arrêt efface les clés, et aucune clé neuve ne naît sous la pierre")
        XCTAssertEqual(try rows(.liveLocationEpochMark, of: aliceIPhone).count, 2, "la marque de l'autre partage, et une seule pierre")
        XCTAssertEqual(try relaunched.nextEpoch(of: LiveLocationTestShare.otherShareId, by: author), 1, "l'arrêt ne touche que son partage")

        try keys(of: aliceIPhone, at: term + 1).purgeExpired()
        XCTAssertEqual(try rows(.liveLocationEpochMark, of: aliceIPhone), [], "marque et pierre s'effacent à leur terme")
    }

    /// #25003 (constat R6) : une marque illisible ne s'efface plus (repli ouvert : la numérotation repartait des seuls
    /// baux). Elle devient un arrêt de la numérotation, pour tous les partages de l'appareil, jusqu'à ce que tout partage
    /// qu'elle pouvait numéroter soit fini. Un partage arrêté s'efface encore. Mutation qui le fait tomber : la marque
    /// illisible effacée (`nextEpoch` rendrait 0 tout de suite), ou un arrêt que la purge n'efface jamais.
    func test_anUnreadableEpochMark_haltsNumbering_untilEveryShareItCouldNumberIsOver() throws {
        let window = LiveLocationTestShare.window()
        let aliceIPhone = try device(alice, 3)
        let author = LiveLocationTestShare.author(alice, 3)
        let other = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), shareId: LiveLocationTestShare.otherShareId, window: window)
        _ = try aliceIPhone.keys.distribution(for: other, keeping: nil)
        let unreadable = UUID().uuidString.lowercased()
        try aliceIPhone.test.vault.write { try $0.save(Data(#"{"epochNumber":4}"#.utf8), as: .liveLocationEpochMark, unreadable) }

        XCTAssertThrowsError(try aliceIPhone.keys.nextEpoch(of: LiveLocationTestShare.shareId, by: author)) { error in
            XCTAssertEqual(error as? E2EELiveLocationSenderKeyError, .numberingHalted)
        }
        let fresh = LiveLocationTestShare.epochKey(distributionId: LiveLocationTestShare.distributionId(), epoch: 9, window: window)
        XCTAssertThrowsError(try aliceIPhone.keys.distribution(for: fresh, keeping: nil)) { error in
            XCTAssertEqual(error as? E2EELiveLocationSenderKeyError, .numberingHalted)
        }
        XCTAssertEqual(try rows(.senderKey, of: aliceIPhone).count, 1, "aucune clé neuve sous un arrêt")
        try aliceIPhone.keys.purgeExpired()
        try aliceIPhone.keys.stop(shareId: LiveLocationTestShare.otherShareId, of: author, window: window)
        XCTAssertEqual(try rows(.liveLocationEpochMark, of: aliceIPhone).count, 2, "l'arrêt de la numérotation reste, la marque devient une pierre")
        XCTAssertTrue(try rows(.liveLocationEpochMark, of: aliceIPhone).contains(unreadable))
        XCTAssertEqual(try rows(.senderKey, of: aliceIPhone), [], "l'arrêt d'un partage efface ses clés sous un arrêt de la numérotation")
        XCTAssertThrowsError(try aliceIPhone.keys.nextEpoch(of: LiveLocationTestShare.otherShareId, by: author))

        let over = Date().addingTimeInterval(Double(E2EELiveLocationSenderKeys.numberingHaltMs + 60_000) / 1000)
        let aliceLater = E2EELiveLocationSenderKeys(
            local: aliceIPhone.test.address, store: aliceIPhone.test.store, vault: aliceIPhone.test.vault, lock: aliceIPhone.test.lock,
            now: { over }
        )
        try aliceLater.purgeExpired()
        XCTAssertEqual(try rows(.liveLocationEpochMark, of: aliceIPhone), [], "l'arrêt s'efface quand tout partage qu'il gardait est fini")
        XCTAssertEqual(try aliceLater.nextEpoch(of: LiveLocationTestShare.shareId, by: author), 0)
    }

    /// #25003, #25066 : le format de la marque d'époque est FIGÉ. Une marque écrite par une version antérieure se relit,
    /// un arrêt ou une pierre tombale ne se lit jamais comme une marque, et chacun n'écrit que ses champs. Mutation qui le
    /// fait tomber : un champ renommé, ou un champ obligatoire ajouté (toutes les marques au coffre deviendraient des arrêts).
    func test_theEpochMarkFormat_isFrozen() throws {
        let recorded = Data(#"{"conversationId":"conv1","userId":"a1a1a1a1a1a1a1a1a1a1a1a1","deviceId":3,"shareId":"q1w2e3r4t5y6u7i8o9p0AQ","epoch":7,"erasedAfter":1790000000000}"#.utf8)
        let mark = E2EELiveLocationEpochMark(
            conversationId: "conv1", userId: alice, deviceId: 3, shareId: LiveLocationTestShare.shareId, epoch: 7, erasedAfter: 1_790_000_000_000
        )
        XCTAssertEqual(E2EELiveLocationMarkRecord(decoding: recorded), E2EELiveLocationMarkRecord.mark(mark))
        let halt = Data(#"{"haltedUntil":1790000000000}"#.utf8)
        XCTAssertEqual(E2EELiveLocationMarkRecord(decoding: halt), E2EELiveLocationMarkRecord.halt(E2EELiveLocationNumberingHalt(haltedUntil: 1_790_000_000_000)))
        XCTAssertNil(E2EELiveLocationMarkRecord(decoding: Data(#"{"epoch":7}"#.utf8)))
        let written = try JSONSerialization.jsonObject(with: try JSONEncoder().encode(mark)) as? [String: Any]
        XCTAssertEqual(written.map { Set($0.keys) } ?? [], ["conversationId", "userId", "deviceId", "shareId", "epoch", "erasedAfter"])

        let buried = Data(#"{"conversationId":"conv1","userId":"a1a1a1a1a1a1a1a1a1a1a1a1","deviceId":3,"shareId":"q1w2e3r4t5y6u7i8o9p0AQ","stoppedUntil":1790000000000}"#.utf8)
        let tombstone = E2EELiveLocationShareTombstone(
            conversationId: "conv1", userId: alice, deviceId: 3, shareId: LiveLocationTestShare.shareId, stoppedUntil: 1_790_000_000_000
        )
        XCTAssertEqual(E2EELiveLocationMarkRecord(decoding: buried), E2EELiveLocationMarkRecord.stopped(tombstone))
        let writtenTombstone = try JSONSerialization.jsonObject(with: try JSONEncoder().encode(tombstone)) as? [String: Any]
        XCTAssertEqual(writtenTombstone.map { Set($0.keys) } ?? [], ["conversationId", "userId", "deviceId", "shareId", "stoppedUntil"])
    }

    func test_aDistributionIdThatIsNotALowercaseUUIDv4_isRefusedBeforeAnyKeyIsCreated() throws {
        let aliceIPhone = try device(alice, 3)
        let epoch = LiveLocationTestShare.epochKey(distributionId: UUID().uuidString, window: LiveLocationTestShare.window())

        XCTAssertThrowsError(try aliceIPhone.keys.distribution(for: epoch, keeping: nil)) { error in
            XCTAssertEqual(error as? E2EELiveLocationSenderKeyError, .invalidDistributionId)
        }
        XCTAssertEqual(try rows(.senderKey, of: aliceIPhone), [])
    }
}
