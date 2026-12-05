import Foundation

/// Les bornes du sondage (#12640), miroir de `POLL_LIMITS`
/// (`packages/shared/types/poll-limits.ts`). Les longueurs se comptent comme la
/// passerelle les compte : en unités UTF-16, sur le texte rogné.
public enum PollLimits {
    public static let minOptions = 2
    public static let maxOptions = 10
    public static let questionMaxLength = 300
    public static let optionMaxLength = 100
}

/// Les refus du sondage, miroir de `POLL_ERROR_CODES`
/// (`packages/shared/types/poll-limits.ts`) ; statuts servis par
/// `services/gateway/src/routes/conversations/polls.ts`.
public enum PollErrorCode: String, Sendable, CaseIterable {
    /// 409 — la conversation est chiffrée de bout en bout.
    case e2eeUnsupported = "POLL_E2EE_UNSUPPORTED"
    /// 404 — ce message ne porte pas de sondage.
    case notFound = "POLL_NOT_FOUND"
    /// 409 — le sondage est fermé (par son auteur ou par son échéance).
    case closed = "POLL_CLOSED"
    /// 400 — option inconnue, doublon, ou plusieurs options d'un choix unique.
    case invalidChoice = "POLL_INVALID_CHOICE"
    /// 403 — seul l'auteur ferme son sondage.
    case notCreator = "POLL_NOT_CREATOR"
    /// 400 — l'échéance demandée est déjà passée.
    case closesAtPast = "POLL_CLOSES_AT_PAST"

    /// Le refus de sondage que porte l'erreur d'un appel de `PollServiceProviding`,
    /// ou `nil` quand elle n'en est pas un (réseau, 5xx, autre refus, code d'une
    /// passerelle plus récente).
    public static func refusal(of error: Error) -> PollErrorCode? {
        switch error {
        case MeeshyError.rejected(let rejection):
            return rejection.code.flatMap(PollErrorCode.init(rawValue:))
        case MeeshyError.forbidden(_, let body?):
            let envelope = try? MeeshyCoders.decoder(.api).decode(APIRejectionEnvelope.self, from: body)
            return envelope?.code.flatMap(PollErrorCode.init(rawValue:))
        default:
            return nil
        }
    }
}
