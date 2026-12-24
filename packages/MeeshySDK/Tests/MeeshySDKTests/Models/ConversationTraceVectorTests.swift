import Foundation
import Testing
@testable import MeeshySDK

/// Rejeu iOS de la trace d'un regard (#26335) sur
/// `packages/shared/fixtures/conversation-trace.vectors.json`, lu dans le dépôt.
/// Sur divergence, c'est le TypeScript qui a raison : le miroir bouge, jamais le vecteur.
@Suite("ConversationTrace — qui épie, capture ou enregistre se dit dans le fil (#26335)")
struct ConversationTraceVectorTests {

    private typealias JSON = [String: Any]

    private static func root() throws -> JSON {
        let data = try ActionPolicyVectorFixtures.sharedData("packages/shared/fixtures/conversation-trace.vectors.json")
        return try #require(try JSONSerialization.jsonObject(with: data) as? JSON)
    }

    private static func decode(_ metadata: Any) throws -> ConversationTraceMetadata {
        let data = try JSONSerialization.data(withJSONObject: metadata, options: [.fragmentsAllowed])
        return try JSONDecoder().decode(ConversationTraceMetadata.self, from: data)
    }

    @Test("la phrase de chaque trace, dans les sept langues, mot pour mot")
    func sentences() throws {
        let vectors = try #require(try Self.root()["text"] as? [JSON])
        #expect(vectors.count >= 44, "jamais de vert silencieux")
        for vector in vectors {
            let label = vector["_label"] as? String ?? "?"
            let trace = try Self.decode(try #require(vector["metadata"]))
            let text = ConversationTraceText.compose(trace, language: vector["language"] as? String)
            #expect(text == vector["expected"] as? String, "\(label)")
        }
    }

    @Test("une métadonnée qui n'est pas une trace ne se lit pas")
    func unreadable() throws {
        let vectors = try #require(try Self.root()["unreadable"] as? [Any])
        #expect(vectors.count >= 8, "jamais de vert silencieux")
        for metadata in vectors {
            #expect((try? Self.decode(metadata)) == nil, "\(metadata)")
        }
    }

    @Test("la trace relue après écriture est la même, compte compris")
    func roundTrip() throws {
        let once = ConversationTraceMetadata(actor: .init(participantId: "p-1", displayName: "Awa", isAnonymous: false), action: .peek)
        let often = ConversationTraceMetadata(actor: .init(participantId: "p-2", displayName: "Bob", isAnonymous: true), action: .recording, count: 4_000)
        #expect(once.count == nil)
        #expect(often.count == ConversationTraceMetadata.maxCount)
        for trace in [once, often] {
            #expect(try JSONDecoder().decode(ConversationTraceMetadata.self, from: JSONEncoder().encode(trace)) == trace)
        }
    }
}
