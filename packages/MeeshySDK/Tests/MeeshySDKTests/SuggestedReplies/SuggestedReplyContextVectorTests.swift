import Foundation
import Testing
@testable import MeeshySDK

/// **La loi du contexte rejoue ses vecteurs écrits à la main** (#22901) —
/// `packages/shared/fixtures/suggested-replies/context.vectors.json`. Le modèle reçoit
/// exactement ce que l'écran a servi au lecteur, et l'oublie quand l'écran l'oublie.
@Suite("SuggestedReplyContextLaw — les vecteurs partagés")
struct SuggestedReplyContextVectorTests {

    struct Input: Decodable, Sendable {
        let items: [ThreadItemVector]
        let witness: WitnessVector
        let now: Int64
    }

    struct Expected: Decodable, Sendable {
        struct Entry: Decodable, Sendable {
            let speaker: String
            let text: String
            let language: String?
        }

        let entries: [Entry]
        let styleExamples: [String]
        let protectedIds: [String]
        let expiresAt: Int64?

        var context: SuggestedReplyContext {
            SuggestedReplyContext(
                entries: entries.map { SuggestedReplyContextEntry(speaker: $0.speaker, text: $0.text, language: $0.language) },
                styleExamples: styleExamples,
                protectedIds: protectedIds,
                expiresAt: expiresAt
            )
        }
    }

    typealias Vector = SuggestedReplyVectorFiles.Case<Input, Expected>

    static let vectors: [Vector] = SuggestedReplyVectorFiles.cases("context", as: Input.self, expecting: Expected.self)

    @Test("le fichier est lu, et couvre le témoin, les marqueurs et les plafonds")
    func fileIsReadAndCoversTheWitness() throws {
        let cases = try SuggestedReplyVectorFiles.load("context", as: Input.self, expecting: Expected.self)
        #expect(cases.count >= 23)
        #expect(cases.contains { !$0.expected.styleExamples.isEmpty })
        #expect(cases.contains { !$0.expected.protectedIds.isEmpty })
        #expect(cases.contains { $0.expected.expiresAt != nil })
        #expect(cases.contains { $0.input.items.contains { $0.kind == "voice" } })
    }

    @Test("chaque vecteur rend le contexte attendu")
    func eachVector() throws {
        #expect(!Self.vectors.isEmpty)
        for vector in Self.vectors {
            let items = try vector.input.items.map { try $0.item() }
            let context = SuggestedReplyContextLaw.build(items: items, witness: vector.input.witness.witness, now: vector.input.now)
            #expect(context == vector.expected.context, "cas « \(vector.label) »")
        }
    }
}
