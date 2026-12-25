import CryptoKit
import Foundation
import Testing
@testable import MeeshySDK

/// #26067 — un code ne se pose qu'après avoir ouvert la clé telle que la passerelle l'a reçue.
struct KernelCodeTrialTests {

    private struct Opaque: KernelOpaqueClient {
        let known: String
        let exportKey: Data
        func startRegistration(code: String) async throws -> (state: String, request: String) { ("", "") }
        func finishRegistration(code: String, state: String, response: String) async throws -> (record: String, exportKey: String) { ("", "") }
        func startLogin(code: String) async throws -> (state: String, request: String) { ("", "") }
        func finishLogin(code: String, state: String, response: String) async throws -> (finishRequest: String, exportKey: String)? {
            code == known ? ("finish", exportKey.base64URLEncodedKernel()) : nil
        }
    }

    private static let exportKey = Data(repeating: 7, count: 64)
    private static let opaque = Opaque(known: "111222", exportKey: exportKey)
    private static let doors: [KernelCodeDoor] = [
        .vault(masterKey: KernelCrypto.randomKey()),
        .category(.image, key: KernelCrypto.randomKey(), masterKey: KernelCrypto.randomKey()),
    ]

    private static func trial(_ wrapped: String) -> KernelCodeTrial {
        KernelCodeTrial(wrappedKey: wrapped, loginResponse: "r", trialToken: "t")
    }

    @Test(arguments: doors.indices) func theKeyTheGatewayReceived_opensOnce(_ index: Int) async throws {
        let door = Self.doors[index]
        let proof = try await Self.trial(door.wrap(exportKey: Self.exportKey)).prove(door, code: "111222", state: "s", with: Self.opaque)
        #expect(proof == KernelCodeProof(trialToken: "t", finishLoginRequest: "finish"))
    }

    @Test(arguments: doors.indices) func oneAlteredBit_isNeverProven(_ index: Int) async throws {
        let door = Self.doors[index]
        var bytes = try #require(Data(base64URLKernel: door.wrap(exportKey: Self.exportKey)))
        bytes[20] ^= 1
        let altered = Self.trial(bytes.base64URLEncodedKernel())
        await #expect(throws: KernelCodeNotProven()) {
            try await altered.prove(door, code: "111222", state: "s", with: Self.opaque)
        }
    }

    @Test func aCodeThatDoesNotOpen_isNeverProven() async throws {
        let door = Self.doors[0]
        let trial = Self.trial(try door.wrap(exportKey: Self.exportKey))
        await #expect(throws: KernelCodeNotProven()) {
            try await trial.prove(door, code: "999999", state: "s", with: Self.opaque)
        }
    }

    /// Une clé intacte qui en ouvre une AUTRE que celle du coffre ne prouve rien non plus.
    @Test func anotherKey_isNeverProven() async throws {
        let trial = Self.trial(try Self.doors[0].wrap(exportKey: Self.exportKey))
        let other = KernelCodeDoor.vault(masterKey: KernelCrypto.randomKey())
        await #expect(throws: KernelCodeNotProven()) {
            try await trial.prove(other, code: "111222", state: "s", with: Self.opaque)
        }
    }
}
