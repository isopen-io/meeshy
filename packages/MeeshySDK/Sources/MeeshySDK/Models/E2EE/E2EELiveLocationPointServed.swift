import Foundation

/// Un point de position en direct chiffré, servi en temps réel par `e2ee:live-location-point` (#24660) à la room
/// d'une génération qui a déclaré `live-location-v1`. Aucun identifiant : rien n'est rangé ni acquitté côté serveur,
/// et un point perdu se rattrape au suivant. `senderUserId` et `senderDeviceId` sont ce que la passerelle DÉCLARE :
/// ils ne désignent que la Sender Key à essayer, la signature libsignal décide.
public struct E2EELiveLocationPointServed: Codable, Equatable, Sendable {
    public let conversationId: String
    public let senderUserId: String
    public let senderDeviceId: UInt32
    /// Le `SenderKeyMessage` en base64.
    public let body: String
    public let relayedAt: String

    public init(conversationId: String, senderUserId: String, senderDeviceId: UInt32, body: String, relayedAt: String) {
        self.conversationId = conversationId
        self.senderUserId = senderUserId
        self.senderDeviceId = senderDeviceId
        self.body = body
        self.relayedAt = relayedAt
    }
}
