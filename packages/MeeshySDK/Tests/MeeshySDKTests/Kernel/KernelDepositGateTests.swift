import CryptoKit
import Foundation
import Testing
@testable import MeeshySDK
import MeeshyE2EE

/// Quand un lot s'ajoute-t-il sans code ? Un témoin par condition : la même demande, une seule chose de changée.
struct KernelDepositGateTests {
    private static let image = KernelDepositStage.box.generateKeyPair().publicKey
    private static let kept = KernelDepositStage.box.generateKeyPair().publicKey
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func pin(requiresCode: Bool = false) throws -> KernelDepositPin {
        var pin = try pinning(Self.image)
        pin.pin(Self.kept.base64URLEncodedKernel(), of: "KEPT", in: try KernelDepositStage.vault())
        if requiresCode { pin.harden() }
        return pin
    }

    private func pinning(_ image: Data, epoch: Int = 1) throws -> KernelDepositPin {
        var pin = KernelDepositPin()
        pin.pin(image.base64URLEncodedKernel(), of: "IMAGE", in: try KernelDepositStage.vault(epoch: epoch))
        return pin
    }

    private func stored(vaultId: String, key: String) throws -> KernelDepositPin {
        try JSONDecoder().decode(KernelDepositPin.self, from: Data(#"{"vaultId":"\#(vaultId)","epoch":1,"keys":{"IMAGE":"\#(key)"}}"#.utf8))
    }

    private func status(state: String = "ACTIVE", ready: Bool = true, vaultId: String = KernelDepositStage.vaultId, epoch: Int = 1,
                        lockedUntil: String? = nil, available: Bool = true, requiresCode: Bool = false, image: Data = Self.image,
                        saysDeposit: Bool = true) throws -> KernelStatus {
        let key = { (folder: String, raw: Data) in
            #"{"folder":"\#(folder)","keyId":"\#(KernelCrypto.depositKeyId(of: raw))","publicKey":"\#(raw.base64URLEncodedKernel())"}"#
        }
        let deposit = """
        ,"deposit":{"available":\(available),"requiresCode":\(requiresCode),"settingVersion":0,"keys":[],
         "folders":[\(key("IMAGE", image)),\(key("KEPT", Self.kept))],"unconverted":0}
        """
        let paused = lockedUntil.map { #","lockedUntil":"\#($0)""# } ?? ""
        return try KernelDepositStage.decoded(KernelStatus.self, """
        {"state":"\(state)","ready":\(ready),"vaultId":"\(vaultId)","epoch":\(epoch)\(paused)\(saysDeposit ? deposit : "")}
        """)
    }

    private func decide(_ status: KernelStatus?, pin: KernelDepositPin?, folders: Set<String> = ["IMAGE"],
                        started: [KernelDepositProvenance] = []) -> KernelDepositGate.Decision {
        KernelDepositGate.decide(folders: folders, started: started, status: status, pin: pin, now: now)
    }

    @Test func aVaultOpenedHere_takesTheLotWithoutTheCode() throws {
        #expect(try decide(status(), pin: pin()) == .deposit(pin()))
        #expect(try decide(status(), pin: pin(), folders: ["IMAGE", "KEPT"]) == .deposit(pin()))
        #expect(try decide(status(lockedUntil: "2020-01-01T00:00:00.000Z"), pin: pin()) == .deposit(pin()))
    }

    @Test func theSetting_asksForTheCode_whereverItIsKnown() throws {
        #expect(try decide(status(), pin: pin(requiresCode: true)) == .code(.codeRequired))
        #expect(try decide(status(requiresCode: true), pin: pin()) == .code(.codeRequired))
        #expect(try decide(nil, pin: pin(requiresCode: true)) == .code(.codeRequired))
    }

    @Test func aFolderNeverProvenHere_asksForTheCode_forTheWholeLot() throws {
        #expect(try decide(status(), pin: pin(), folders: ["IMAGE", "VIDEO"]) == .code(.neverOpenedHere))
        #expect(try decide(status(), pin: nil) == .code(.neverOpenedHere))
        #expect(try decide(status(), pin: pin(), folders: []) == .code(.neverOpenedHere))
        var erased = try pin()
        erased.forgetKeys()
        #expect(try decide(status(), pin: erased) == .code(.neverOpenedHere))
    }

    /// Seule cette réponse-là se lève par une lecture : la porte n'appelle la passerelle que pour elle.
    @Test func withoutAnyStatus_theReadingIsWhatIsMissing() throws {
        #expect(try decide(nil, pin: pin()) == .code(.statusUnknown))
    }

    @Test func aVaultThatCannotTakeAnything_asksForTheCode() throws {
        #expect(try decide(status(state: "DESTROYED"), pin: pin()) == .code(.vaultNotReady))
        #expect(try decide(status(state: "NONE"), pin: pin()) == .code(.vaultNotReady))
        #expect(try decide(status(ready: false), pin: pin()) == .code(.vaultNotReady))
        #expect(try decide(status(lockedUntil: "2099-01-01T00:00:00.000Z"), pin: pin()) == .code(.vaultNotReady))
    }

    @Test func aGatewayThatDoesNotServeIt_asksForTheCode() throws {
        #expect(try decide(status(saysDeposit: false), pin: pin()) == .code(.unavailable))
        #expect(try decide(status(available: false), pin: pin()) == .code(.unavailable))
    }

    /// La clé du statut ne fait que se comparer à l'épinglée : une clé substituée ferme la porte, elle ne scelle rien.
    @Test func anotherVault_orAnotherKey_asksForTheCode() throws {
        #expect(try decide(status(vaultId: "fedcba9876543210fedcba98"), pin: pin()) == .code(.notThePinnedOne))
        #expect(try decide(status(epoch: 2), pin: pin()) == .code(.notThePinnedOne))
        #expect(try decide(status(image: KernelDepositStage.box.generateKeyPair().publicKey), pin: pin()) == .code(.notThePinnedOne))
        #expect(try decide(status(image: KernelDepositStage.box.generateKeyPair().publicKey), pin: pin(), folders: ["KEPT"]) == .deposit(pin()))
        #expect(try decide(status(), pin: stored(vaultId: KernelDepositStage.vaultId, key: "%")) == .code(.notThePinnedOne))
    }

    /// Un élément commencé avec le code le garde, même quand tout permettrait de s'en passer.
    @Test func whatStartedWithTheCode_endsWithIt() throws {
        #expect(try decide(status(), pin: pin(), started: [.none, .session]) == .code(.startedWithCode))
        let seal = try pin().seal(KernelCrypto.randomKey(), clientItemId: "c", folder: "IMAGE", box: KernelDepositStage.box)
        #expect(try decide(status(), pin: pin(), started: [.none, .deposit(seal)]) == .deposit(pin()))
    }

    // MARK: - Le sceau d'un élément

    @Test func theSeal_isForThePinnedKey_andOpensOnlyThere() throws {
        let pair = KernelDepositStage.box.generateKeyPair()
        let pin = try pinning(pair.publicKey)
        let dek = KernelCrypto.randomKey()
        let seal = try KernelDepositOrigin().seal(dek, clientItemId: "c", folder: "IMAGE", under: pin, box: KernelDepositStage.box)
        #expect(seal.value.count == 108)
        #expect(seal.keyId == KernelCrypto.depositKeyId(of: pair.publicKey))
        let aad = try KernelCrypto.depositSealAAD(KernelDepositStage.vault(), folder: "IMAGE", clientItemId: "c", keyId: seal.keyId)
        #expect(try KernelDepositStage.box.open(KernelCrypto.decode(seal.value), with: pair.privateKey, aad: aad) == dek)
        for other in [try KernelDepositStage.vault(epoch: 2), try KernelDepositStage.vault(id: "fedcba9876543210fedcba98")] {
            let wrong = try KernelCrypto.depositSealAAD(other, folder: "IMAGE", clientItemId: "c", keyId: seal.keyId)
            #expect(throws: (any Error).self) { try KernelDepositStage.box.open(KernelCrypto.decode(seal.value), with: pair.privateKey, aad: wrong) }
        }
    }

    @Test func aRetry_carriesTheSameSeal_andANewVaultGetsItsOwn() throws {
        let origin = KernelDepositOrigin(), dek = KernelCrypto.randomKey()
        let first = try origin.seal(dek, clientItemId: "c", folder: "IMAGE", under: pin(), box: KernelDepositStage.box)
        #expect(try origin.seal(dek, clientItemId: "c", folder: "IMAGE", under: pin(), box: KernelDepositStage.box) == first)
        #expect(origin.provenance == .deposit(first))
        let second = try origin.seal(dek, clientItemId: "c", folder: "IMAGE", under: pinning(Self.image, epoch: 2), box: KernelDepositStage.box)
        #expect(second.epoch == 2 && second.value != first.value)
    }

    @Test func nothingIsSealed_afterTheCode_orWithoutAVault() throws {
        let origin = KernelDepositOrigin()
        origin.startsWithCode()
        #expect(throws: KernelDepositOrigin.StartedWithCode.self) {
            try origin.seal(KernelCrypto.randomKey(), clientItemId: "c", folder: "IMAGE", under: pin(), box: KernelDepositStage.box)
        }
        #expect(origin.provenance == .session)
        for pin in [KernelDepositPin(), try stored(vaultId: "", key: Self.image.base64URLEncodedKernel())] {
            let fresh = KernelDepositOrigin()
            #expect(throws: (any Error).self) {
                try fresh.seal(KernelCrypto.randomKey(), clientItemId: "c", folder: "IMAGE", under: pin, box: KernelDepositStage.box)
            }
            #expect(fresh.provenance == .none)
        }
    }
}
