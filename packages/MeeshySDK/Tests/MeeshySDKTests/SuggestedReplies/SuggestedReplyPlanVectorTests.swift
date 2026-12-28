import Foundation
import Testing
@testable import MeeshySDK

/// **La loi du déclenchement rejoue ses vecteurs écrits à la main** (#22902) —
/// `packages/shared/fixtures/suggested-replies/plan.vectors.json`. Le plancher et les
/// modèles du système se taisent dans les mêmes situations sur les trois plateformes.
@Suite("SuggestedReplyPlanLaw — les vecteurs partagés")
struct SuggestedReplyPlanVectorTests {

    struct Input: Decodable, Sendable {
        let items: [ThreadItemVector]
        let witness: WitnessVector
        let now: Int64
        let readerLanguage: String?
        let enabled: Bool
        let composerEmpty: Bool
        let anchorDisplayed: Bool
        let readOnly: Bool
        let isGroup: Bool
        let activeMembers: Int?

        func planInput() throws -> SuggestedRepliesPlanInput {
            SuggestedRepliesPlanInput(
                items: try items.map { try $0.item() },
                witness: witness.witness,
                now: now,
                readerLanguage: readerLanguage,
                enabled: enabled,
                composerEmpty: composerEmpty,
                anchorDisplayed: anchorDisplayed,
                readOnly: readOnly,
                isGroup: isGroup,
                activeMembers: activeMembers
            )
        }
    }

    struct Expected: Decodable, Equatable, Sendable {
        let kind: String
        let reason: String?
        let anchorId: String?
        let replyLanguage: String?
        let situation: String?
        let floorCount: Int?
    }

    typealias Vector = SuggestedReplyVectorFiles.Case<Input, Expected>

    static let vectors: [Vector] = SuggestedReplyVectorFiles.cases("plan", as: Input.self, expecting: Expected.self)

    private static func observed(_ plan: SuggestedRepliesPlan) -> Expected {
        switch plan {
        case .silent(let reason):
            return Expected(kind: "silent", reason: reason.rawValue, anchorId: nil, replyLanguage: nil, situation: nil, floorCount: nil)
        case .suggest(let suggestion):
            return Expected(
                kind: "suggest",
                reason: nil,
                anchorId: suggestion.anchorId,
                replyLanguage: suggestion.replyLanguage,
                situation: suggestion.situation?.rawValue,
                floorCount: suggestion.floor.count
            )
        }
    }

    @Test("le fichier est lu et chaque raison de silence a au moins un vecteur")
    func fileIsReadAndCoversEverySilenceReason() throws {
        let cases = try SuggestedReplyVectorFiles.load("plan", as: Input.self, expecting: Expected.self)
        #expect(cases.count >= 31)
        let reasons = Set(cases.compactMap(\.expected.reason))
        #expect(reasons == Set(SuggestedReplySilenceReason.allCases.map(\.rawValue)))
        #expect(SuggestedReplySilenceReason.allCases.count == 14)
    }

    @Test("chaque vecteur rend le plan attendu")
    func eachVector() throws {
        #expect(!Self.vectors.isEmpty)
        for vector in Self.vectors {
            let plan = SuggestedReplyPlanLaw.plan(try vector.input.planInput())
            #expect(Self.observed(plan) == vector.expected, "cas « \(vector.label) »")
        }
    }

    @Test("une suggestion porte le contexte que recevra le modèle")
    func aSuggestionCarriesTheContext() throws {
        let vector = try #require(Self.vectors.first { $0.expected.kind == "suggest" })
        let input = try vector.input.planInput()
        guard case .suggest(let suggestion) = SuggestedReplyPlanLaw.plan(input) else {
            Issue.record("cas « \(vector.label) » : une suggestion était attendue")
            return
        }
        #expect(suggestion.context == SuggestedReplyContextLaw.build(items: input.items, witness: input.witness, now: input.now))
    }
}
