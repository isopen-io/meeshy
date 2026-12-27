import Foundation
import MeeshySDK

// MARK: - Les moteurs des réponses suggérées (#22908, #22920)
//
// La loi (MeeshySDK, `SuggestedReplyPlanLaw` et ses sœurs) décide QUAND suggérer
// et ce qui est admis ; un moteur ne fait que rédiger trois propositions à
// partir d'un contexte déjà filtré. Il vit sur l'appareil et nulle part
// ailleurs : aucun moteur ne parle au réseau, et aucun ne télécharge de modèle.
// Sans moteur prêt, le coordinateur sert le plancher (les phrases relues du
// catalogue), ou rien.

/// Ce qu'un moteur local sait faire. Il ne garde rien de ce qu'on lui donne.
@MainActor
protocol SuggestedReplyEngineProviding: AnyObject {
    /// Le nom de la famille de moteur, jamais montré à l'utilisateur.
    var engineName: String { get }

    /// Vrai seulement si le modèle est prêt À L'INSTANT pour cette langue : un
    /// modèle à télécharger, en cours de téléchargement ou qui ne sait pas la
    /// langue rend faux.
    func isAvailable(for replyLanguage: String) -> Bool

    /// Prépare le modèle pour la prochaine demande dans cette langue. Ne
    /// télécharge jamais rien.
    func prewarm(replyLanguage: String)

    /// Trois propositions brutes, que la loi de sortie relira. Lève sur tout
    /// refus du modèle (garde-fou, langue, refus, annulation).
    func suggest(context: SuggestedReplyContext, replyLanguage: String) async throws -> [SuggestedReplyCandidate]

    /// Abandonne la demande en cours.
    func cancelPending()
}

/// Le moteur des appareils qui n'en ont pas : le coordinateur sert le plancher.
final class UnavailableSuggestedReplyEngine: SuggestedReplyEngineProviding {
    nonisolated deinit {}

    let engineName = "unavailable"

    func isAvailable(for replyLanguage: String) -> Bool { false }

    func prewarm(replyLanguage: String) {}

    func suggest(context: SuggestedReplyContext, replyLanguage: String) async throws -> [SuggestedReplyCandidate] {
        []
    }

    func cancelPending() {}
}

/// Le choix du moteur. UN exemplaire pour toute l'application : une seule
/// inférence à la fois, quelle que soit la conversation ouverte.
enum SuggestedReplyEngineFactory {
    static let shared: any SuggestedReplyEngineProviding = makeDefault()

    static func makeDefault() -> any SuggestedReplyEngineProviding {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) { return FoundationModelsSuggestedReplyEngine() }
        #endif
        return UnavailableSuggestedReplyEngine()
    }
}
