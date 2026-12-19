import Foundation

/// Pourquoi la passerelle refuse de rouvrir ou de republier une publication
/// (#10315, #10325).
///
/// - `PUT /posts/:postId` répond `403 POST_MODERATION_HELD` quand la
///   modération tient la publication hors ligne, et
///   `403 REPOST_AUDIENCE_BROADER` quand une republication serait plus large
///   que sa source (`REPOST_AUDIENCE_WIDENING` à la création, même règle).
/// - `POST /posts/:postId/repost` et `POST /posts { repostOfId }` répondent
///   `404 POST_NOT_FOUND` quand la source est hors ligne ou illisible.
///
/// Les trois sont DÉFINITIFS : `OutboxFlusher.isPermanentServerRejection` les
/// range déjà parmi les rejets que la file ne rejoue pas.
public enum PostAvailabilityRefusal: Sendable, Equatable {
    case moderationHeld
    case repostAudienceBroader
    case sourceUnavailable

    public init?(code: String?) {
        switch code {
        case "POST_MODERATION_HELD": self = .moderationHeld
        case "REPOST_AUDIENCE_BROADER", "REPOST_AUDIENCE_WIDENING": self = .repostAudienceBroader
        case "POST_NOT_FOUND": self = .sourceUnavailable
        default: return nil
        }
    }

    /// Le refus que porte une erreur du transport ; `nil` pour toute autre erreur.
    public static func from(_ error: Error) -> PostAvailabilityRefusal? {
        guard let meeshy = error as? MeeshyError else { return nil }
        switch meeshy {
        case .forbidden(_, let body):
            return PostAvailabilityRefusal(code: body.flatMap(Self.code(in:)))
        case .rejected(let rejection):
            return PostAvailabilityRefusal(code: rejection.code)
                ?? (rejection.statusCode == 404 ? .sourceUnavailable : nil)
        case .server(let statusCode, _):
            return statusCode == 404 ? .sourceUnavailable : nil
        default:
            return nil
        }
    }

    private struct CodedBody: Decodable {
        let code: String?
    }

    private static func code(in body: Data) -> String? {
        (try? JSONDecoder().decode(CodedBody.self, from: body))?.code
    }
}
