import Foundation

// « TU VAS BIEN ? » et « DISPO POUR UN APPEL ? » (#25268, #25269) — la lecture Swift du contrat
// `packages/shared/types/relation-check.ts`.
//
// Le demandeur est NOMMÉ ; le sollicité répond d'un geste, depuis l'action de sa notification ou depuis l'app.
// Ignorer ou laisser expirer n'envoie rien. Arrêter un Bring qu'on reçoit répond aussi « Je vais bien » à celui
// qui l'a sonné (`via: bring`), sans demande.

/// Les constantes du contrat.
public enum RelationCheckContract {
    /// Une demande par paire et par type toutes les 10 minutes.
    public static let requestWindow: TimeInterval = 10 * 60
    /// Une demande vit une heure, puis répondre rend `RELATION_CHECK_GONE`.
    public static let askTtl: TimeInterval = 60 * 60
    public static let wellbeingCategory = "MEESHY_WELLBEING_ASK"
    public static let callCategory = "MEESHY_CALL_ASK"
}

/// Ce qu'on demande.
public enum RelationCheckKind: String, Sendable, Equatable, CaseIterable, Codable {
    case wellbeing
    case call

    /// Le type de la notification qui sollicite.
    public var askNotificationType: String {
        switch self {
        case .wellbeing: return "wellbeing_ask"
        case .call: return "call_ask"
        }
    }

    /// Le type de la notification qui rend la réponse au demandeur.
    public var answeredNotificationType: String {
        switch self {
        case .wellbeing: return "wellbeing_answered"
        case .call: return "call_ask_answered"
        }
    }

    /// La catégorie APNs aux boutons de réponse.
    public var notificationCategory: String {
        switch self {
        case .wellbeing: return RelationCheckContract.wellbeingCategory
        case .call: return RelationCheckContract.callCategory
        }
    }

    /// Le type de demande que porte une notification de SOLLICITATION, `nil` pour tout autre type.
    public static func asked(byNotificationType type: String?) -> RelationCheckKind? {
        allCases.first { $0.askNotificationType == type }
    }

    /// Les réponses que ce type admet : le serveur refuse les autres.
    public var answers: [RelationCheckAnswer] {
        switch self {
        case .wellbeing: return [.fine]
        case .call: return [.available, .notNow]
        }
    }
}

/// La réponse. `fine` ne répond qu'à `wellbeing` ; `available` et `notNow` qu'à `call`.
public enum RelationCheckAnswer: String, Sendable, Equatable, CaseIterable, Codable {
    case fine
    case available
    case notNow = "not-now"
}

/// Les codes de refus lus par l'écran.
public enum RelationCheckErrorCode {
    public static let invalid = "RELATION_CHECK_INVALID"
    public static let forbidden = "RELATION_CHECK_FORBIDDEN"
    public static let tooSoon = "RELATION_CHECK_TOO_SOON"
    public static let gone = "RELATION_CHECK_GONE"
}

/// Ce que la demande a donné. La passerelle rend le même accusé quand le sollicité a coupé ces demandes.
public enum RelationCheckAskOutcome: Sendable, Equatable {
    case asked(askId: String, at: Date)
    /// Déjà demandé à cette personne il y a moins de 10 minutes.
    case tooSoon
    /// La loi de la paire refuse : aucun motif.
    case forbidden
    /// La passerelle ne sert pas encore la route.
    case unavailable
    case offline
    case failed

    static func refused(code: String?, statusCode: Int) -> RelationCheckAskOutcome {
        switch code {
        case RelationCheckErrorCode.tooSoon: return .tooSoon
        case RelationCheckErrorCode.forbidden: return .forbidden
        default:
            switch statusCode {
            case 429: return .tooSoon
            case 403: return .forbidden
            case 404, 503: return .unavailable
            default: return .failed
            }
        }
    }
}

/// L'accusé d'une réponse.
public enum RelationCheckAnswerOutcome: Sendable, Equatable {
    case answered(at: Date)
    /// Expirée, déjà répondue, ou pas la mienne — rien à rejouer.
    case gone
    /// La réponse n'appartient pas au type de la demande.
    case invalid
    case offline
    case failed

    static func refused(code: String?, statusCode: Int) -> RelationCheckAnswerOutcome {
        switch code {
        case RelationCheckErrorCode.gone: return .gone
        case RelationCheckErrorCode.invalid: return .invalid
        default:
            switch statusCode {
            case 404, 410: return .gone
            case 400: return .invalid
            default: return .failed
            }
        }
    }
}

struct RelationCheckAskBody: Encodable, Sendable {
    let kind: RelationCheckKind
}

struct RelationCheckAnswerBody: Encodable, Sendable {
    let answer: RelationCheckAnswer
}
