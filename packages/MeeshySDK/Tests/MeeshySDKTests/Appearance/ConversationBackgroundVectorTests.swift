import Foundation
import Testing
@testable import MeeshySDK

/// Rejeu iOS du fond d'une conversation (#26356) sur
/// `packages/shared/fixtures/conversation-background.vectors.json`, lu dans le dépôt.
/// Sur divergence, c'est le TypeScript qui a raison : le miroir bouge, jamais le vecteur.
@Suite("Fond d'une conversation — le mien, celui de tous, qui peut le poser et avec quoi (#26356)")
struct ConversationBackgroundVectorTests {

    private typealias JSON = [String: Any]

    private static func vectors(_ key: String) throws -> [JSON] {
        try #require(try root()[key] as? [JSON])
    }

    private static func root() throws -> JSON {
        let data = try ActionPolicyVectorFixtures.sharedData("packages/shared/fixtures/conversation-background.vectors.json")
        return try #require(try JSONSerialization.jsonObject(with: data) as? JSON)
    }

    private static func decode<Value: Decodable>(_ type: Value.Type, _ json: Any?) throws -> Value {
        let data = try JSONSerialization.data(withJSONObject: json ?? NSNull(), options: [.fragmentsAllowed])
        return try JSONDecoder().decode(type, from: data)
    }

    /// Le fond personnel tel qu'il arrive : dans l'apparence de la ligne de préférences, tolérant par champ.
    private static func personal(_ background: Any?) throws -> ConversationBackground {
        try decode(ConversationAppearance.self, ["v": 1, "background": background ?? NSNull(), "accent": NSNull(), "animate": true] as JSON).background
    }

    @Test("le fond peint : le mien, sinon celui de tous, sinon la Signature")
    func elected() throws {
        let vectors = try Self.vectors("elected")
        #expect(vectors.count >= 12, "jamais de vert silencieux")
        for vector in vectors {
            let label = vector["_label"] as? String ?? "?"
            let painted = ConversationBackground.elect(
                personal: try Self.personal(vector["personal"]),
                shared: try? Self.decode(SharedConversationBackground.self, vector["shared"])
            )
            #expect(painted == (try Self.decode(ConversationBackground.self, vector["expected"])), "\(label)")
        }
    }

    @Test("qui règle ce qui est commun, et jusqu'où va son choix")
    func rights() throws {
        let vectors = try Self.vectors("rights")
        #expect(vectors.count >= 20, "jamais de vert silencieux")
        for vector in vectors {
            let label = vector["_label"] as? String ?? "?"
            let input = try #require(vector["input"] as? JSON)
            let expected = try #require(vector["expected"] as? JSON)
            let settings = ConversationCommonSettings(
                conversationType: try #require(input["conversationType"] as? String),
                viewer: Self.viewer(input),
                isBlocked: try #require(input["blocked"] as? Bool),
                encryptionMode: input["encryptionMode"] as? String,
                peerLevel: RelationLevel(wire: input["peerLevel"] as? String)
            )
            #expect(settings.viewerMayChange == (expected["common"] as? Bool), "\(label)")
            #expect(settings.sharedBackgroundScope.rawValue == expected["background"] as? String, "\(label)")
        }
    }

    private static func viewer(_ input: JSON) -> ConversationViewerAuthority {
        ConversationViewerAuthority(
            id: "65f0a1b2c3d4e5f607182900",
            hasAccount: true,
            isAnonymous: false,
            platformRoleRaw: input["platformRole"] as? String,
            conversationRoleRaw: input["conversationRole"] as? String,
            isActiveMember: input["isLivingMember"] as? Bool ?? false,
            canSendMessages: true,
            isDeclaredMinor: false
        )
    }

