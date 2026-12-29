import Foundation
import Testing
@testable import MeeshySDK

/// **Le prompt rejoue ses vecteurs écrits à la main** (#22906) —
/// `packages/shared/fixtures/suggested-replies/prompt.vectors.json`, que vitest et
/// `:core:model` rejouent aussi. Foundation Models reçoit au caractère près le prompt
/// que reçoivent Gemini Nano et l'API Prompt de Chrome : un gabarit se remplit en une
/// passe littérale, et un `$'` ou un `{LANGUAGE}` écrit dans un message reste du texte.
@Suite("SuggestedReplyPrompt — les vecteurs partagés")
struct SuggestedReplyPromptVectorTests {

    struct EntryVector: Decodable, Sendable {
        let speaker: String
        let text: String
        let language: String?
    }

    struct Input: Decodable, Sendable {
        let replyLanguage: String
        let entries: [EntryVector]
        let styleExamples: [String]?
    }

    struct Expected: Decodable, Sendable {
        let instructions: String
        let prompt: String
    }

    typealias Vector = SuggestedReplyVectorFiles.Case<Input, Expected>

    static let vectors: [Vector] = SuggestedReplyVectorFiles.cases("prompt", as: Input.self, expecting: Expected.self)

    @Test("le fichier est lu")
    func fileIsRead() throws {
        let cases = try SuggestedReplyVectorFiles.load("prompt", as: Input.self, expecting: Expected.self)
        #expect(cases.count >= 10)
        #expect(cases.contains { !($0.input.styleExamples ?? []).isEmpty })
    }

    @Test("chaque vecteur rend les instructions et le prompt attendus")
    func eachVector() {
        #expect(!Self.vectors.isEmpty)
        for vector in Self.vectors {
            let context = SuggestedReplyContext(
                entries: vector.input.entries.map {
                    SuggestedReplyContextEntry(speaker: $0.speaker, text: $0.text, language: $0.language)
                },
                styleExamples: vector.input.styleExamples ?? [],
                protectedIds: [],
                expiresAt: nil
            )
            #expect(
                SuggestedReplyPrompt.instructions(replyLanguage: vector.input.replyLanguage) == vector.expected.instructions,
                "cas « \(vector.label) » : instructions"
            )
            #expect(
                SuggestedReplyPrompt.prompt(context: context, replyLanguage: vector.input.replyLanguage) == vector.expected.prompt,
                "cas « \(vector.label) » : prompt"
            )
        }
    }
}
