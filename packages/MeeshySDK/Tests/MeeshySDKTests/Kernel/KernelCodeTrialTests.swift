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
        .separate(.messages, key: KernelCrypto.randomKey(), masterKey: KernelCrypto.randomKey()),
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

    // MARK: - Aucune clé remplacée sans avoir été rouverte (#26438)

    private static let masterKey = KernelCrypto.randomKey()

    private static func wrapped(_ key: SymmetricKey, _ category: KernelCategory) throws -> KernelService.WrappedCategory {
        .init(category: category, wrappedKey: try KernelCrypto.wrapCategoryKey(key, with: masterKey, category: category.rawValue))
    }

    private static func received(_ categories: [KernelService.WrappedCategory]?) -> KernelCodeTrial {
        KernelCodeTrial(wrappedKey: "", loginResponse: "", trialToken: "t", categories: categories)
    }

    @Test func everyFolderKeyReceived_opensBeforeACreationEnds() throws {
        let keys: [KernelCategory: SymmetricKey] = [.image: KernelCrypto.randomKey(), .audio: KernelCrypto.randomKey()]
        let sent = try keys.map { try Self.wrapped($0.value, $0.key) }
        try Self.received(sent).proveFolders(keys, masterKey: Self.masterKey)

        let swapped = try [Self.wrapped(KernelCrypto.randomKey(), .image), Self.wrapped(try #require(keys[.audio]), .audio)]
        #expect(throws: KernelCodeNotProven()) { try Self.received(swapped).proveFolders(keys, masterKey: Self.masterKey) }
        #expect(throws: KernelCodeNotProven()) { try Self.received([sent[0]]).proveFolders(keys, masterKey: Self.masterKey) }
        #expect(throws: KernelCodeNotProven()) { try Self.received(nil).proveFolders(keys, masterKey: Self.masterKey) }
    }

    @Test func aReturnedFolderKey_opensWithTheMasterKeyAlone() throws {
        let key = KernelCrypto.randomKey()
        let trial = Self.trial(try Self.wrapped(key, .image).wrappedKey)
        #expect(try trial.proveReturned(.image, key: key, masterKey: Self.masterKey) == KernelCodeProof(trialToken: "t", finishLoginRequest: ""))
        #expect(throws: KernelCodeNotProven()) { try trial.proveReturned(.image, key: KernelCrypto.randomKey(), masterKey: Self.masterKey) }
        #expect(throws: KernelCodeNotProven()) { try trial.proveReturned(.audio, key: key, masterKey: Self.masterKey) }
    }
}
