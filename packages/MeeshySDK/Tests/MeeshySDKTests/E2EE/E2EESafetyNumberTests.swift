import CryptoKit
import Foundation
import GRDB
import LibSignalClient
import XCTest
@testable import MeeshyE2EE
@testable import MeeshySDK

/// **Le numéro de sécurité d'un contact est réel, se compare par QR, et sa
/// vérification ne survit pas à un changement de clé** (#12520), entre
/// installations réelles (libsignal, stores scellés) et une passerelle qui
/// applique Sesame.
///
/// Référence : X3DH § 4.1, PQXDH § 4.2 ; `NumericFingerprintGenerator` de
/// libsignal. Modèle de menace : serveur compromis ACTIF qui présente sa propre
/// clé sous l'adresse d'un appareil du contact, ou lui ajoute un appareil.
final class E2EESafetyNumberTests: XCTestCase {
    private let alice = String(repeating: "a1", count: 12)
    private let bob = String(repeating: "b2", count: 12)
    private let carol = String(repeating: "c3", count: 12)
    private let conversation = "conv1"

    private func numbers(on peer: E2EETestPeer, now: @escaping @Sendable () -> Date = { Date() }) -> E2EESafetyNumbers {
        E2EESafetyNumbers(local: peer.enrolled, vault: peer.vault, now: now)
    }

    private func deliver(_ text: String, from sender: E2EETestPeer, to peer: String, on server: FakeE2EEServer, id: String) async throws {
        let senderId = sender.userId
        let conversationId = conversation
        try await sender.sealer.sealAndDeliver(sender.content(text, in: conversationId, clientMessageId: id), to: peer) { sealed in
            try server.relay(sealed, from: senderId, conversationId: conversationId, participants: [senderId, peer], messageId: id)
        }
    }

    private func openLast(on peer: E2EETestPeer, from server: FakeE2EEServer) throws {
        let envelope = try XCTUnwrap(server.pending(userId: peer.userId, deviceId: peer.device.deviceId).last)
        guard case .opened = peer.opener.open(envelope) else { return XCTFail("l'enveloppe ne s'ouvre pas") }
    }

    /// Deux appareils qui se sont écrit : chacun tient la clé et une session de l'autre.
    private func acquainted(_ first: E2EETestPeer, _ second: E2EETestPeer, on server: FakeE2EEServer, id: String = "m0") async throws {
        try await deliver("bonjour", from: first, to: second.userId, on: server, id: id)
        try openLast(on: second, from: server)
    }

    /// Une AUTRE paire de clés servie sous le numéro d'un appareil : sa
    /// réinstallation, ou un serveur qui l'imite.
    private func takeOver(_ occupant: E2EETestPeer, on server: FakeE2EEServer) async throws -> E2EETestPeer {
        server.revoke(userId: occupant.userId, deviceId: occupant.device.deviceId)
        let replacement = try await E2EETestPeer.enroll(occupant.userId, on: server)
        XCTAssertEqual(replacement.device.deviceId, occupant.device.deviceId, "la relève prend la place de l'appareil")
        XCTAssertNotEqual(replacement.identityKey, occupant.identityKey)
        return replacement
    }

    // MARK: - Le numéro

    func test_numbers_beforeAnyExchange_isEmpty() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        _ = try await E2EETestPeer.enroll(bob, on: server)

