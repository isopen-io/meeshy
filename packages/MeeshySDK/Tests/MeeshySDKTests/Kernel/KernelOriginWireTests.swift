import Foundation
import Testing
@testable import MeeshySDK

/// #22450 — l'origine de l'écho `kernel:state` sur le FIL : la clé JSON que
/// l'app envoie est celle que la passerelle lit (`body.origin`,
/// `routes/me/kernel.ts`), et celle qu'elle rend dans l'événement est décodée.
/// Une clé renommée d'un côté reverrouillerait chaque appareil après sa propre
/// action, sans qu'aucun autre témoin ne rougisse.
struct KernelOriginWireTests {

    private static func json(_ value: some Encodable) throws -> [String: Any] {
        let data = try MeeshyCoders.encoder(.api).encode(value)
        return try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    @Test func setupFinish_sendsTheOriginUnderTheKeyTheGatewayReads() throws {
        let body = KernelService.SetupFinishBody(registrationRecord: "r", wrappedMasterKey: "m",
                                                 categories: [.init(category: .image, wrappedKey: "k")], origin: "Qm9uam91ci1vcmlnaW5lMQ", epoch: 4)
        #expect(try Self.json(body)["origin"] as? String == "Qm9uam91ci1vcmlnaW5lMQ")
    }

    @Test func codeFinish_sendsTheOriginUnderTheKeyTheGatewayReads() throws {
        let body = KernelService.CodeFinishBody(target: "IMAGE", mode: "OWN_CODE", registrationRecord: "r", wrappedKey: "w",
                                                origin: "Qm9uam91ci1vcmlnaW5lMQ")
        #expect(try Self.json(body)["origin"] as? String == "Qm9uam91ci1vcmlnaW5lMQ")
    }

    /// #26067 : la preuve voyage sous les clés que la passerelle lit, et reste absente face à une passerelle sans essai.
    @Test func codeFinish_sendsTheProofOnlyWhenThereIsOne() throws {
        func body(_ proof: KernelCodeProof?) -> KernelService.CodeFinishBody {
            .init(target: "VAULT", mode: "INHERITED", registrationRecord: "r", wrappedKey: "w", origin: nil, proof: proof)
        }
        let proof = try #require(Self.json(body(.init(trialToken: "t", finishLoginRequest: "f")))["proof"] as? [String: String])
        #expect(proof == ["trialToken": "t", "finishLoginRequest": "f"])
        #expect(try Self.json(body(nil))["proof"] == nil)
    }

    @Test func kernelStateEvent_decodesTheOriginTheGatewaySpreads() throws {
        let payload = Data(#"{"reason":"created","epoch":3,"at":"2026-12-08T10:00:00.000Z","origin":"Qm9uam91ci1vcmlnaW5lMQ"}"#.utf8)
        let event = try MeeshyCoders.decoder(.socket).decode(KernelStateEvent.self, from: payload)
        #expect(event.origin == "Qm9uam91ci1vcmlnaW5lMQ")
    }

    @Test func kernelStateEvent_withoutOrigin_belongsToNoOne() throws {
        let payload = Data(#"{"reason":"locked","epoch":4,"at":"2026-12-08T10:00:00.000Z"}"#.utf8)
        let event = try MeeshyCoders.decoder(.socket).decode(KernelStateEvent.self, from: payload)
        #expect(event.origin == nil)
    }
}
