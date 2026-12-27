import Foundation
import Testing
@testable import MeeshySDK

/// La forme du code du coffre (#22929) : lue sans jamais rendre l'état illisible, envoyée quand un code se pose.
struct KernelCodeKindTests {
    private func status(_ extra: String) throws -> KernelStatus {
        try JSONDecoder().decode(KernelStatus.self, from: Data("{\"state\":\"ACTIVE\"\(extra)}".utf8))
    }

    private func json(_ value: some Encodable) throws -> [String: Any] {
        try #require(JSONSerialization.jsonObject(with: MeeshyCoders.encoder(.api).encode(value)) as? [String: Any])
    }

    @Test("les deux formes servies se lisent")
    func served() throws {
        #expect(try status(#","codeKind":"digits""#).vaultCodeKind == .digits)
        #expect(try status(#","codeKind":"alphanumeric""#).vaultCodeKind == .alphanumeric)
    }

    @Test("absente ou inconnue : rien, et l'état se lit quand même")
    func absentOrUnknown() throws {
        #expect(try status("").vaultCodeKind == nil)
        let unknown = try status(#","codeKind":"schema""#)
        #expect(unknown.vaultCodeKind == nil)
        #expect(unknown.state == .active)
    }

    @Test("la création et le changement de code l'envoient, ou ne disent rien")
    func sent() throws {
        func setup(_ kind: KernelCodeKind?) -> KernelService.SetupFinishBody {
            .init(registrationRecord: "r", wrappedMasterKey: "m", categories: [], origin: nil, epoch: nil, codeKind: kind)
        }
        func change(_ kind: KernelCodeKind?) -> KernelService.CodeFinishBody {
            .init(target: "VAULT", mode: "INHERITED", registrationRecord: "r", wrappedKey: "w", origin: nil, codeKind: kind)
        }
        #expect(try json(setup(.alphanumeric))["codeKind"] as? String == "alphanumeric")
        #expect(try json(change(.digits))["codeKind"] as? String == "digits")
        #expect(try json(setup(nil)).keys.contains("codeKind") == false)
        #expect(try json(change(nil)).keys.contains("codeKind") == false)
    }
}
