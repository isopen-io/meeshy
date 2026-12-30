import Foundation
import MeeshySDK

/// Ce qu'on fait d'une réaction de story que le POST direct n'a pas posée.
///
/// Le tri lit `MeeshyError.from(_:)`, la normalisation `APIClient` de tout
/// `URLError` de transport en `.network` — la même forme que
/// `NearbyDiscoveryViewModel` lit pour dire « hors ligne », et celle sur
/// laquelle la file elle-même exempte une ligne de son budget de tentatives
/// (`OutboxFlusher.isNetworkTransportError`). Tout le reste est un REFUS ou une
/// erreur locale : le 409 `REACTION_LIMIT_REACHED` du gateway, un 403, un 404,
/// un décodage — rejouer ne changerait rien, l'optimisme est rembobiné.
nonisolated enum StoryReactionRecovery: Equatable, Sendable {
    /// Panne de transport : la file durable rejouera la réaction au retour du
    /// réseau, et l'emoji affiché reste vrai.
    case queueForReplay
    /// Refus du serveur ou erreur locale : restaurer l'état d'avant le tap.
    case rollback

    static func decide(for error: Error) -> StoryReactionRecovery {
        if case .network = MeeshyError.from(error) { return .queueForReplay }
        return .rollback
    }
}

/// Ce que dit le toast quand une réaction à une story est refusée (#26885) : pourquoi, en une phrase, jamais le texte
/// de la passerelle. La limite du jour garde sa phrase et son heure de reprise.
@MainActor
enum StoryReactionRefusal {
    static func message(for error: Error) -> String {
        if let dailyLimit = DailyGestureLimitNotice.refusalText(error) { return dailyLimit }
        switch status(of: error) {
        case 403, 404, 410:
            return String(localized: "story.repost.error.unavailable", defaultValue: "La story n'est plus disponible", bundle: .main)
        case 409:
            return String(localized: "story.react.error.limit", defaultValue: "Tu as déjà mis le maximum de réactions sur cette story", bundle: .main)
        default:
            return String(localized: "story.react.error.retry", defaultValue: "Réaction non envoyée. Réessaie dans un instant.", bundle: .main)
        }
    }

    private static func status(of error: Error) -> Int? {
        switch MeeshyError.from(error) {
        case .server(let statusCode, _): return statusCode
        case .rejected(let rejection): return rejection.statusCode
        case .forbidden: return 403
        default: return nil
        }
    }
}
