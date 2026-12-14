import Foundation
import SocketIO

/// Le verdict d'un démarrage de partage en direct (#23812), lu sur l'accusé de `location:live-start`.
///
/// La passerelle refuse un démarrage pour plusieurs raisons (débit, non-participant, conversation close ou chiffrée de
/// bout en bout, mineur dans Global, audience non prouvée). Tant qu'elle n'a pas dit oui, l'appareil ne suit rien.
public enum LiveLocationStartVerdict: Sendable, Equatable {
    case started
    /// `code` : le code de refus servi (`E2EE_PLAINTEXT_REFUSED`, …), `nil` quand il n'y en a pas.
    case refused(code: String?)
    /// Pas de socket connectée : rien n'est parti.
    case offline
    /// L'accusé n'est pas revenu à temps : la passerelle a PU ouvrir le partage. L'émetteur l'arrête par prudence.
    case unconfirmed

    static func read(_ ack: SocketAck<SocketAckNoPayload>) -> LiveLocationStartVerdict {
        switch ack {
        case .accepted, .acceptedWithoutPayload:
            return .started
        case .refused(let refusal):
            return .refused(code: refusal.code ?? refusal.errorCode)
        case .undecodable, .timedOut:
            return .unconfirmed
        }
    }
}

/// `location:live-start` AVEC son accusé : le seul démarrage qu'un émetteur qui va suivre l'appareil peut croire.
/// Un type à part, sur la socket de messages, qui n'en grossit pas (même forme que `SharedLocationSocketEmitter`).
final class LiveLocationStartEmitter: Sendable {
    static let shared = LiveLocationStartEmitter(manager: .shared)

    /// Un accusé qui tarde au-delà, la socket est tenue pour tombée.
    static let ackTimeout: Double = 8

    private let manager: MessageSocketManager

    init(manager: MessageSocketManager) {
        self.manager = manager
    }

    func start(_ payload: LiveLocationStartPayload) async -> LiveLocationStartVerdict {
        guard let socket = manager.socket, socket.status == .connected else { return .offline }
        guard let body = Self.body(payload) else { return .refused(code: nil) }
        let ack = await socket.emitWithAck(
            .locationLiveStart,
            body,
            as: SocketAckNoPayload.self,
            payloadAt: .none,
            timingOutAfter: Self.ackTimeout
        )
        return .read(ack)
    }

    private static func body(_ payload: LiveLocationStartPayload) -> [String: Any]? {
        guard let data = try? JSONEncoder().encode(payload) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }
}
