import CryptoKit
import Foundation
import GRDB
import LibSignalClient
import XCTest
@_spi(Testing) @testable import MeeshyE2EE
@testable import MeeshySDK

/// **Ce qui change chez un contact laisse une trace, jamais un silence** (#13196,
/// #24342), entre installations réelles (libsignal, stores scellés) et une
/// passerelle qui applique Sesame.
///
/// Modèle de menace : serveur compromis ACTIF. Il présente sa propre paire sous
/// l'adresse d'un appareil de Bob déjà connu (clé REMPLACÉE), ou annonce un
/// appareil de plus sur le compte de Bob (appareil AJOUTÉ). Rien n'est refusé
/// ici (TOFU avec alerte, la politique par défaut de Signal) : rien ne passe en
/// silence, et la trace part avec le changement ou pas du tout.
final class E2EEPeerIdentityChangeTests: XCTestCase {
    private let alice = String(repeating: "a1", count: 12)
    private let bob = String(repeating: "b2", count: 12)
    private let carol = String(repeating: "c3", count: 12)
    private let conversation = "conv1"

    /// Scelle et REMET : c'est la remise acceptée par la passerelle qui rend
    /// connus les appareils du contact.
    private func deliver(_ text: String, from sender: E2EETestPeer, to peer: String, on server: FakeE2EEServer, id: String) async throws {
        let senderId = sender.userId
        let conversationId = conversation
        try await sender.sealer.sealAndDeliver(sender.content(text, in: conversationId, clientMessageId: id), to: peer) { sealed in
            try server.relay(sealed, from: senderId, conversationId: conversationId, participants: [senderId, peer], messageId: id)
        }
    }

    private func lastEnvelope(to peer: E2EETestPeer, on server: FakeE2EEServer) throws -> E2EEServedEnvelope {
        try XCTUnwrap(server.pending(userId: peer.userId, deviceId: peer.device.deviceId).last)
    }

    private func unread(of userId: String, on peer: E2EETestPeer) throws -> [E2EEPeerIdentityChange] {
        try E2EEPeerSecurityAlerts(vault: peer.vault).unread(of: userId)
    }

    /// Une AUTRE paire de clés servie à la place d'un appareil, sous son numéro :
    /// sa réinstallation, ou un serveur qui l'imite.
    private func takeOver(_ occupant: E2EETestPeer, on server: FakeE2EEServer) async throws -> E2EETestPeer {
        server.revoke(userId: occupant.userId, deviceId: occupant.device.deviceId)
        let replacement = try await E2EETestPeer.enroll(occupant.userId, on: server)
        XCTAssertEqual(replacement.device.deviceId, occupant.device.deviceId, "la relève prend la place de l'appareil")
        XCTAssertNotEqual(replacement.identityKey, occupant.identityKey)
        return replacement
    }

    // MARK: - La clé REMPLACÉE d'un appareil connu (#13196)

    func test_seal_firstKeyOfAContact_leavesNoTrace() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        _ = try await E2EETestPeer.enroll(bob, on: server)

        try await deliver("bonjour", from: phone, to: bob, on: server, id: "m1")
        try await deliver("encore", from: phone, to: bob, on: server, id: "m2")

