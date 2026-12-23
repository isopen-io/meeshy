import CryptoKit
import Foundation
import GRDB
import XCTest
@_spi(Testing) @testable import MeeshyE2EE
@testable import MeeshySDK

/// #20181 — un serveur qui CACHE les appareils d'un contact déjà connu chiffré
/// n'obtient jamais le clair : l'envoi est refusé sous sa propre raison, même
/// après que ce serveur a fait vider le coffre.
final class E2EEKnownPeersTests: XCTestCase {
    private let alice = String(repeating: "a1", count: 12)
    private let bob = String(repeating: "b2", count: 12)
    private let carol = String(repeating: "c3", count: 12)

    private func hide(_ userId: String, on server: FakeE2EEServer) {
        for device in server.activeDevices(of: userId) { server.revoke(userId: userId, deviceId: device.deviceId) }
    }

    private func refusal(from peer: E2EETestPeer, to userId: String) async -> E2EESealError? {
        do {
            _ = try await peer.sealer.seal(peer.content("secret"), to: userId)
            return nil
        } catch {
            return error as? E2EESealError
        }
    }

    func test_seal_aPeerWrittenTo_thenHidden_isRefused_neverWithoutDevice() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        _ = try await E2EETestPeer.enroll(bob, on: server)
        _ = try await phone.sealer.seal(phone.content("un"), to: bob)

        hide(bob, on: server)

        let error = await refusal(from: phone, to: bob)
        XCTAssertEqual(error, .recipientDevicesUnreachable(userId: bob, listed: false))
    }

    /// Le coffre vidé est relu par une installation NEUVE sur le même registre :
    /// c'est ce que laisse `E2EE_IDENTITY_REVOKED`.
    func test_seal_afterReset_aPeerWrittenTo_thenHidden_isStillRefused() async throws {
        let server = FakeE2EEServer()
        let registry = E2EEInMemoryKnownPeers()
        let before = try await E2EETestPeer.enroll(alice, on: server, session: "s1", knownPeers: registry)
        _ = try await E2EETestPeer.enroll(bob, on: server)
        _ = try await before.sealer.seal(before.content("un"), to: bob)

        try before.registrar.reset()
        XCTAssertTrue(try before.vault.read { try $0.keys(of: .session) }.isEmpty)
        hide(bob, on: server)
        let after = try await E2EETestPeer.enroll(alice, on: server, session: "s2", knownPeers: registry)

        let error = await refusal(from: after, to: bob)
        XCTAssertEqual(error, .recipientDevicesUnreachable(userId: bob, listed: false))
    }

    func test_seal_aPeerWhoOnlyWroteToMe_isKnown() async throws {
        let server = FakeE2EEServer()
        let registry = E2EEInMemoryKnownPeers()
        let phone = try await E2EETestPeer.enroll(alice, on: server, knownPeers: registry)
        let sender = try await E2EETestPeer.enroll(bob, on: server)
        let sealed = try await sender.sealer.seal(sender.content("bonjour"), to: alice)
        try server.relay(sealed, from: bob, conversationId: "conv1", participants: [alice, bob], messageId: "m1")
        _ = try await phone.opener.catchUp()

        XCTAssertTrue(registry.knows(bob, for: alice))
        hide(bob, on: server)
        let error = await refusal(from: phone, to: bob)
        XCTAssertEqual(error, .recipientDevicesUnreachable(userId: bob, listed: false))
    }

    /// Une installation d'avant le registre : ce que le coffre sait y entre au
    /// moment où on l'efface, jamais mon propre compte.
    func test_reset_carriesTheVaultsPeersIntoTheRegistry() async throws {
        let server = FakeE2EEServer()
        let phone = try await E2EETestPeer.enroll(alice, on: server)
        _ = try await E2EETestPeer.enroll(bob, on: server)
        _ = try await phone.sealer.seal(phone.content("un"), to: bob)
        let registry = E2EEInMemoryKnownPeers()
        let updated = E2EEDeviceRegistrar(
            identities: E2EEIdentityVault(secrets: E2EEInMemorySecretStore()), vault: phone.vault, lock: phone.lock,
            directory: phone.directory, knownPeers: registry, platform: .ios, label: "iPhone"
        )

        try updated.reset()

        XCTAssertTrue(registry.knows(bob, for: alice))
        XCTAssertFalse(registry.knows(alice, for: alice))
        XCTAssertFalse(registry.knows(bob, for: carol), "le registre d'un compte ne dit rien à un autre")
    }

    func test_seal_aPeerNeverSeenEncrypted_keepsItsOwnReason() async throws {
        let phone = try await E2EETestPeer.enroll(alice, on: FakeE2EEServer())

        let error = await refusal(from: phone, to: bob)
        XCTAssertEqual(error, .recipientHasNoDevice(userId: bob))
    }

    func test_defaultsRegistry_survivesARestart_perAccount_inAnyCase() throws {
        let suite = "e2ee.knownPeers.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        E2EEKnownPeersDefaults(defaults: defaults).remember(bob, for: alice)

        let reopened = E2EEKnownPeersDefaults(defaults: defaults)
        XCTAssertTrue(reopened.knows(bob.uppercased(), for: alice.uppercased()))
        XCTAssertFalse(reopened.knows(bob, for: carol))
        XCTAssertFalse(reopened.knows(carol, for: alice))
    }
}
