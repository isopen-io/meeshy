import Foundation
import MeeshySDK

/// Un appareil destinataire d'un point : la MÊME liste que Sesame exige pour un signal par paire.
public struct E2EELiveLocationRecipient: Codable, Hashable, Sendable {
    public let userId: String
    public let deviceId: UInt32
    public let registrationId: UInt32

    public init(userId: String, deviceId: UInt32, registrationId: UInt32) {
        self.userId = userId
        self.deviceId = deviceId
        self.registrationId = registrationId
    }
}

/// Les appareils qui ont reçu la clé d'une époque : ceux à qui ses points s'adressent.
public struct E2EELiveLocationAudience: Equatable, Sendable {
    public let recipients: [E2EELiveLocationRecipient]
    public let unapprovedOwnDevices: [UInt32]

    public init(recipients: [E2EELiveLocationRecipient], unapprovedOwnDevices: [UInt32]) {
        self.recipients = recipients
        self.unapprovedOwnDevices = unapprovedOwnDevices
    }

    /// Les destinataires d'une remise par paire que Sesame a acceptée.
    init(_ sealed: E2EESealedMessage) {
        self.init(
            recipients: sealed.envelopes.map {
                E2EELiveLocationRecipient(userId: $0.userId, deviceId: $0.deviceId, registrationId: $0.registrationId)
            },
            unapprovedOwnDevices: sealed.unapprovedOwnDevices
        )
    }
}

/// Le corps de `POST /e2ee/conversations/:id/live-location/points` (`e2eeLiveLocationPointRequestSchema`) : le
/// `SenderKeyMessage` en base64 et la liste des appareils, rien d'autre — ni le genre, ni la conversation en clair.
public struct E2EELiveLocationPointRequestBody: Encodable, Equatable, Sendable {
    public let senderDeviceId: UInt32
    public let body: String
    public let recipients: [E2EELiveLocationRecipient]
    public let unapprovedOwnDevices: [UInt32]

    public init(senderDeviceId: UInt32, sealed: Data, audience: E2EELiveLocationAudience) {
        self.senderDeviceId = senderDeviceId
        self.body = sealed.base64EncodedString()
        self.recipients = audience.recipients
        self.unapprovedOwnDevices = audience.unapprovedOwnDevices
    }

    private enum CodingKeys: String, CodingKey {
        case protocolName = "protocol"
        case senderDeviceId, body, recipients, unapprovedOwnDevices
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(E2EEWire.libsignalProtocol, forKey: .protocolName)
        try container.encode(senderDeviceId, forKey: .senderDeviceId)
        try container.encode(body, forKey: .body)
        try container.encode(recipients, forKey: .recipients)
        try container.encode(unapprovedOwnDevices, forKey: .unapprovedOwnDevices)
    }
}

/// Ce que la passerelle rend d'un point relayé : le nombre d'appareils de la liste (capables ou non).
public struct E2EELiveLocationPointReceipt: Decodable, Equatable, Sendable {
    public let recipients: Int
}

/// Ce que dit la sonde `GET /e2ee/relay-features`.
public enum E2EELiveLocationRelayAvailability: Equatable, Sendable {
    /// La passerelle relaie les points.
    case offered
    /// La passerelle répond, et ne relaie pas les points (404 : une passerelle antérieure, ou un drapeau à 0).
    case notOffered
}

struct E2EERelayFeaturesBody: Decodable {
    let liveLocationPoints: Int?
}

/// Le transport des points (#24660, lot 3b-2) : le relais REST, et la sonde qui dit si la passerelle le sert. Un refus
/// Sesame (409) remonte en `E2EEDevicesMismatch` : la liste d'appareils a changé, la clé doit tourner.
public protocol E2EELiveLocationPointTransporting: Sendable {
    func relay(_ point: E2EELiveLocationPointRequestBody, conversationId: String) async throws -> E2EELiveLocationPointReceipt
    /// `notOffered` sur un 404 seulement ; une panne réseau ou un 5xx LÈVE : on ne sait pas, on réessaiera.
    func probe() async throws -> E2EELiveLocationRelayAvailability
}

public final class E2EELiveLocationRelayClient: E2EELiveLocationPointTransporting {
    private let api: any APIClientProviding

    public init(api: any APIClientProviding = APIClient.shared) {
        self.api = api
    }

    public func relay(_ point: E2EELiveLocationPointRequestBody, conversationId: String) async throws -> E2EELiveLocationPointReceipt {
        do {
            let response: APIResponse<E2EELiveLocationPointReceipt> = try await api.post(
                E2EeEndpoint.conversationsByConversationIdLiveLocationPoints(conversationId: conversationId), body: point
            )
            return response.data
        } catch MeeshyError.rejected(let rejection) {
            if let mismatch = rejection.e2eeMismatch { throw mismatch }
            throw MeeshyError.rejected(rejection)
        }
    }

    public func probe() async throws -> E2EELiveLocationRelayAvailability {
        do {
            let response: APIResponse<E2EERelayFeaturesBody> = try await api.request(E2EeEndpoint.relayFeatures)
            return (response.data.liveLocationPoints ?? 0) >= 1 ? .offered : .notOffered
        } catch MeeshyError.rejected(let rejection) where rejection.statusCode == 404 {
            return .notOffered
        }
    }
}
