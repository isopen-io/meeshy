import Foundation

/// **Un push VoIP fait-il sonner CallKit ?** (#18942, N5)
///
/// PushKit exige qu'un appel soit signalé pour CHAQUE push reçu : ce qui ne doit pas sonner
/// se signale en appel fantôme, aussitôt terminé. Une charge malformée ne sonne pas ; un
/// appareil SANS compte actif non plus. Quand le retrait des jetons n'a pas pu partir (hors
/// ligne, app tuée, jeton échu), l'iPhone déconnecté affichait sinon le nom de l'appelant au
/// réveil PushKit. L'appelé que la charge nomme (`recipientUserId`) ne
/// décide pas de la sonnerie, seulement de ce qu'elle tait (`CallAddresseeLocks`) : seule l'absence de compte se teste ici.
nonisolated enum VoIPRingDecision: Equatable, Sendable {
    case ring
    case phantom(Reason)

    nonisolated enum Reason: String, Equatable, Sendable {
        case malformedPayload
        case noActiveAccount
    }

    static func decide(payload: [AnyHashable: Any], activeUserId: String?) -> VoIPRingDecision {
        let type = payload["type"] as? String
        let hasCallId = (payload["callId"] as? String).map { !$0.isEmpty } ?? false
        guard (type == "call" || type == "voip_call") && hasCallId else { return .phantom(.malformedPayload) }
        guard let activeUserId, !activeUserId.trimmingCharacters(in: .whitespaces).isEmpty else {
            return .phantom(.noActiveAccount)
        }
        return .ring
    }

    var logLabel: String {
        switch self {
        case .ring: "ring"
        case .phantom(let reason): reason.rawValue
        }
    }
}
