import CryptoKit
import Foundation
import GRDB
import XCTest
@_spi(Testing) @testable import MeeshyE2EE
@testable import MeeshySDK

/// **L'annonce de `live-location-v1` (#24660, lot 3b-2).** La passerelle ne remet un point qu'aux générations qui
/// l'ont déclarée : un appareil neuf la déclare à l'enrôlement, une installation déjà enrôlée (mise à jour) la publie
/// une fois par `publishKeys`, et une annonce manquée se refait au lancement suivant sans bloquer l'ouverture.
final class E2EELiveLocationCapabilityTests: XCTestCase {
    private let alice = String(repeating: "a1", count: 12)
    private let capability = E2EELiveLocationContract.capability

    private struct Installation {
        let vault: E2EEGRDBRecordVault
        let secrets: E2EEInMemorySecretStore
        let lock: E2EEProcessLock

        func registrar(_ directory: any E2EEDirectoryClientProviding, capabilities: [String]) -> E2EEDeviceRegistrar {
            E2EEDeviceRegistrar(
                identities: E2EEIdentityVault(secrets: secrets), vault: vault, lock: lock,
                directory: directory, knownPeers: E2EEInMemoryKnownPeers(), platform: .ios, label: "iPhone", capabilities: capabilities
            )
        }
    }

    private func installation() throws -> Installation {
        Installation(
            vault: try E2EEGRDBRecordVault(writer: DatabaseQueue(), sealingKey: SymmetricKey(size: .bits256)),
            secrets: E2EEInMemorySecretStore(),
            lock: E2EEProcessLock(path: E2EETestDevice.temporaryPath("lock"))
        )
    }

    private final class RefusingPublish: ForwardingE2EEDirectory {
        override func publishKeys(deviceId: UInt32, _ request: E2EEPublishKeysRequest) async throws -> E2EEPreKeyStock {
            throw URLError(.notConnectedToInternet)
        }
    }

    private func publishes(_ directory: FakeE2EEDirectoryClient) -> Int {
        directory.log.filter { $0 == "publish" }.count
    }

    func test_aNewDevice_declaresTheCapabilityAtEnrollment_once() async throws {
        let server = FakeE2EEServer()
        let phone = try installation()
        let directory = server.client(userId: alice, sessionId: "s1")

        let enrolled = try await phone.registrar(directory, capabilities: [capability, capability]).ensureEnrolled(userId: alice)

        XCTAssertEqual(server.capabilities(of: alice, deviceId: enrolled.device.deviceId), [capability])
        XCTAssertEqual(publishes(directory), 0, "l'enrôlement l'a déjà dite")
    }

    func test_anInstallationEnrolledBeforeTheUpdate_announcesItOnce() async throws {
        let server = FakeE2EEServer()
        let phone = try installation()
        let directory = server.client(userId: alice, sessionId: "s1")
        let enrolled = try await phone.registrar(directory, capabilities: []).ensureEnrolled(userId: alice)
        XCTAssertEqual(server.capabilities(of: alice, deviceId: enrolled.device.deviceId), [])

        _ = try await phone.registrar(directory, capabilities: [capability]).ensureEnrolled(userId: alice)
        let afterUpdate = publishes(directory)
        _ = try await phone.registrar(directory, capabilities: [capability]).ensureEnrolled(userId: alice)

        XCTAssertEqual(server.capabilities(of: alice, deviceId: enrolled.device.deviceId), [capability])
        XCTAssertEqual(publishes(directory), afterUpdate, "annoncée une fois, elle ne se republie pas à chaque lancement")
    }

    func test_aFailedAnnouncement_doesNotBlockTheDevice_andIsRetriedAtTheNextLaunch() async throws {
        let server = FakeE2EEServer()
        let phone = try installation()
        let directory = server.client(userId: alice, sessionId: "s1")
        let enrolled = try await phone.registrar(directory, capabilities: []).ensureEnrolled(userId: alice)

        let kept = try await phone.registrar(RefusingPublish(inner: directory), capabilities: [capability]).ensureEnrolled(userId: alice)
        XCTAssertEqual(kept.device, enrolled.device, "un annuaire injoignable n'empêche pas l'appareil de s'ouvrir")
        XCTAssertEqual(server.capabilities(of: alice, deviceId: enrolled.device.deviceId), [])

        _ = try await phone.registrar(directory, capabilities: [capability]).ensureEnrolled(userId: alice)

        XCTAssertEqual(server.capabilities(of: alice, deviceId: enrolled.device.deviceId), [capability])
    }

    func test_aPublishWithoutCapabilities_sendsNoField() throws {
        let request = E2EEPublishKeysRequest()
        let encoded = String(decoding: try JSONEncoder().encode(request), as: UTF8.self)

        XCTAssertFalse(encoded.contains("capabilities"), "absent : la passerelle garde l'ensemble déclaré (#19155)")
    }
}