        XCTAssertEqual(try unread(of: bob, on: phone), [])
    }

    /// La démonstration du serveur compromis : un `PreKeySignalMessage` signé
    /// d'une identité B′, présenté sous `bob.1` déjà connu sous B, s'ouvre
    /// (accepter et alerter) et produit la trace.
    func test_open_preKeyForgedUnderAKnownDeviceWithAnotherIdentity_leavesADatedKeyReplacedTrace() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let honest = try await E2EETestPeer.enroll(bob, on: server)
        try await deliver("c'est Bob", from: honest, to: alice, on: server, id: "m1")
        _ = phone.opener.open(try lastEnvelope(to: phone, on: server))
        XCTAssertEqual(try phone.cipher.remoteIdentity(of: honest.device.address), honest.identityKey)
        let impostor = try await takeOver(honest, on: server)
        let before = Date()

        try await deliver("c'est toujours moi", from: impostor, to: alice, on: server, id: "m2")
        let opened = phone.opener.open(try lastEnvelope(to: phone, on: server))

        guard case .opened(let message) = opened else { return XCTFail("TOFU avec alerte : le message s'ouvre, il ne se refuse pas") }
        XCTAssertEqual(message.senderUserId, bob)
        XCTAssertEqual(try phone.cipher.remoteIdentity(of: impostor.device.address), impostor.identityKey, "la clé est remplacée")
        let changes = try unread(of: bob, on: phone)
        XCTAssertEqual(changes.map(\.kind), [.keyReplaced])
        XCTAssertEqual(changes.first?.deviceId, impostor.device.deviceId)
        let changedAt = try XCTUnwrap(changes.first?.changedAt)
        XCTAssertGreaterThanOrEqual(changedAt.timeIntervalSince(before), -1, "datée à l'horloge de l'appareil")
    }

    func test_seal_peerDeviceReplacedUnderTheSameNumber_leavesATraceOnSendingToo() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let honest = try await E2EETestPeer.enroll(bob, on: server)
        try await deliver("bonjour", from: phone, to: bob, on: server, id: "m1")
        _ = try await takeOver(honest, on: server)

        try await deliver("toujours là ?", from: phone, to: bob, on: server, id: "m2")

        XCTAssertEqual(try unread(of: bob, on: phone).map(\.kind), [.keyReplaced])
    }

    func test_saveIdentity_replacedKey_isDatedByTheInjectedLocalClock() throws {
        let instant = Date(timeIntervalSince1970: 1_800_000_000)
        let vault = try E2EEGRDBRecordVault(writer: DatabaseQueue(), sealingKey: SymmetricKey(size: .bits256))
        let store = MeeshySignalProtocolStore(identity: .generate(), ownUserId: alice, now: { instant })
        let address = try ProtocolAddress(name: bob, deviceId: 1)
        let first = IdentityKeyPair.generate().identityKey
        let second = IdentityKeyPair.generate().identityKey

        let outcomes = try vault.write { transaction in
            [
                try store.saveIdentity(first, for: address, context: transaction),
                try store.saveIdentity(second, for: address, context: transaction),
            ]
        }

        XCTAssertEqual(outcomes, [.newOrUnchanged, .replacedExisting])
        let changes = try E2EEPeerSecurityAlerts(vault: vault).unread(of: bob)
        XCTAssertEqual(changes.map(\.changedAt), [instant])
        XCTAssertEqual(changes.map(\.kind), [.keyReplaced])
    }

    /// La trace part avec le remplacement, ou pas du tout : une transaction
    /// annulée ne laisse ni la clé neuve ni une alerte sans cause.
    func test_saveIdentity_rolledBackTransaction_keepsNeitherTheKeyNorTheTrace() throws {
        let vault = try E2EEGRDBRecordVault(writer: DatabaseQueue(), sealingKey: SymmetricKey(size: .bits256))
        let store = MeeshySignalProtocolStore(identity: .generate(), ownUserId: alice)
        let address = try ProtocolAddress(name: bob, deviceId: 1)
        let first = IdentityKeyPair.generate().identityKey
        let second = IdentityKeyPair.generate().identityKey
        _ = try vault.write { transaction in try store.saveIdentity(first, for: address, context: transaction) }

        XCTAssertThrowsError(try vault.write { transaction -> Void in
            _ = try store.saveIdentity(second, for: address, context: transaction)
            throw CocoaError(.fileWriteUnknown)
        })

        XCTAssertEqual(try E2EEPeerSecurityAlerts(vault: vault).unread(of: bob), [])
        let kept = try vault.read { transaction in try store.identity(for: address, context: transaction) }
        XCTAssertEqual(kept?.serialize(), first.serialize())
    }

    // MARK: - Lu, non lu

    func test_acknowledge_readChange_isSilentUntilTheNextOne() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let honest = try await E2EETestPeer.enroll(bob, on: server)
        let alerts = E2EEPeerSecurityAlerts(vault: phone.vault)
        try await deliver("un", from: phone, to: bob, on: server, id: "m1")
        let second = try await takeOver(honest, on: server)
        try await deliver("deux", from: phone, to: bob, on: server, id: "m2")

        try alerts.acknowledge(Set(try alerts.unread(of: bob).map(\.id)), of: bob)
        let afterReading = try alerts.unread(of: bob)
        _ = try await takeOver(second, on: server)
        try await deliver("trois", from: phone, to: bob, on: server, id: "m3")

        XCTAssertEqual(afterReading, [])
        XCTAssertEqual(try alerts.unread(of: bob).count, 1)
    }

    func test_acknowledge_whatWasShown_keepsAChangeThatArrivedMeanwhile() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let honest = try await E2EETestPeer.enroll(bob, on: server)
        let alerts = E2EEPeerSecurityAlerts(vault: phone.vault)
        try await deliver("un", from: phone, to: bob, on: server, id: "m1")
        let second = try await takeOver(honest, on: server)
        try await deliver("deux", from: phone, to: bob, on: server, id: "m2")
        let shown = Set(try alerts.unread(of: bob).map(\.id))
        _ = try await takeOver(second, on: server)
        try await deliver("trois", from: phone, to: bob, on: server, id: "m3")

        try alerts.acknowledge(shown, of: bob)

        let remaining = try alerts.unread(of: bob)
        XCTAssertEqual(remaining.count, 1, "le changement survenu depuis l'affichage reste à lire")
        XCTAssertTrue(shown.isDisjoint(with: remaining.map(\.id)))
    }

    /// Une trace abîmée ne se tait pas, et ne fait pas taire celles des autres appareils.
    func test_unread_unreadableTrace_staysUnreadBesideTheOthers_untilAcknowledged() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let honest = try await E2EETestPeer.enroll(bob, on: server)
        let alerts = E2EEPeerSecurityAlerts(vault: phone.vault)
        try await deliver("un", from: phone, to: bob, on: server, id: "m1")
        _ = try await takeOver(honest, on: server)
        try await deliver("deux", from: phone, to: bob, on: server, id: "m2")
        let damagedKey = "\(bob).7"
        try phone.vault.write { transaction in try transaction.save(Data("abîmé".utf8), as: .remoteIdentityChange, damagedKey) }

        let unread = try alerts.unread(of: bob)

        XCTAssertEqual(unread.count, 2)
        XCTAssertTrue(unread.map(\.deviceId).contains(7))
        XCTAssertEqual(unread.first { $0.deviceId == 7 }?.kind, .keyReplaced, "illisible, elle se dit comme le cas le plus grave")
        try alerts.acknowledge(Set(unread.map(\.id)), of: bob)
        XCTAssertEqual(try alerts.unread(of: bob), [])
    }

    func test_unread_changeOfOneContact_isNeverSaidOfAnother() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let honest = try await E2EETestPeer.enroll(bob, on: server)
        try await deliver("un", from: phone, to: bob, on: server, id: "m1")
        _ = try await takeOver(honest, on: server)
        try await deliver("deux", from: phone, to: bob, on: server, id: "m2")

        XCTAssertEqual(try unread(of: carol, on: phone), [])
        XCTAssertEqual(try unread(of: bob.uppercased(), on: phone).count, 1, "un compte se reconnaît sans casse")
    }

    func test_unread_vaultEnrolledForAnotherAccount_saysNothingAndRefusesToAcknowledge() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let honest = try await E2EETestPeer.enroll(bob, on: server)
        try await deliver("un", from: phone, to: bob, on: server, id: "m1")
        _ = try await takeOver(honest, on: server)
        try await deliver("deux", from: phone, to: bob, on: server, id: "m2")
        let foreign = E2EEPeerSecurityAlerts(vault: phone.vault, owner: carol)

        XCTAssertEqual(try foreign.unread(of: bob), [])
        XCTAssertThrowsError(try foreign.acknowledge(["quelconque"], of: bob))
        XCTAssertEqual(try E2EEPeerSecurityAlerts(vault: phone.vault, owner: alice).unread(of: bob).count, 1)
    }

    // MARK: - L'appareil AJOUTÉ chez un contact connu (#24342)

    /// Le témoin de rang : le SECOND appareil d'un contact avec qui j'ai déjà
    /// échangé se dit, à l'envoi.
    func test_seal_secondDeviceOfAKnownContact_leavesADeviceAddedTrace() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        _ = try await E2EETestPeer.enroll(bob, on: server)
        try await deliver("bonjour", from: phone, to: bob, on: server, id: "m1")
        let added = try await E2EETestPeer.enroll(bob, on: server)

        try await deliver("tu as un nouveau téléphone ?", from: phone, to: bob, on: server, id: "m2")

        let changes = try unread(of: bob, on: phone)
        XCTAssertEqual(changes.map(\.kind), [.deviceAdded])
        XCTAssertEqual(changes.first?.deviceId, added.device.deviceId)
    }

    /// Le même, en réception : l'appareil que le serveur glisse sur le compte de
    /// Bob écrit le premier, et son message ne s'affiche pas sans rien dire.
    func test_open_messageFromANewDeviceOfAKnownContact_leavesADeviceAddedTrace() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        _ = try await E2EETestPeer.enroll(bob, on: server)
        try await deliver("bonjour", from: phone, to: bob, on: server, id: "m1")
        let added = try await E2EETestPeer.enroll(bob, on: server)

        try await deliver("c'est moi, depuis mon Mac", from: added, to: alice, on: server, id: "m2")
        let opened = phone.opener.open(try lastEnvelope(to: phone, on: server))

        guard case .opened = opened else { return XCTFail("le message du nouvel appareil s'ouvre") }
        let changes = try unread(of: bob, on: phone)
        XCTAssertEqual(changes.map(\.kind), [.deviceAdded])
        XCTAssertEqual(changes.first?.deviceId, added.device.deviceId)
    }

    func test_seal_contactWhoHasTwoDevicesAtFirstContact_signalsNothing() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        _ = try await E2EETestPeer.enroll(bob, on: server)
        _ = try await E2EETestPeer.enroll(bob, on: server)

        try await deliver("bonjour", from: phone, to: bob, on: server, id: "m1")
        try await deliver("encore", from: phone, to: bob, on: server, id: "m2")

        XCTAssertEqual(try unread(of: bob, on: phone), [], "les appareils qu'il avait déjà ne sont pas des ajouts")
    }

    /// Bob écrit le premier, depuis un de ses deux appareils : son enveloppe
    /// ouverte ne rend ses appareils connus qu'EN RÉCEPTION. Ma première réponse
    /// apprend le second par l'annuaire, qui existait déjà : ce n'est pas un ajout.
    func test_seal_firstReplyToAContactWhoWroteFromOneOfTwoDevices_signalsNothing() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let bobIPhone = try await E2EETestPeer.enroll(bob, on: server)
        _ = try await E2EETestPeer.enroll(bob, on: server)
        try await deliver("salut", from: bobIPhone, to: alice, on: server, id: "m1")
        _ = phone.opener.open(try lastEnvelope(to: phone, on: server))

        try await deliver("salut Bob", from: phone, to: bob, on: server, id: "m2")

        XCTAssertEqual(try unread(of: bob, on: phone), [])
    }

    /// La fenêtre que la première enveloppe ouverte referme : je n'ai encore
    /// rien envoyé à Bob, un second appareil paraît sur son compte et M'ÉCRIT.
    /// Sans l'état de réception, il entrait sans trace.
    func test_open_secondDeviceThatWritesBeforeMyFirstSend_leavesADeviceAddedTrace() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let honest = try await E2EETestPeer.enroll(bob, on: server)
        let alerts = E2EEPeerSecurityAlerts(vault: phone.vault)
        let knownBefore = try alerts.devicesAreKnown(of: bob)
        try await deliver("c'est Bob", from: honest, to: alice, on: server, id: "m1")
        _ = phone.opener.open(try lastEnvelope(to: phone, on: server))
        let knownAfter = try alerts.devicesAreKnown(of: bob)
        let afterTheFirst = try alerts.unread(of: bob)
        let slipped = try await E2EETestPeer.enroll(bob, on: server)

        try await deliver("efface tout", from: slipped, to: alice, on: server, id: "m2")
        _ = phone.opener.open(try lastEnvelope(to: phone, on: server))

        XCTAssertFalse(knownBefore)
        XCTAssertTrue(knownAfter, "la première enveloppe ouverte rend ses appareils connus en réception")
        XCTAssertEqual(afterTheFirst, [], "l'appareil qui écrit le tout premier entre sans trace")
        let changes = try alerts.unread(of: bob)
        XCTAssertEqual(changes.map(\.kind), [.deviceAdded])
        XCTAssertEqual(changes.first?.deviceId, slipped.device.deviceId)
    }

    /// Les deux états ne se confondent pas : connu en réception, un contact ne
    /// l'est pas à l'envoi, et la clé apprise par l'annuaire n'y laisse rien.
    func test_saveIdentity_knownOnReceiptOnly_saysADeviceThatWrites_notOneTheDirectoryServes() throws {
        let vault = try E2EEGRDBRecordVault(writer: DatabaseQueue(), sealingKey: SymmetricKey(size: .bits256))
        let store = MeeshySignalProtocolStore(identity: .generate(), ownUserId: alice)
        let alerts = E2EEPeerSecurityAlerts(vault: vault)
        let served = try ProtocolAddress(name: bob, deviceId: 2)
        let writing = try ProtocolAddress(name: bob, deviceId: 3)
        try vault.write { transaction in try E2EEPeerIdentityRecords.rememberDevices(of: bob, on: [.receiving], in: transaction) }

        try vault.write { transaction in _ = try store.saveIdentity(IdentityKeyPair.generate().identityKey, for: served, context: transaction) }
        let afterSending = try alerts.unread(of: bob)
        try vault.write { transaction in
            _ = try store.saveIdentity(IdentityKeyPair.generate().identityKey, for: writing, context: E2EEReceivingTransaction(base: transaction))
        }

        XCTAssertEqual(afterSending, [])
        let changes = try alerts.unread(of: bob)
        XCTAssertEqual(changes.map(\.kind), [.deviceAdded])
        XCTAssertEqual(changes.first?.deviceId, 3)
    }

    func test_devicesAreKnown_vaultEnrolledForAnotherAccount_isFalse() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        _ = try await E2EETestPeer.enroll(bob, on: server)
        try await deliver("bonjour", from: phone, to: bob, on: server, id: "m1")

        XCTAssertTrue(try E2EEPeerSecurityAlerts(vault: phone.vault, owner: alice).devicesAreKnown(of: bob.uppercased()))
        XCTAssertFalse(try E2EEPeerSecurityAlerts(vault: phone.vault, owner: carol).devicesAreKnown(of: bob))
    }

    // MARK: - Les contacts d'avant le suivi des appareils

    func test_adoptExistingContacts_contactWithAKeyAlreadyInTheVault_isKnown_once() throws {
        let vault = try E2EEGRDBRecordVault(writer: DatabaseQueue(), sealingKey: SymmetricKey(size: .bits256))
        let store = MeeshySignalProtocolStore(identity: .generate(), ownUserId: alice)
        let alerts = E2EEPeerSecurityAlerts(vault: vault)
        let bobPhone = try ProtocolAddress(name: bob, deviceId: 1)
        let ownMac = try ProtocolAddress(name: alice, deviceId: 2)
        let carolPhone = try ProtocolAddress(name: carol, deviceId: 1)
        try vault.write { transaction in
            _ = try store.saveIdentity(IdentityKeyPair.generate().identityKey, for: bobPhone, context: transaction)
            _ = try store.saveIdentity(IdentityKeyPair.generate().identityKey, for: ownMac, context: transaction)
        }

        let first = try vault.write { transaction in try E2EEPeerIdentityRecords.adoptExistingContacts(ownUserId: alice, in: transaction) }
        try vault.write { transaction in _ = try store.saveIdentity(IdentityKeyPair.generate().identityKey, for: carolPhone, context: transaction) }
        let second = try vault.write { transaction in try E2EEPeerIdentityRecords.adoptExistingContacts(ownUserId: alice, in: transaction) }

        XCTAssertTrue(first)
        XCTAssertFalse(second, "une seule fois par coffre")
        XCTAssertTrue(try alerts.devicesAreKnown(of: bob))
        XCTAssertFalse(try alerts.devicesAreKnown(of: alice), "mes appareils ne sont pas des contacts")
        XCTAssertFalse(try alerts.devicesAreKnown(of: carol), "un contact appris après la reprise suit la règle ordinaire")
        XCTAssertEqual(try alerts.unread(of: bob), [], "la reprise ne fabrique aucune alerte")
    }

    /// La reprise pose les DEUX états : un appareil de plus chez un contact de
    /// longue date se dit, qu'il arrive par l'annuaire ou qu'il m'écrive.
    func test_adoptExistingContacts_thenANewDeviceOfAnOldContact_isSaidOnBothPaths() throws {
        let vault = try E2EEGRDBRecordVault(writer: DatabaseQueue(), sealingKey: SymmetricKey(size: .bits256))
        let store = MeeshySignalProtocolStore(identity: .generate(), ownUserId: alice)
        let bobPhone = try ProtocolAddress(name: bob, deviceId: 1)
        let served = try ProtocolAddress(name: bob, deviceId: 2)
        let writing = try ProtocolAddress(name: bob, deviceId: 3)
        try vault.write { transaction in _ = try store.saveIdentity(IdentityKeyPair.generate().identityKey, for: bobPhone, context: transaction) }
        try vault.write { transaction in _ = try E2EEPeerIdentityRecords.adoptExistingContacts(ownUserId: alice, in: transaction) }

        try vault.write { transaction in
            _ = try store.saveIdentity(IdentityKeyPair.generate().identityKey, for: served, context: transaction)
            _ = try store.saveIdentity(IdentityKeyPair.generate().identityKey, for: writing, context: E2EEReceivingTransaction(base: transaction))
        }

        let changes = try E2EEPeerSecurityAlerts(vault: vault).unread(of: bob)
        XCTAssertEqual(changes.map(\.kind), [.deviceAdded, .deviceAdded])
        XCTAssertEqual(Set(changes.map(\.deviceId)), [2, 3])
    }

    // MARK: - La casse de l'identifiant ne cache pas un remplacement

    func test_saveIdentity_anotherKeyUnderTheSameAccountInAnotherCase_isAReplacedKey() throws {
        let vault = try E2EEGRDBRecordVault(writer: DatabaseQueue(), sealingKey: SymmetricKey(size: .bits256))
        let store = MeeshySignalProtocolStore(identity: .generate(), ownUserId: alice)
        let known = try ProtocolAddress(name: bob, deviceId: 1)
        let shouted = try ProtocolAddress(name: bob.uppercased(), deviceId: 1)
        let otherDevice = try ProtocolAddress(name: bob.uppercased(), deviceId: 2)
        let first = IdentityKeyPair.generate().identityKey
        let second = IdentityKeyPair.generate().identityKey

        let outcomes = try vault.write { transaction in
            [
                try store.saveIdentity(first, for: known, context: transaction),
                try store.saveIdentity(first, for: shouted, context: transaction),
                try store.saveIdentity(first, for: otherDevice, context: transaction),
            ]
        }
        let afterTheSameKey = try E2EEPeerSecurityAlerts(vault: vault).unread(of: bob)
        let replaced = try vault.write { transaction in try store.saveIdentity(second, for: shouted, context: transaction) }

        XCTAssertEqual(outcomes, [.newOrUnchanged, .newOrUnchanged, .newOrUnchanged])
        XCTAssertEqual(afterTheSameKey, [], "la même clé sous une autre casse n'est pas un changement, un autre numéro n'est pas le même appareil")
        XCTAssertEqual(replaced, .replacedExisting)
        let changes = try E2EEPeerSecurityAlerts(vault: vault).unread(of: bob)
        XCTAssertEqual(changes.map(\.kind), [.keyReplaced])
        XCTAssertEqual(changes.first?.deviceId, 1)
    }

    /// Le serveur compromis sert l'enveloppe sous `BOB.1` au lieu de `bob.1`,
    /// signée d'une autre identité : sans la recherche sans casse, elle entrait
    /// comme un premier contact.
    func test_open_preKeyForgedUnderTheUppercasedAccount_leavesAKeyReplacedTrace() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        let honest = try await E2EETestPeer.enroll(bob, on: server)
        try await deliver("c'est Bob", from: honest, to: alice, on: server, id: "m1")
        _ = phone.opener.open(try lastEnvelope(to: phone, on: server))
        let impostor = try await E2EETestPeer.enroll(bob.uppercased(), on: server)
        XCTAssertEqual(impostor.device.deviceId, honest.device.deviceId, "le faux compte occupe le même numéro d'appareil")

        try await deliver("toujours moi", from: impostor, to: alice, on: server, id: "m2")
        _ = phone.opener.open(try lastEnvelope(to: phone, on: server))

        let changes = try unread(of: bob, on: phone)
        XCTAssertEqual(changes.map(\.kind), [.keyReplaced])
        XCTAssertEqual(changes.first?.deviceId, honest.device.deviceId)
    }

    // MARK: - Une trace non lue ne s'écrase pas d'un ajout

    func test_note_deviceAddedOverAnUnreadTrace_keepsTheUnreadTrace() throws {
        let vault = try E2EEGRDBRecordVault(writer: DatabaseQueue(), sealingKey: SymmetricKey(size: .bits256))
        let instant = Date(timeIntervalSince1970: 1_800_000_000)
        try vault.write { transaction in
            try E2EEPeerIdentityRecords.note(.keyReplaced, userId: bob, deviceId: 2, at: instant, in: transaction)
        }
        let before = try E2EEPeerSecurityAlerts(vault: vault).unread(of: bob)

        try vault.write { transaction in
            try E2EEPeerIdentityRecords.note(.deviceAdded, userId: bob, deviceId: 2, at: instant.addingTimeInterval(60), in: transaction)
        }

        XCTAssertEqual(try E2EEPeerSecurityAlerts(vault: vault).unread(of: bob), before)
        XCTAssertEqual(before.map(\.kind), [.keyReplaced])
    }

    func test_seal_myOwnSecondDevice_leavesNoContactTrace() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        _ = try await E2EETestPeer.enroll(bob, on: server)
        try await deliver("bonjour", from: phone, to: bob, on: server, id: "m1")
        let mac = try await E2EETestPeer.enroll(alice, on: server)
        try phone.approve(mac)

        try await deliver("depuis mes deux appareils", from: phone, to: bob, on: server, id: "m2")

        XCTAssertEqual(try unread(of: alice, on: phone), [], "mes appareils passent par l'épingle, pas par l'alerte")
        XCTAssertEqual(try unread(of: bob, on: phone), [])
    }

    func test_saveIdentity_addedDeviceWhoseKeyIsThenReplaced_saysTheKeyChanged() throws {
        let vault = try E2EEGRDBRecordVault(writer: DatabaseQueue(), sealingKey: SymmetricKey(size: .bits256))
        let store = MeeshySignalProtocolStore(identity: .generate(), ownUserId: alice)
        let cipher = E2EESessionCipher(
            local: E2EEDeviceAddress(userId: alice, deviceId: 1), store: store, vault: vault,
            lock: E2EEProcessLock(path: E2EETestDevice.temporaryPath("lock")), knownPeers: E2EEInMemoryKnownPeers()
        )
        let first = try ProtocolAddress(name: bob, deviceId: 1)
        let second = try ProtocolAddress(name: bob, deviceId: 2)
        _ = try vault.write { transaction in try store.saveIdentity(IdentityKeyPair.generate().identityKey, for: first, context: transaction) }
        try cipher.rememberDevicesAsKnown(of: bob)

        _ = try vault.write { transaction in try store.saveIdentity(IdentityKeyPair.generate().identityKey, for: second, context: transaction) }
        let afterAdding = try E2EEPeerSecurityAlerts(vault: vault).unread(of: bob)
        _ = try vault.write { transaction in try store.saveIdentity(IdentityKeyPair.generate().identityKey, for: second, context: transaction) }
        let afterReplacing = try E2EEPeerSecurityAlerts(vault: vault).unread(of: bob)

        XCTAssertEqual(afterAdding.map(\.kind), [.deviceAdded])
        XCTAssertEqual(afterReplacing.map(\.kind), [.keyReplaced], "une trace par appareil : la plus récente, sous un autre identifiant")
        XCTAssertNotEqual(afterAdding.first?.id, afterReplacing.first?.id)
    }
}
