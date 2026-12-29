import Foundation
import MeeshySDK
import Testing
@testable import MeeshyUI

/// Rejeu iOS de la loi de la transcription d'un vocal (#26780) sur les vecteurs communs, lus DANS LE DÉPÔT. Sur
/// divergence, c'est le TypeScript qui a raison : le miroir bouge, jamais le vecteur.
struct VoiceTranscriptLawVectorTests {
    private typealias JSON = [String: Any]

    private static func vectors(_ name: String) throws -> [JSON] {
        let packages = (0..<5).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let data = try Data(contentsOf: packages.appendingPathComponent("shared/fixtures/reading-modes/\(name).vectors.json"))
        let root = try #require(try JSONSerialization.jsonObject(with: data) as? JSON)
        return try #require(root["vectors"] as? [JSON])
    }

    @Test func languages() throws {
        let vectors = try Self.vectors("voice-languages")
        #expect(vectors.count >= 11, "jamais de vert silencieux")
        for vector in vectors {
            let label = vector["_label"] as? String ?? "?"
            let input = try #require(vector["input"] as? JSON)
            let tracks = try #require(input["tracks"] as? [String])
            let expected = try #require(vector["expected"] as? [String])
            #expect(VoiceTranscriptLaw.languages(origin: input["origin"] as? String, tracks: tracks) == expected, "\(label)")
        }
    }

    @Test func flagsOffer() throws {
        let vectors = try Self.vectors("voice-flags-offer")
        #expect(vectors.count >= 14, "jamais de vert silencieux")
        for vector in vectors {
            let label = vector["_label"] as? String ?? "?"
            let input = try #require(vector["input"] as? JSON)
            let languages = try #require(input["languages"] as? [String])
            let expected = try #require(vector["expected"] as? Bool)
            let action = try Self.action(input["action"])
            #expect(VoiceTranscriptLaw.flagsOffer(action, heard: input["heard"] as? String, languages: languages) == expected, "\(label)")
        }
    }

    private static func action(_ raw: Any?) throws -> TranslationAction {
        let read = try #require(raw as? JSON)
        switch read["action"] as? String {
        case "none":
            return TranslationAction.none
        case "show-original":
            return TranslationAction.showOriginal
        default:
            let language = try #require(read["language"] as? String)
            let state = try #require(TranslationAction.State(rawValue: read["state"] as? String ?? ""))
            return TranslationAction.translate(language: language, state: state)
        }
    }

    @Test func fold() throws {
        let vectors = try Self.vectors("transcript-fold")
        #expect(vectors.count >= 12, "jamais de vert silencieux")
        for vector in vectors {
            let label = vector["_label"] as? String ?? "?"
            let input = try #require(vector["input"] as? JSON)
            let segments = try #require(input["segments"] as? [String])
            let expected = try #require(vector["expected"] as? JSON)
            let isLong = try #require(expected["isLong"] as? Bool)
            let shown = try #require(expected["shown"] as? [String])
            #expect(VoiceTranscriptLaw.fold(segments) == VoiceTranscriptLaw.Folded(isLong: isLong, shown: shown), "\(label)")
        }
    }
}
