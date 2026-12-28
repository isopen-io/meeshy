import CryptoKit
import Foundation
import Testing
@testable import MeeshySDK

/// « Demander le code à chaque ajout » : le serveur peut l'imposer sur parole, jamais en dispenser (conception § 7).
struct KernelDepositSettingTests {

    private let masterKey = KernelCrypto.randomKey()

    private func seal(_ mode: KernelDepositSetting.Mode, version: Int, epoch: Int = 1, under key: SymmetricKey? = nil) throws -> String {
        let setting = try KernelDepositSetting(vault: KernelDepositStage.vault(epoch: epoch), version: version, mode: mode)
        return try KernelCrypto.sealDepositSetting(setting, masterKey: key ?? masterKey)
    }

    private func served(_ seal: String?, requiresCode: Bool = false, version: Int = 0) -> KernelDepositSettingReply {
        KernelDepositSettingReply(requiresCode: requiresCode, settingSeal: seal, settingVersion: version)
    }

    private func verdict(_ served: KernelDepositSettingReply, memory: KernelDepositPin.Setting? = nil, epoch: Int = 1) throws -> KernelDepositSettingVerdict {
        KernelDepositSettingRule.atOpening(served, vault: try KernelDepositStage.vault(epoch: epoch), memory: memory, masterKey: masterKey)
    }

    @Test func aSettingNeverTouched_allowsAddingWithoutTheCode() throws {
        let untouched = try verdict(served(nil))
        #expect(!untouched.requiresCode)
        #expect(untouched.trustsTheVault)
    }

    @Test func theServedSeal_isRemembered() throws {
        let required = try seal(.codeRequired, version: 1)
        #expect(try verdict(served(required, requiresCode: true, version: 1)).memory
                == KernelDepositPin.Setting(seal: required, requiresCode: true, version: 1))
        let relaxed = try seal(.allowed, version: 2)
        let after = try verdict(served(relaxed, version: 2), memory: .init(seal: required, requiresCode: true, version: 1))
        #expect(after.memory == KernelDepositPin.Setting(seal: relaxed, requiresCode: false, version: 2))
    }

    @Test func aSealThatDoesNotOpen_orNamesAnotherVault_requiresTheCode() throws {
        for forged in ["AAAA", try seal(.allowed, version: 1, under: KernelCrypto.randomKey()), try seal(.allowed, version: 1, epoch: 2)] {
            #expect(try verdict(served(forged, version: 1)).requiresCode)
        }
    }

    /// Le serveur ressert un vieux sceau « autorisé », ou tait le sceau qu'on connaît.
    @Test func theServerCannotGoBackToAnOlderSetting() throws {
        let known = KernelDepositPin.Setting(seal: try seal(.codeRequired, version: 3), requiresCode: true, version: 3)
        #expect(try verdict(served(seal(.allowed, version: 2), version: 2), memory: known).memory == known)
        #expect(try verdict(served(nil), memory: known).memory == known)

        let relaxed = KernelDepositPin.Setting(seal: try seal(.allowed, version: 3), requiresCode: false, version: 3)
        let omitted = try verdict(served(nil), memory: relaxed)
        #expect(omitted.requiresCode)
        #expect(omitted.memory?.seal == relaxed.seal)
    }

    @Test func atTheSameVersion_theStrictestSealWins() throws {
        let required = try seal(.codeRequired, version: 2), allowed = try seal(.allowed, version: 2)
        #expect(try verdict(served(allowed, version: 2), memory: .init(seal: required, requiresCode: true, version: 2)).requiresCode)
        #expect(try verdict(served(required, version: 2), memory: .init(seal: allowed, requiresCode: false, version: 2)).requiresCode)
    }

    /// Un durcissement reçu sans preuve cède au sceau « autorisé » qu'on avait déjà vérifié.
    @Test func aPassingHardening_isRelaxedByTheSealAlreadyKnown() throws {
        let allowed = try seal(.allowed, version: 2)
        let hardened = KernelDepositPin.Setting(seal: allowed, requiresCode: true, version: 2)
        #expect(try !verdict(served(allowed, version: 2), memory: hardened).requiresCode)
    }

    @Test func theServer_mayAlwaysRequireTheCode() throws {
        #expect(try verdict(served(nil, requiresCode: true)).requiresCode)
        #expect(try verdict(served(seal(.allowed, version: 1), requiresCode: true, version: 1)).requiresCode)
    }

    /// Une mémoire durcie sans sceau : seul un sceau vérifié la relâche.
    @Test func aHardeningWithoutAnySeal_waitsForOne() throws {
        let hardened = KernelDepositPin.Setting(seal: nil, requiresCode: true, version: 0)
        #expect(try verdict(served(nil), memory: hardened).requiresCode)
        #expect(try !verdict(served(seal(.allowed, version: 1), version: 1), memory: hardened).requiresCode)
    }

    /// Le même coffre sous une autre époque : le serveur ment, rien ne s'épingle et la mémoire reste.
    @Test func theSameVaultUnderAnotherEpoch_isNotTrusted() throws {
        let known = KernelDepositPin.Setting(seal: try seal(.allowed, version: 3), requiresCode: false, version: 3)
        let moved = try verdict(served(seal(.allowed, version: 4, epoch: 2), version: 4), memory: known, epoch: 2)
        #expect(!moved.trustsTheVault)
        #expect(moved.requiresCode)
        #expect(moved.memory?.seal == known.seal)
    }

    /// Un coffre VRAIMENT recréé a une autre clé maîtresse : l'ancienne mémoire s'efface, le défaut revient.
    @Test func aVaultReallyRecreated_startsOver() throws {
        let old = KernelDepositPin.Setting(seal: try seal(.codeRequired, version: 5, under: KernelCrypto.randomKey()), requiresCode: true, version: 5)
        let fresh = try verdict(served(nil), memory: old, epoch: 2)
        #expect(fresh.memory == nil)
        #expect(fresh.trustsTheVault)
        // Une destruction feinte n'efface donc rien : le sceau d'avant s'ouvre encore sous la même clé maîtresse.
        let feigned = KernelDepositPin.Setting(seal: try seal(.codeRequired, version: 5), requiresCode: true, version: 5)
        #expect(try verdict(served(nil), memory: feigned).requiresCode)
    }

    @Test func aNewSetting_goesAboveEveryVersionKnown() throws {
        let memory = KernelDepositPin.Setting(seal: nil, requiresCode: true, version: 7)
        let status = try KernelDepositStage.decoded(KernelDepositStatus.self, #"{"available":true,"requiresCode":false,"settingVersion":2,"unconverted":0,"folders":[]}"#)
        #expect(KernelDepositSettingRule.nextVersion(memory: memory, status: status) == 8)
        #expect(KernelDepositSettingRule.nextVersion(memory: nil, status: status) == 3)
        #expect(KernelDepositSettingRule.nextVersion(memory: nil, status: nil) == 1)
    }
}
