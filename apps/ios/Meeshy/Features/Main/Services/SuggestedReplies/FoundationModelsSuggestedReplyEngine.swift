#if canImport(FoundationModels)
import Foundation
import FoundationModels
import MeeshySDK

// MARK: - Le modèle embarqué d'Apple Intelligence (#22920) — iOS 26 et plus
//
// Le modèle du SYSTÈME, sur l'appareil : `SystemLanguageModel.default`. Aucun
// appel réseau, aucun Private Cloud Compute, aucun repli serveur. Le moteur
// n'est utilisé que si le modèle est prêt à l'instant ET sait la langue de
// réponse ; il ne déclenche jamais de téléchargement (`availability` se lit,
// elle ne télécharge rien).
//
// Chaque demande part d'une session NEUVE, jetée après usage : rien ne
// s'accumule d'une conversation à l'autre. Le préchauffage prépare la session
// de la PROCHAINE demande, avec ses instructions fixes ; elle sert une fois.
// Les instructions sont le texte statique de la loi (`SuggestedReplyPrompt`),
// le fil va dans le prompt, entre délimiteurs. La sortie est guidée (trois
// réponses, une posture tirée de l'énumération), puis relue par la loi de
// sortie chez le coordinateur.
//
// Une seule inférence à la fois : une demande annule la précédente et attend
// qu'elle ait rendu la main avant de partir.

@available(iOS 26.0, *)
@MainActor
final class FoundationModelsSuggestedReplyEngine: SuggestedReplyEngineProviding {
    nonisolated deinit {}

    let engineName = "apple-foundation-models"

    /// La session préchauffée, sous un type qui existe avant iOS 26 : une
    /// propriété stockée d'un type iOS 26 fait avorter tout hôte qui énumère
    /// les classes sous iOS 16 à 25 (#10592, `IOS18OnlyStoredTypeGuardTests`).
    private var warmSession: Any?
    private var warmLanguage: String?
    private var pending: Task<[SuggestedReplyCandidate], any Error>?

    func isAvailable(for replyLanguage: String) -> Bool {
        let model = SystemLanguageModel.default
        guard case .available = model.availability else { return false }
        return model.supportsLocale(Locale(identifier: replyLanguage))
    }

    func prewarm(replyLanguage: String) {
        guard warmLanguage != replyLanguage, isAvailable(for: replyLanguage) else { return }
        let session = Self.makeSession(replyLanguage: replyLanguage)
        session.prewarm()
        warmSession = session
        warmLanguage = replyLanguage
    }

    func suggest(context: SuggestedReplyContext, replyLanguage: String) async throws -> [SuggestedReplyCandidate] {
        let previous = pending
        previous?.cancel()
        let session = takeSession(replyLanguage: replyLanguage)
        let prompt = SuggestedReplyPrompt.prompt(context: context, replyLanguage: replyLanguage)
        let work = Task { () async throws -> [SuggestedReplyCandidate] in
            _ = await previous?.result
            try Task.checkCancellation()
            let response = try await session.respond(to: prompt, generating: GeneratedSuggestedReplies.self)
            return response.content.replies.map { SuggestedReplyCandidate(stance: $0.stance, text: $0.text) }
        }
        pending = work
        defer { if pending == work { pending = nil } }
        return try await withTaskCancellationHandler {
            try await work.value
        } onCancel: {
            work.cancel()
        }
    }

    func cancelPending() {
        pending?.cancel()
        pending = nil
    }

    /// La session préchauffée si elle parle la bonne langue, sinon une neuve.
    /// Dans les deux cas, plus aucune session ne reste en réserve.
    private func takeSession(replyLanguage: String) -> LanguageModelSession {
        defer {
            warmSession = nil
            warmLanguage = nil
        }
        if warmLanguage == replyLanguage, let session = warmSession as? LanguageModelSession { return session }
        return Self.makeSession(replyLanguage: replyLanguage)
    }

    private static func makeSession(replyLanguage: String) -> LanguageModelSession {
        LanguageModelSession(instructions: SuggestedReplyPrompt.instructions(replyLanguage: replyLanguage))
    }
}

/// La sortie guidée : exactement trois réponses. Le schéma ne dit pas tout
/// (longueur, liens, chiffres, écho) : la loi de sortie relit le reste.
@available(iOS 26.0, *)
@Generable(description: "Three short replies the reader could send next")
nonisolated struct GeneratedSuggestedReplies: Sendable {
    @Guide(description: "Exactly three replies, each with a different stance", .count(3))
    var replies: [GeneratedSuggestedReply]
}

@available(iOS 26.0, *)
@Generable(description: "One short reply")
nonisolated struct GeneratedSuggestedReply: Sendable {
    @Guide(description: "The stance of the reply", .anyOf(["positive", "neutral", "negative"]))
    var stance: String

    @Guide(description: "The reply itself, a few words")
    var text: String
}
#endif
