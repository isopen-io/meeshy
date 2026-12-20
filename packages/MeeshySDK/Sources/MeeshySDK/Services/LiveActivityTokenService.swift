import Foundation

// MARK: - Protocol

/// La sorte d'Activité en direct dont l'appareil range le jeton (`LIVE_ACTIVITY_TOKEN_KINDS`,
/// `packages/shared/types/shared-location-live-activity.ts`).
public enum LiveActivityTokenKind: String, Sendable, Equatable {
    /// Le compte à rebours d'un partage, clos par la passerelle à sa fin (#19463).
    case sharedLocation = "shared-location"
    /// L'heure d'arrivée d'un Proche, mise à jour par la passerelle à chaque relevé (#24881).
    case sharedLocationArrival = "shared-location-arrival"
}

/// Le jeton d'une Activité en direct, rangé par la passerelle pour qu'elle la mette à jour et la close app suspendue
/// (#19463, #24881). Elle ne le range qu'au lecteur que le partage du sujet SERT, et l'arrivée au seul lecteur EXACT.
public protocol LiveActivityTokenProviding: Sendable {
    /// `POST /me/live-activity-tokens` — rend l'échéance du jeton, ou `nil` quand la passerelle ne le range pas
    /// (partage fini, précision baissée) : l'Activité n'a alors plus rien à montrer.
    func register(kind: LiveActivityTokenKind, subjectUserId: String, token: Data) async throws -> Date?
}

public final class LiveActivityTokenService: LiveActivityTokenProviding, Sendable {
    public static let shared = LiveActivityTokenService()
    private let api: APIClientProviding
    private let apnsEnvironment: String

    init(api: APIClientProviding = APIClient.shared, apnsEnvironment: String = PushNotificationManager.apnsEnvironment) {
        self.api = api
        self.apnsEnvironment = apnsEnvironment
    }

    public func register(kind: LiveActivityTokenKind, subjectUserId: String, token: Data) async throws -> Date? {
        let body = LiveActivityTokenRegistration(
            kind: kind.rawValue,
            subjectUserId: subjectUserId,
            token: Self.hex(token),
            apnsEnvironment: apnsEnvironment
        )
        do {
            let response: APIResponse<LiveActivityTokenRegistered> = try await api.post(MeEndpoint.liveActivityTokens, body: body)
            return WireDate.date(from: response.data.expiresAt)
        } catch APIError.serverError(404, _) {
            return nil
        }
    }

    /// L'hexadécimal minuscule qu'APNs attend et que la passerelle valide (`^[0-9a-f]{32,1024}$`).
    static func hex(_ token: Data) -> String {
        token.map { String(format: "%02x", $0) }.joined()
    }
}

struct LiveActivityTokenRegistration: Encodable {
    let kind: String
    let subjectUserId: String
    let token: String
    let apnsEnvironment: String
}

struct LiveActivityTokenRegistered: Decodable {
    let expiresAt: String
}
