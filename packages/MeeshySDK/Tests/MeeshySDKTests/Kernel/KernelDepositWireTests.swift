import Foundation
import Testing
@testable import MeeshySDK

/// L'ajout sans code sur le FIL : ce que la passerelle sert, ce que l'app lui envoie.
struct KernelDepositWireTests {

    private static let pair = #"{"folder":"IMAGE","keyId":"k","publicKey":"p","sealedPrivateKey":"s"}"#

    @Test func anOldGateway_saysNothingOfDeposits() throws {
        let row = try KernelDepositStage.decoded(KernelItemRow.self, """
        {"id":"i","clientItemId":"c","category":"IMAGE","cipherSize":1,"partCount":1,"encryptedManifest":"m","wrappedDek":"w",
         "createdAt":"2026-12-24T10:00:00.000Z"}
        """)
        #expect(!row.isDeposit)
        #expect(row.wrappedDek == "w")
        let grant = try KernelDepositStage.decoded(KernelSessionGrant.self, """
        {"sessionToken":"t","expiresAt":"2099-01-01T00:00:00.000Z","epoch":1,"target":"VAULT","wrappedMasterKey":"m","categories":[]}
        """)
        #expect(grant.deposit == nil)
        #expect(KernelDepositVault(of: grant) == nil)
    }

    @Test func aDepositStillWaiting_carriesItsSealInsteadOfAnEnvelope() throws {
        let json = """
        {"id":"i","clientItemId":"c","category":"IMAGE","cipherSize":1,"partCount":1,"encryptedManifest":"m","origin":"deposit",
         "depositSeal":"d","depositKeyId":"k","unreadable":false,"createdAt":"2026-12-24T10:00:00.000Z"}
        """
        let item = try KernelDepositStage.decoded(KernelItemRow.self, json)
        let kept = try KernelDepositStage.decoded(KernelKeptRow.self, json)
        #expect(item.isDeposit && item.wrappedDek == nil && item.depositSeal == "d" && item.depositKeyId == "k")
        #expect(kept.isDeposit && kept.wrappedDek == nil && kept.depositSeal == "d" && kept.depositKeyId == "k")
    }

    @Test func anOpening_namesItsVaultOnlyIfItAgreesWithItself() throws {
        let grant = { (vaultId: String, epoch: Int) in
            try KernelDepositStage.decoded(KernelSessionGrant.self, """
            {"sessionToken":"t","expiresAt":"2099-01-01T00:00:00.000Z","epoch":1,"target":"VAULT","wrappedMasterKey":"m","categories":[],
             "deposit":{"vaultId":"\(vaultId)","epoch":\(epoch),"requiresCode":false,"settingSeal":null,"settingVersion":0,"keys":[\(Self.pair)]}}
            """)
        }
        let good = try grant(KernelDepositStage.vaultId, 1)
        #expect(good.deposit?.keys.first?.folder == "IMAGE")
        #expect(try KernelDepositVault(of: good) == KernelDepositStage.vault())
        #expect(KernelDepositVault(of: try grant(KernelDepositStage.vaultId, 2)) == nil)
        #expect(KernelDepositVault(of: try grant("pas-un-coffre", 1)) == nil)
    }

    /// Un nouvel envoi du même élément après un ajout sans code : il est gardé, rien n'est à renvoyer.
    @Test func anItemAddedWithoutTheCode_isKept() {
        #expect(KernelService.isKept("COMMITTED"))
        #expect(KernelService.isKept("DEPOSITED"))
        #expect(!KernelService.isKept("PENDING"))
        #expect(!KernelService.isKept(nil))
    }

    @Test func theSettingBody_matchesTheContract() throws {
        let data = try MeeshyCoders.encoder(.api).encode(
            KernelService.DepositSettingBody(requiresCode: true, settingSeal: "s", version: 4, origin: "o"))
        let json = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(Set(json.keys) == ["requiresCode", "settingSeal", "version", "origin"])
    }

    @Test func aRefusal_saysTheCodeIsRequired_orWhereTheSettingIs() {
        let refusal = { (status: Int, body: String) in
            KernelService().mapError(status: status, body: Data(body.utf8), from: .kernelDepositSetting)
        }
        #expect(refusal(403, #"{"success":false,"error":"x","code":"KERNEL_DEPOSIT_CODE_REQUIRED"}"#) == .depositCodeRequired)
        let conflict = #"{"success":false,"error":"x","code":"KERNEL_DEPOSIT_SETTING_CONFLICT","requiresCode":true,"settingSeal":"s","settingVersion":3}"#
        #expect(refusal(409, conflict)
                == .depositSettingConflict(KernelDepositSettingReply(requiresCode: true, settingSeal: "s", settingVersion: 3)))
    }

    @Test func aDepositRefusal_isNamed_whateverItsStatus() {
        let refusal = { (status: Int, code: String) in
            KernelService().mapError(status: status, body: Data(#"{"success":false,"error":"x","code":"\#(code)"}"#.utf8), from: .kernelDeposits)
        }
        #expect(refusal(403, "KERNEL_DEPOSIT_TOKEN_INVALID") == .depositTokenInvalid)
        #expect(refusal(409, "KERNEL_QUOTA_EXCEEDED") == .quotaExceeded)
        #expect(refusal(409, "KERNEL_KEY_MISMATCH") == .server(status: 409))
        #expect(refusal(429, "RATE_LIMITED") == .server(status: 429))
    }

    @Test func aDepositBody_matchesTheContract() throws {
        let seal = KernelDepositSeal(vaultId: KernelDepositStage.vaultId, epoch: 3, folder: "IMAGE", keyId: "k", value: "s")
        let data = try MeeshyCoders.encoder(.api).encode(KernelDepositRequest(clientItemId: "c", seal: seal, encryptedManifest: "m", plainSize: 5))
        let json = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(Set(json.keys) == ["clientItemId", "folder", "epoch", "keyId", "depositSeal", "encryptedManifest", "cipherSize", "partCount"])
        #expect(json["epoch"] as? Int == 3 && json["depositSeal"] as? String == "s" && json["partCount"] as? Int == 1)
    }

    @Test func aDepositAnswer_saysWhetherThereIsAnythingLeftToSend() throws {
        let pending = try KernelDepositStage.decoded(KernelDepositTicket.self,
                                                     #"{"id":"i","state":"PENDING","partCount":1,"depositToken":"t","depositExpiresAt":"2099-01-01T00:00:00.000Z"}"#)
        #expect(!pending.isKept && pending.depositToken == "t")
        let kept = try KernelDepositStage.decoded(KernelDepositTicket.self, #"{"id":"i","state":"DEPOSITED","partCount":1}"#)
        #expect(kept.isKept && kept.depositToken == nil)
    }
}