        XCTAssertEqual(try numbers(on: phone).numbers(of: bob), [])
        XCTAssertEqual(E2EEPeerVerificationStanding.of([]), .unavailable)
    }

    func test_numbers_bothSidesShowTheSameSixtyDigits_andDifferentCodes() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let other = try await E2EETestPeer.enroll(bob, on: server)
        try await acquainted(phone, other, on: server)

        let onAlice = try XCTUnwrap(try numbers(on: phone).numbers(of: bob).first)
        let onBob = try XCTUnwrap(try numbers(on: other).numbers(of: alice).first)

        XCTAssertEqual(onAlice.displayable, onBob.displayable)
        XCTAssertEqual(onAlice.displayable.count, 60)
        XCTAssertTrue(onAlice.displayable.allSatisfy(\.isNumber))
        XCTAssertEqual(onAlice.groups.count, 12)
        XCTAssertEqual(onAlice.groups.joined(), onAlice.displayable)
        XCTAssertNotEqual(onAlice.qrPayload, onBob.qrPayload)
        XCTAssertEqual(onAlice.deviceId, other.device.deviceId)
        XCTAssertEqual(onAlice.identityKey, other.identityKey, "calculé sur la clé du coffre, celle de la session")
        XCTAssertNil(onAlice.verifiedAt, "rien n'est vérifié sans comparaison réelle")
    }

    func test_numbers_ofMyOwnAccount_isEmpty() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let other = try await E2EETestPeer.enroll(bob, on: server)
        try await acquainted(phone, other, on: server)

        XCTAssertEqual(try numbers(on: phone).numbers(of: alice), [])
        XCTAssertEqual(try numbers(on: phone).numbers(of: alice.uppercased()), [])
    }

    /// Le coffre réenrôlé pour un autre compte ne rend ni ne vérifie rien.
    func test_numbers_fromAVaultEnrolledForAnotherDevice_areWithheld() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let other = try await E2EETestPeer.enroll(bob, on: server)
        try await acquainted(phone, other, on: server)
        let code = try XCTUnwrap(try numbers(on: other).numbers(of: alice).first).qrPayload
        let stranger = try await E2EETestPeer.enroll(carol, on: server)
        let foreign = E2EESafetyNumbers(local: stranger.enrolled, vault: phone.vault)

        XCTAssertEqual(try foreign.numbers(of: bob), [])
        XCTAssertThrowsError(try foreign.verify(scanned: code, of: bob))
        XCTAssertThrowsError(try foreign.clearVerification(of: bob, deviceId: other.device.deviceId))
    }

    // MARK: - Le verdict d'un code lu

    func test_verify_theContactsCode_matches_marksThatDeviceVerified_andSendsNothing() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let other = try await E2EETestPeer.enroll(bob, on: server)
        try await acquainted(phone, other, on: server)
        let shownByBob = try XCTUnwrap(try numbers(on: other).numbers(of: alice).first).qrPayload
        let instant = Date(timeIntervalSince1970: 1_800_000_000)
        let wireBefore = server.wire
        let sut = numbers(on: phone, now: { instant })

        let scan = try sut.verify(scanned: shownByBob, of: bob)

        XCTAssertEqual(scan, E2EESafetyNumberScan(verdict: .match, deviceId: other.device.deviceId))
        let after = try sut.numbers(of: bob)
        XCTAssertEqual(after.map(\.verifiedAt), [instant])
        XCTAssertEqual(E2EEPeerVerificationStanding.of(after), .verified)
        XCTAssertEqual(server.wire, wireBefore, "la vérification est locale : rien ne part au serveur")
        XCTAssertEqual(try numbers(on: other).numbers(of: alice).map(\.isVerified), [false], "un sens à la fois")
    }

    func test_verify_myOwnCode_mismatches_andVerifiesNothing() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let other = try await E2EETestPeer.enroll(bob, on: server)
        try await acquainted(phone, other, on: server)
        let sut = numbers(on: phone)
        let mine = try XCTUnwrap(try sut.numbers(of: bob).first).qrPayload

        let scan = try sut.verify(scanned: mine, of: bob)

        XCTAssertEqual(scan, E2EESafetyNumberScan(verdict: .mismatch, deviceId: nil))
        XCTAssertEqual(try sut.numbers(of: bob).map(\.isVerified), [false])
    }

    func test_verify_anotherContactsCode_mismatches_andVerifiesNothing() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let other = try await E2EETestPeer.enroll(bob, on: server)
        let third = try await E2EETestPeer.enroll(carol, on: server)
        try await acquainted(phone, other, on: server, id: "m0")
        try await acquainted(phone, third, on: server, id: "m1")
        let shownByCarol = try XCTUnwrap(try numbers(on: third).numbers(of: alice).first).qrPayload
        let sut = numbers(on: phone)

        let scan = try sut.verify(scanned: shownByCarol, of: bob)

        XCTAssertEqual(scan.verdict, .mismatch)
        XCTAssertEqual(try sut.numbers(of: bob).map(\.isVerified), [false])
        XCTAssertEqual(try sut.numbers(of: carol).map(\.isVerified), [false])
    }

    func test_verify_unreadableOrUnknownVersion_saysSo_andVerifiesNothing() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let other = try await E2EETestPeer.enroll(bob, on: server)
        try await acquainted(phone, other, on: server)
        let good = try XCTUnwrap(try numbers(on: other).numbers(of: alice).first).qrPayload
        let future = good.replacingOccurrences(of: "meeshy-safety-number:v1:", with: "meeshy-safety-number:v2:")
        let sut = numbers(on: phone)

        XCTAssertEqual(try sut.verify(scanned: "https://meeshy.me/world", of: bob).verdict, .unreadable)
        XCTAssertEqual(try sut.verify(scanned: "", of: bob).verdict, .unreadable)
        XCTAssertEqual(try sut.verify(scanned: "meeshy-safety-number:v1:", of: bob).verdict, .unreadable)
        XCTAssertEqual(try sut.verify(scanned: future, of: bob).verdict, .unsupportedVersion)
        XCTAssertEqual(try sut.numbers(of: bob).map(\.isVerified), [false])
    }

    /// Le code d'appairage de mes propres appareils (#12976) n'est pas un numéro
    /// de sécurité, ni par son texte ni par son empreinte.
    func test_verify_anOwnDevicePairingCode_neverMatches() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let other = try await E2EETestPeer.enroll(bob, on: server)
        try await acquainted(phone, other, on: server)
        let pairing = try E2EEFingerprint.between(
            local: (E2EEFingerprint.ownDeviceIdentifier(userId: bob, deviceId: other.device.deviceId), try PublicKey(other.identityKey)),
            remote: (E2EEFingerprint.ownDeviceIdentifier(userId: alice, deviceId: phone.device.deviceId), try PublicKey(phone.identityKey))
        )
        let sut = numbers(on: phone)

        let asPairingText = try sut.verify(scanned: E2EEPairingPayload.encode(pairing.scannable.encoding), of: bob)
        let underSafetyPrefix = try sut.verify(scanned: E2EESafetyNumberPayload.encode(pairing.scannable.encoding), of: bob)

        XCTAssertEqual(asPairingText.verdict, .unreadable)
        XCTAssertEqual(underSafetyPrefix.verdict, .mismatch)
        XCTAssertEqual(try sut.numbers(of: bob).map(\.isVerified), [false])
    }

    func test_verify_withNoKnownDevice_neverMatches() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let other = try await E2EETestPeer.enroll(bob, on: server)
        let third = try await E2EETestPeer.enroll(carol, on: server)
        try await acquainted(other, third, on: server)
        let shownByBobToCarol = try XCTUnwrap(try numbers(on: other).numbers(of: carol).first).qrPayload

        XCTAssertEqual(try numbers(on: phone).verify(scanned: shownByBobToCarol, of: bob), E2EESafetyNumberScan(verdict: .mismatch, deviceId: nil))
    }

    func test_strongestVerdict_oneMatchIsEnough_andNothingIsNeverAMatch() {
        XCTAssertEqual(E2EESafetyNumberVerdict.strongest(of: [.mismatch, .match]), .match)
        XCTAssertEqual(E2EESafetyNumberVerdict.strongest(of: [.unreadable, .mismatch]), .mismatch)
        XCTAssertEqual(E2EESafetyNumberVerdict.strongest(of: [.unreadable, .unsupportedVersion]), .unsupportedVersion)
        XCTAssertEqual(E2EESafetyNumberVerdict.strongest(of: [.unreadable]), .unreadable)
        XCTAssertEqual(E2EESafetyNumberVerdict.strongest(of: []), .mismatch)
    }

    // MARK: - « Vérifié » ne survit pas à la clé

    func test_keyReplaced_changesTheNumber_andLosesVerified() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let honest = try await E2EETestPeer.enroll(bob, on: server)
        try await acquainted(honest, phone, on: server, id: "m1")
        let sut = numbers(on: phone)
        let shownByBob = try XCTUnwrap(try numbers(on: honest).numbers(of: alice).first).qrPayload
        XCTAssertEqual(try sut.verify(scanned: shownByBob, of: bob).verdict, .match)
        let before = try XCTUnwrap(try sut.numbers(of: bob).first)
        let impostor = try await takeOver(honest, on: server)

        try await acquainted(impostor, phone, on: server, id: "m2")

        let after = try XCTUnwrap(try sut.numbers(of: bob).first)
        XCTAssertTrue(before.isVerified)
        XCTAssertEqual(after.identityKey, impostor.identityKey)
        XCTAssertNotEqual(after.displayable, before.displayable, "une autre clé, un autre numéro")
        XCTAssertFalse(after.isVerified, "la marque ne valait que pour la clé remplacée")
        XCTAssertEqual(E2EEPeerVerificationStanding.of([after]), .unverified)
        XCTAssertEqual(try E2EEPeerSecurityAlerts(vault: phone.vault).unread(of: bob).map(\.kind), [.keyReplaced])
        XCTAssertEqual(try sut.verify(scanned: shownByBob, of: bob).verdict, .mismatch, "l'ancien code ne vérifie pas la nouvelle clé")
    }

    /// La marque est EFFACÉE avec le remplacement, pas seulement ignorée : la
    /// première clé revenue sous le même numéro ne retrouve pas « vérifié ».
    func test_saveIdentity_replacedKey_erasesTheVerification_evenIfTheFirstKeyComesBack() throws {
        let vault = try E2EEGRDBRecordVault(writer: DatabaseQueue(), sealingKey: SymmetricKey(size: .bits256))
        let store = MeeshySignalProtocolStore(identity: .generate(), ownUserId: alice)
        let address = try ProtocolAddress(name: bob, deviceId: 1)
        let first = IdentityKeyPair.generate().identityKey
        let second = IdentityKeyPair.generate().identityKey
        let userId = bob

        let verifications = try vault.write { transaction -> [E2EEPeerVerificationRecords.Verification?] in
            _ = try store.saveIdentity(first, for: address, context: transaction)
            try E2EEPeerVerificationRecords.mark(first.serialize(), of: userId, deviceId: 1, at: Date(), in: transaction)
            let marked = try E2EEPeerVerificationRecords.verification(of: userId, deviceId: 1, in: transaction)
            _ = try store.saveIdentity(first, for: address, context: transaction)
            let unchanged = try E2EEPeerVerificationRecords.verification(of: userId, deviceId: 1, in: transaction)
            _ = try store.saveIdentity(second, for: address, context: transaction)
            let replaced = try E2EEPeerVerificationRecords.verification(of: userId, deviceId: 1, in: transaction)
            _ = try store.saveIdentity(first, for: address, context: transaction)
            let back = try E2EEPeerVerificationRecords.verification(of: userId, deviceId: 1, in: transaction)
            return [marked, unchanged, replaced, back]
        }

        XCTAssertEqual(verifications[0]?.identityKey, first.serialize())
        XCTAssertEqual(verifications[1]?.identityKey, first.serialize(), "la même clé rangée de nouveau ne retire rien")
        XCTAssertNil(verifications[2])
        XCTAssertNil(verifications[3])
    }

    /// Le compte servi dans une AUTRE CASSE désigne le même appareil : sa clé
    /// remplacée efface la même marque.
    func test_saveIdentity_replacedKeyUnderAnotherCase_erasesTheVerification() throws {
        let vault = try E2EEGRDBRecordVault(writer: DatabaseQueue(), sealingKey: SymmetricKey(size: .bits256))
        let store = MeeshySignalProtocolStore(identity: .generate(), ownUserId: alice)
        let first = IdentityKeyPair.generate().identityKey
        let second = IdentityKeyPair.generate().identityKey
        let (lower, upper) = (bob, bob.uppercased())

        let verification = try vault.write { transaction -> E2EEPeerVerificationRecords.Verification? in
            _ = try store.saveIdentity(first, for: try ProtocolAddress(name: lower, deviceId: 1), context: transaction)
            try E2EEPeerVerificationRecords.mark(first.serialize(), of: lower, deviceId: 1, at: Date(), in: transaction)
            _ = try store.saveIdentity(second, for: try ProtocolAddress(name: upper, deviceId: 1), context: transaction)
            return try E2EEPeerVerificationRecords.verification(of: lower, deviceId: 1, in: transaction)
        }

        XCTAssertNil(verification)
    }

    // MARK: - Un appareil ajouté remet le contact en question

    func test_deviceAdded_putsAVerifiedContactBackInQuestion() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let first = try await E2EETestPeer.enroll(bob, on: server)
        try await acquainted(phone, first, on: server, id: "m1")
        let sut = numbers(on: phone)
        let shownByBob = try XCTUnwrap(try numbers(on: first).numbers(of: alice).first).qrPayload
        XCTAssertEqual(try sut.verify(scanned: shownByBob, of: bob).verdict, .match)
        let standingBefore = E2EEPeerVerificationStanding.of(try sut.numbers(of: bob))
        let added = try await E2EETestPeer.enroll(bob, on: server)

        try await deliver("tu as un nouveau téléphone ?", from: phone, to: bob, on: server, id: "m2")

        let after = try sut.numbers(of: bob)
        XCTAssertEqual(standingBefore, .verified)
        XCTAssertEqual(after.map(\.deviceId), [first.device.deviceId, added.device.deviceId].sorted())
        XCTAssertEqual(after.first { $0.deviceId == first.device.deviceId }?.isVerified, true)
        XCTAssertEqual(after.first { $0.deviceId == added.device.deviceId }?.isVerified, false)
        XCTAssertEqual(E2EEPeerVerificationStanding.of(after), .partiallyVerified)
        XCTAssertNotEqual(after.first?.displayable, after.last?.displayable, "un numéro par appareil du contact")
    }

    func test_clearVerification_removesTheMarkOfThatDeviceOnly() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let other = try await E2EETestPeer.enroll(bob, on: server)
        try await acquainted(phone, other, on: server)
        let sut = numbers(on: phone)
        let shownByBob = try XCTUnwrap(try numbers(on: other).numbers(of: alice).first).qrPayload
        _ = try sut.verify(scanned: shownByBob, of: bob)

        try sut.clearVerification(of: bob, deviceId: other.device.deviceId + 1)
        let untouched = try sut.numbers(of: bob).map(\.isVerified)
        try sut.clearVerification(of: bob, deviceId: other.device.deviceId)

        XCTAssertEqual(untouched, [true])
        XCTAssertEqual(try sut.numbers(of: bob).map(\.isVerified), [false])
    }

    /// Un appareil que la passerelle a dit périmé n'a plus de session : il sort
    /// de la liste, et ne retient pas le contact hors de « vérifié ».
    func test_numbers_deviceWithoutSession_isNotListed() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let other = try await E2EETestPeer.enroll(bob, on: server)
        try await acquainted(phone, other, on: server)

        try phone.cipher.deleteSession(with: other.device.address)

        XCTAssertEqual(try numbers(on: phone).numbers(of: bob), [])
    }

    func test_standing_readsAllDevicesOfTheContact() {
        let number = { (deviceId: UInt32, verified: Bool) in
            E2EESafetyNumber(
                deviceId: deviceId, identityKey: Data([UInt8(deviceId)]), displayable: String(repeating: "1", count: 60),
                qrPayload: "q", verifiedAt: verified ? Date(timeIntervalSince1970: 1) : nil
            )
        }

        XCTAssertEqual(E2EEPeerVerificationStanding.of([number(1, false), number(2, false)]), .unverified)
        XCTAssertEqual(E2EEPeerVerificationStanding.of([number(1, true), number(2, false)]), .partiallyVerified)
        XCTAssertEqual(E2EEPeerVerificationStanding.of([number(1, true), number(2, true)]), .verified)
    }
}
