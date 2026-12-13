import Foundation
import MeeshySDK

/// Ce que le modérateur lit quand une levée de bannissement n'a pas rendu
/// l'appartenance (#23697). Sans elle, « Bannissement levé » laissait croire
/// la personne réintégrée.
///
/// Une cause par code connu, traduite ; la phrase servie par la passerelle en
/// repli pour un code que ce client ne connaît pas encore (#9223).
public struct UnbanWithheldNotice: Equatable, Sendable {
    public let code: String
    public let message: String
    /// Le tête-à-tête que la paire a ouvert depuis : l'alerte propose de l'ouvrir.
    public let existingConversationId: String?
    /// Le délai avant de réessayer, déjà mis en mots (« 5 minutes »).
    public let retryDelay: String?

    public init?(outcome: ParticipantUnbanOutcome) {
        guard let cause = outcome.withheldCause else { return nil }
        self.code = cause.code
        self.message = Self.localizedMessage(code: cause.code) ?? cause.message
        self.existingConversationId = cause.existingConversationId.flatMap { $0.isEmpty ? nil : $0 }
        self.retryDelay = cause.retryAfter.flatMap(Self.delayText)
    }

    /// Le texte complet de l'alerte : la cause, puis quand réessayer.
    public var fullMessage: String {
        guard let retryDelay else { return message }
        let retry = String(
            format: String(localized: "conversation.settings.unban.withheld.retryAfter", defaultValue: "Réessayez dans %@.", bundle: .module),
            retryDelay
        )
        return "\(message) \(retry)"
    }

    static func delayText(seconds: Int) -> String? {
        guard seconds > 0 else { return nil }
        let formatter = DateComponentsFormatter()
        formatter.unitsStyle = .full
        formatter.allowedUnits = seconds >= 3600 ? [.hour, .minute] : (seconds >= 60 ? [.minute] : [.second])
        formatter.maximumUnitCount = 2
        let rounded = seconds >= 60 && seconds < 3600 ? Int((Double(seconds) / 60).rounded(.up)) * 60 : seconds
        return formatter.string(from: TimeInterval(rounded))
    }

    static func localizedMessage(code: String) -> String? {
        switch code {
        case "CONVERSATION_CLOSED":
            return String(localized: "conversation.settings.unban.withheld.conversationClosed", defaultValue: "Le bannissement est levé, mais cette conversation est close : la personne n'y revient pas.", bundle: .module)
        case "CONVERSATION_STATE_UNVERIFIABLE":
            return String(localized: "conversation.settings.unban.withheld.conversationUnverifiable", defaultValue: "Le bannissement est levé, mais la conversation n'a pas pu être vérifiée : la personne n'y revient pas. Réessayez.", bundle: .module)
        case "COMMUNITY_INVITE_FORBIDDEN":
            return String(localized: "conversation.settings.unban.withheld.communityInviteForbidden", defaultValue: "Le bannissement est levé, mais seuls les admins et modérateurs de cette communauté privée peuvent y faire revenir quelqu'un.", bundle: .module)
        case "COMMUNITY_PARTICIPANT_NOT_ADDABLE":
            return String(localized: "conversation.settings.unban.withheld.communityNotAddable", defaultValue: "Le bannissement est levé, mais cette personne ne peut plus rejoindre la communauté de cette conversation.", bundle: .module)
        case "COMMUNITY_ADDITION_BUDGET_EXCEEDED":
            return String(localized: "conversation.settings.unban.withheld.communityBudget", defaultValue: "Le bannissement est levé, mais trop d'ajouts ont été faits récemment dans la communauté : la personne n'y revient pas encore.", bundle: .module)
        case "COMMUNITY_ADMISSION_FAILED":
            return String(localized: "conversation.settings.unban.withheld.communityAdmissionFailed", defaultValue: "Le bannissement est levé, mais l'entrée dans la communauté a échoué : la personne n'y revient pas. Réessayez.", bundle: .module)
        case "COMMUNITY_MEMBERSHIP_WITHDRAWN":
            return String(localized: "conversation.settings.unban.withheld.communityWithdrawn", defaultValue: "Le bannissement est levé, mais la personne a été retirée de la communauté entre-temps.", bundle: .module)
        case "COMMUNITY_MEMBERSHIP_UNVERIFIABLE":
            return String(localized: "conversation.settings.unban.withheld.communityUnverifiable", defaultValue: "Le bannissement est levé, mais l'appartenance à la communauté n'a pas pu être vérifiée : la personne n'y revient pas. Réessayez.", bundle: .module)
        default:
            return pairMessage(code: code)
        }
    }

    private static func pairMessage(code: String) -> String? {
        switch code {
        case "E2EE_DIRECT_STAYS_A_PAIR", "EXTERNAL_CONVERSATION_SINGLE_MEMBER":
            return String(localized: "conversation.settings.unban.withheld.pairFull", defaultValue: "Le bannissement est levé, mais cette conversation reste à deux : la personne n'y revient pas.", bundle: .module)
        case "E2EE_DIRECT_ALREADY_END_TO_END", "DIRECT_READABLE_RETURN_SUPERSEDED":
            return String(localized: "conversation.settings.unban.withheld.pairSuperseded", defaultValue: "Le bannissement est levé, mais vous avez une conversation plus récente avec cette personne : c'est elle qu'il faut ouvrir.", bundle: .module)
        default:
            return nil
        }
    }
}
