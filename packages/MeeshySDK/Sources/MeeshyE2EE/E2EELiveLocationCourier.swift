import Foundation

/// La remise par paire d'une clé ou d'un arrêt de position en direct (#24660, lot 3b-2) : un signal rangé chez chaque
/// appareil de la conversation, SANS réveil (`wake: false`), par la route unique des signaux. Elle rend les appareils
/// que Sesame a acceptés : ce sont eux, et eux seuls, à qui les points de l'époque s'adressent.
public protocol E2EELiveLocationCourier: Sendable {
    func deliver(_ signal: E2EELiveLocationSignal, conversationId: String, to peerUserId: String) async throws -> E2EELiveLocationAudience
}

/// La remise par le scelleur des messages : même file, même remplissage, même résolution Sesame qu'un signal.
///
/// Sesame exige l'ensemble EXACT des appareils de la conversation (409 `E2EE_DEVICES_MISMATCH`) : la clé part donc
/// aussi vers un appareil qui n'a pas déclaré `live-location-v1`. Un client antérieur la range comme un signal d'un
/// genre inconnu, qui ne garde que son genre — jamais la distribution —, et ne reçoit aucun point.
public final class E2EELiveLocationPairwiseCourier: E2EELiveLocationCourier {
    private let sealer: E2EEMessageSealer
    private let transport: any E2EESignalTransporting

    public init(sealer: E2EEMessageSealer, transport: any E2EESignalTransporting) {
        self.sealer = sealer
        self.transport = transport
    }

    public func deliver(_ signal: E2EELiveLocationSignal, conversationId: String, to peerUserId: String) async throws -> E2EELiveLocationAudience {
        let plaintext = try signal.encoded()
        let transport = transport
        return try await sealer.sealAndDeliver(plaintext: plaintext, to: peerUserId) { sealed in
            _ = try await transport.relay(sealed, conversationId: conversationId, wake: false)
            return E2EELiveLocationAudience(sealed)
        }
    }
}
