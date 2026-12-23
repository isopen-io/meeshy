import CryptoKit
import Foundation
import GRDB
import LibSignalClient
@_spi(Testing) @testable import MeeshyE2EE
@testable import MeeshySDK

/// Une installation complète branchée sur la fausse passerelle : enrôlée par
/// le VRAI `E2EEDeviceRegistrar`, puis armée du vrai scelleur et du vrai
/// ouvreur sur ses stores persistants scellés.
struct E2EETestPeer {
    let userId: String
    let enrolled: E2EEEnrolledDevice
    let vault: E2EEGRDBRecordVault
    let directory: FakeE2EEDirectoryClient
    let approvals: E2EEOwnDeviceApprovals
    let plaintexts: E2EEPlaintextVault
    let signals: E2EESignalInbox
    let cipher: E2EESessionCipher
    let sealer: E2EEMessageSealer
    let opener: E2EEEnvelopeOpener
    let store: MeeshySignalProtocolStore
    let lock: E2EEProcessLock
    let registrar: E2EEDeviceRegistrar
    /// Le registre durable des contacts connus chiffrés (#20181), hors du coffre.
    let knownPeers: any E2EEKnownPeersProviding
    /// Les Sender Keys de position en direct de CETTE installation, sur ses stores (#24660).
    let senderKeys: E2EELiveLocationSenderKeys

    var device: E2EELocalDevice { enrolled.device }

    static func enroll(
        _ userId: String,
        on server: FakeE2EEServer,
        session: String = UUID().uuidString,
        databasePath: String? = nil,
        capabilities: [String] = [],
        knownPeers: any E2EEKnownPeersProviding = E2EEInMemoryKnownPeers(),
        liveLocation ledger: (any LiveLocationKeyLedgerProviding)? = nil,
        onLiveLocation: @escaping @Sendable (E2EELiveLocationPairwiseReception) -> Void = { _ in }
    ) async throws -> E2EETestPeer {
        let writer: any DatabaseWriter = try databasePath.map { try DatabaseQueue(path: $0) } ?? DatabaseQueue()
        let vault = try E2EEGRDBRecordVault(writer: writer, sealingKey: SymmetricKey(size: .bits256))
        let lock = E2EEProcessLock(path: E2EETestDevice.temporaryPath("lock"))
        let directory = server.client(userId: userId, sessionId: session)
        let registrar = E2EEDeviceRegistrar(
            identities: E2EEIdentityVault(secrets: E2EEInMemorySecretStore()), vault: vault, lock: lock,
            directory: directory, knownPeers: knownPeers, platform: .ios, label: "iPhone", capabilities: capabilities
        )
        let enrolled = try await registrar.ensureEnrolled(userId: userId)
        let store = MeeshySignalProtocolStore(identity: enrolled.identity, ownUserId: enrolled.device.userId)
        let cipher = E2EESessionCipher(local: enrolled.device.address, store: store, vault: vault, lock: lock, knownPeers: knownPeers)
        let approvals = E2EEOwnDeviceApprovals(vault: vault)
        let plaintexts = E2EEPlaintextVault(vault: vault)
        let signals = E2EESignalInbox(vault: vault)
        let senderKeys = E2EELiveLocationSenderKeys(local: enrolled.device.address, store: store, vault: vault, lock: lock)
        let receiver = ledger.map { E2EELiveLocationPairwiseReceiver(ledger: $0, senderKeys: senderKeys, onReception: onLiveLocation) }
        return E2EETestPeer(
            userId: userId, enrolled: enrolled, vault: vault, directory: directory, approvals: approvals,
            plaintexts: plaintexts, signals: signals, cipher: cipher,
            sealer: E2EEMessageSealer(local: enrolled.device, cipher: cipher, directory: directory, approvals: approvals),
            opener: E2EEEnvelopeOpener(
                local: enrolled.device, cipher: cipher, plaintexts: plaintexts, directory: directory, approvals: approvals,
                signals: signals, liveLocation: receiver
            ),
            store: store, lock: lock, registrar: registrar, knownPeers: knownPeers, senderKeys: senderKeys
        )
    }

    var identityKey: Data { enrolled.identity.keyPair.identityKey.serialize() }

    func approve(_ other: E2EETestPeer) throws {
        try approvals.approve(deviceId: other.device.deviceId, identityKey: other.identityKey)
    }

    func content(_ text: String, in conversationId: String = "conv1", clientMessageId: String = "cid_1") -> E2EEContent {
        E2EEContent(text: text, language: "fr", replyTo: nil, conversationId: conversationId, clientMessageId: clientMessageId, sentAt: Date())
    }
}