    @Test("ce qu'un fichier choisi comme fond accepte")
    func media() throws {
        let vectors = try Self.vectors("media")
        #expect(vectors.count >= 15, "jamais de vert silencieux")
        for vector in vectors {
            let label = vector["_label"] as? String ?? "?"
            let input = try #require(vector["input"] as? JSON)
            let refusal = BackgroundMediaLimits.refusal(
                mimeType: try #require(input["mimeType"] as? String),
                bytes: try #require(input["bytes"] as? Int),
                durationMs: input["durationMs"] as? Int
            )
            #expect(refusal?.rawValue == vector["expected"] as? String, "\(label)")
        }
    }

    @Test("les limites sont celles du paquet partagé")
    func limits() throws {
        let limits = try #require(try Self.root()["limits"] as? JSON)
        #expect(BackgroundMediaLimits.imageMaxBytes == limits["imageMaxBytes"] as? Int)
        #expect(BackgroundMediaLimits.videoMaxBytes == limits["videoMaxBytes"] as? Int)
        #expect(BackgroundMediaLimits.videoMaxDurationMs == limits["videoMaxDurationMs"] as? Int)
        #expect(BackgroundMediaLimits.imageTypes == limits["imageTypes"] as? [String])
        #expect(BackgroundMediaLimits.videoTypes == limits["videoTypes"] as? [String])
    }

    @Test("la Signature choisie pour moi par-dessus un fond commun est un modèle du type")
    func explicitSignature() throws {
        let vectors = try Self.vectors("explicitSignature")
        #expect(vectors.count >= 6, "jamais de vert silencieux")
        for vector in vectors {
            let type = try #require(vector["conversationType"] as? String)
            #expect(ConversationBackground.explicitSignature(forConversationType: type) == (try Self.decode(ConversationBackground.self, vector["expected"])), "\(type)")
        }
    }

    // MARK: Ce que les vecteurs ne disent pas

    @Test("un fond vidéo se range et se relit comme une photo, dans ses bornes")
    func videoRoundTrip() throws {
        let video = ConversationBackground.video(attachmentId: "65f0a1b2c3d4e5f607182931", veil: 0.35, blur: 6)
        let encoded = try JSONEncoder().encode(video)
        let wire = try #require(try JSONSerialization.jsonObject(with: encoded) as? JSON)
        #expect(wire["kind"] as? String == "video")
        #expect(wire["attachmentId"] as? String == "65f0a1b2c3d4e5f607182931")
        #expect(wire["veil"] as? Double == 0.35)
        #expect(wire["blur"] as? Int == 6)
        #expect(try JSONDecoder().decode(ConversationBackground.self, from: encoded) == video)
        let excessive = ["kind": "video", "attachmentId": "65f0a1b2c3d4e5f607182931", "veil": 2.5, "blur": 99] as JSON
        #expect(try Self.decode(ConversationBackground.self, excessive) == .video(attachmentId: "65f0a1b2c3d4e5f607182931", veil: 0.8, blur: 24))
    }

    @Test("une couleur que cette version ne connaît pas n'est pas un choix lisible : le commun se peint")
    func unknownColourIsNoChoice() throws {
        let mine = try Self.personal(["kind": "solid", "color": "couleur-de-demain"])
        let shared = try Self.decode(SharedConversationBackground.self, ["v": 1, "background": ["kind": "solid", "color": "lagon"]] as JSON)
        #expect(ConversationBackground.elect(personal: mine, shared: shared) == .solid(color: "lagon"))
    }

    @Test("le fond commun se range sous la forme du fil, et ne dit jamais Signature")
    func sharedWire() throws {
        let shared = try #require(SharedConversationBackground(.design(pack: "heritages", design: "zellige")))
        let wire = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(shared)) as? JSON)
        #expect(wire["v"] as? Int == 1)
        #expect((wire["background"] as? JSON)?["design"] as? String == "zellige")
        #expect(try JSONDecoder().decode(SharedConversationBackground.self, from: JSONEncoder().encode(shared)) == shared)
        #expect(SharedConversationBackground(.signature) == nil)
    }
}
