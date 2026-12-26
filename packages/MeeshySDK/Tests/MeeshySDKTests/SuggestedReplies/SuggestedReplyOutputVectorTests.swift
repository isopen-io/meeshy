import Foundation
import Testing
@testable import MeeshySDK

/// **La loi de sortie rejoue ses vecteurs écrits à la main** (#22903) —
/// `packages/shared/fixtures/suggested-replies/output.vectors.json`. Ce qu'un modèle
/// propose ne s'affiche qu'après elle.
@Suite("SuggestedReplyOutputLaw — les vecteurs partagés")
struct SuggestedReplyOutputVectorTests {

    struct CandidateVector: Decodable, Sendable {
        let stance: String?
        let text: String?
    }

    struct Input: Decodable, Sendable {
        let candidates: [CandidateVector]
        let replyLanguage: String
        let incomingText: String?
        let floor: [ReplyVector]
    }

    typealias Vector = SuggestedReplyVectorFiles.Case<Input, [ReplyVector]?>

    static let vectors: [Vector] = SuggestedReplyVectorFiles.cases("output", as: Input.self, expecting: [ReplyVector]?.self)

    @Test("le fichier est lu, et couvre les listes gardées comme le refus entier")
    func fileIsReadAndCoversBothOutcomes() throws {
        let cases = try SuggestedReplyVectorFiles.load("output", as: Input.self, expecting: [ReplyVector]?.self)
        #expect(cases.count >= 24)
        #expect(cases.contains { $0.expected == nil })
        #expect(cases.contains { $0.expected != nil })
    }

    @Test("chaque vecteur rend les réponses attendues")
    func eachVector() throws {
        #expect(!Self.vectors.isEmpty)
        for vector in Self.vectors {
            let accepted = SuggestedReplyOutputLaw.accept(
                candidates: vector.input.candidates.map { SuggestedReplyCandidate(stance: $0.stance, text: $0.text) },
                replyLanguage: vector.input.replyLanguage,
                incomingText: vector.input.incomingText,
                floor: try vector.input.floor.map { try $0.reply() }
            )
            let expected = try vector.expected.map { try $0.map { try $0.reply() } }
            #expect(accepted == expected, "cas « \(vector.label) »")
        }
    }

    @Test("une longueur se compte en unités UTF-16, comme sur le web")
    func lengthIsCountedInUTF16Units() {
        let thirty = String(repeating: "😀", count: 30)
        let accepted = SuggestedReplyOutputLaw.acceptCandidate(
            SuggestedReplyCandidate(stance: "positive", text: thirty),
            replyLanguage: "fr",
            incomingText: nil
        )
        #expect(accepted?.text == thirty)
        let thirtyOne = String(repeating: "😀", count: 31)
        #expect(SuggestedReplyOutputLaw.acceptCandidate(
            SuggestedReplyCandidate(stance: "positive", text: thirtyOne),
            replyLanguage: "fr",
            incomingText: nil
        ) == nil)
    }

    @Test("un chiffre arabe-indien, un lien ou un domaine ferme la proposition")
    func digitsLinksAndDomainsAreRefused() {
        let refused = ["On se voit à ٣", "Regarde ۵ minutes", "Voir www.exemple", "Va sur Meeshy.ME", "Écris-moi @toi"]
        for text in refused {
            #expect(SuggestedReplyOutputLaw.acceptCandidate(
                SuggestedReplyCandidate(stance: "neutral", text: text),
                replyLanguage: "fr",
                incomingText: nil
            ) == nil, "« \(text) »")
        }
    }
}
