import Foundation
import Testing
@testable import MeeshySDK

/// **Le classifieur du plancher rejoue ses vecteurs écrits à la main** (#22904) —
/// `packages/shared/fixtures/suggested-replies/situation.vectors.json`, rejoué tel
/// quel par `classifySuggestedReplySituation` (TypeScript) et `:core:model` (Kotlin).
@Suite("SuggestedReplySituationClassifier — les vecteurs partagés")
struct SuggestedReplySituationVectorTests {

    struct Input: Decodable, Sendable {
        let text: String?
        let language: String?
        let kind: String?
    }

    typealias Vector = SuggestedReplyVectorFiles.Case<Input, String?>

    static let vectors: [Vector] = SuggestedReplyVectorFiles.cases("situation", as: Input.self, expecting: String?.self)

    @Test("le fichier est lu et couvre chaque situation et chaque langue du catalogue")
    func fileIsReadAndCoversEverySituationAndLanguage() throws {
        let cases = try SuggestedReplyVectorFiles.load("situation", as: Input.self, expecting: String?.self)
        #expect(cases.count >= 94)
        let situations = Set(cases.compactMap(\.expected))
        #expect(Set(SuggestedReplySituation.allCases.map(\.rawValue)).subtracting(situations).isEmpty)
        let languages = Set(cases.map { String(($0.input.language ?? "").prefix(2)) })
        #expect(Set(SuggestedReplyCatalog.languages).subtracting(languages).isEmpty)
    }

    @Test("chaque vecteur rend la situation attendue")
    func eachVector() throws {
        #expect(!Self.vectors.isEmpty)
        for vector in Self.vectors {
            let kind = try vector.input.kind.map { raw in
                guard let kind = SuggestedReplyItemKind(rawValue: raw) else {
                    throw ThreadItemVector.Unreadable(field: "kind", value: raw)
                }
                return kind
            } ?? .text
            let observed = SuggestedReplySituationClassifier.classify(
                text: vector.input.text,
                kind: kind,
                language: vector.input.language
            )
            #expect(observed?.rawValue == vector.expected, "cas « \(vector.label) »")
        }
    }

    @Test("chaque motif de rire du catalogue compile en expression ICU")
    func everyLaughterPatternCompiles() {
        #expect(SuggestedReplySituationClassifier.laughterPatterns.count == SuggestedReplyCatalog.laughterPatterns.count)
        #expect(!SuggestedReplyCatalog.laughterPatterns.isEmpty)
    }

    @Test("chaque règle du catalogue nomme une situation connue")
    func everyRuleNamesAKnownSituation() {
        #expect(SuggestedReplySituationClassifier.rules.count == SuggestedReplyCatalog.rules.count)
    }

    @Test("un sujet sensible se reconnaît dans toutes les langues, un texte vide ne l'est jamais")
    func sensitiveTopicsAreReadInEveryLanguage() {
        #expect(SuggestedReplySituationClassifier.isSensitive("Il est à l'hôpital depuis hier"))
        #expect(SuggestedReplySituationClassifier.isSensitive("She passed away last night"))
        #expect(!SuggestedReplySituationClassifier.isSensitive("On se voit demain ?"))
        #expect(!SuggestedReplySituationClassifier.isSensitive("   "))
        #expect(!SuggestedReplySituationClassifier.isSensitive(nil))
    }
}
