import Combine
import Foundation
import SocketIO

// « Tu es où ? » (#23175) sur la socket de messages : `location:asked` (à moi) et `location:ask-answered` (au
// demandeur), dans la room `user:<id>`.

public extension Notification.Name {
    /// `location:asked` — l'objet est un `LocationAsked` : quelqu'un demande où je suis.
    static let locationAsked = Notification.Name("me.meeshy.locationAsked")
    /// `location:ask-answered` — l'objet est un `LocationAskAnswered` : la réponse à MA demande.
    static let locationAskAnswered = Notification.Name("me.meeshy.locationAskAnswered")
}

/// Les deux flux de « Tu es où ? », typés.
public enum LocationAskEvents {
    public static var asked: AnyPublisher<LocationAsked, Never> { publisher(.locationAsked) }
    public static var answered: AnyPublisher<LocationAskAnswered, Never> { publisher(.locationAskAnswered) }

    private static func publisher<Event>(_ name: Notification.Name) -> AnyPublisher<Event, Never> {
        NotificationCenter.default.publisher(for: name)
            .compactMap { $0.object as? Event }
            .eraseToAnyPublisher()
    }
}

extension MessageSocketRoutes {

    static func locationAsk(_ m: MessageSocketManager) -> [SocketInboundRoute] {
        [
            m.route(.locationAsked, LocationAsked.self) { _, event in
                NotificationCenter.default.post(name: .locationAsked, object: event)
            },
            m.route(.locationAskAnswered, LocationAskAnswered.self) { _, event in
                NotificationCenter.default.post(name: .locationAskAnswered, object: event)
            },
        ]
    }
}

/// Qui porte « Tu es où ? » et sa réponse jusqu'à la passerelle : la socket quand elle est connectée, sinon REST.
public protocol LocationAskSending: Sendable {
    /// `location:ask` — `own` est MA position exacte ; `nil` quand elle ne part pas (refus, fantôme, pas de relevé).
    func ask(userId: String, own: LocationAskPosition?) async -> LocationAskOutcome
    /// `location:ask-answer` — Oui avec ma position, ou Non sans rien.
    func answer(askId: String, answer: LocationAskAnswer, position: LocationAskPosition?) async -> LocationAskAnswerOutcome
}

public final class LocationAskSocketSender: LocationAskSending {
    public static let shared = LocationAskSocketSender(manager: .shared, rest: LocationAskService.shared)

    private let manager: MessageSocketManager
    private let rest: LocationAskServiceProviding

    init(manager: MessageSocketManager, rest: LocationAskServiceProviding) {
        self.manager = manager
        self.rest = rest
    }

    public func ask(userId: String, own: LocationAskPosition?) async -> LocationAskOutcome {
        guard let socket = manager.socket, socket.status == .connected else { return await rest.ask(userId: userId, own: own) }
        let ack = await socket.emitWithAck(
            .locationAsk, LocationAskBody(own: own).socketPayload(userId: userId),
            as: AskAck.self, payloadAt: .data, timingOutAfter: 10
        )
        guard let outcome = Self.askOutcome(ack) else { return await rest.ask(userId: userId, own: own) }
        return outcome
    }

    public func answer(askId: String, answer: LocationAskAnswer,
                       position: LocationAskPosition?) async -> LocationAskAnswerOutcome {
        guard let socket = manager.socket, socket.status == .connected else {
            return await rest.answerAsk(askId: askId, answer: answer, position: position)
        }
        let ack = await socket.emitWithAck(
            .locationAskAnswer, LocationAskAnswerBody(answer: answer, position: position).socketPayload(askId: askId),
            as: AnswerAck.self, payloadAt: .data, timingOutAfter: 10
        )
        guard let outcome = Self.answerOutcome(ack) else {
            return await rest.answerAsk(askId: askId, answer: answer, position: position)
        }
        return outcome
    }

    /// L'accusé lu ; `nil` quand la socket n'a pas répondu à temps : la demande repasse alors par REST.
    static func askOutcome(_ ack: SocketAck<AskAck>) -> LocationAskOutcome? {
        switch ack {
        case .accepted(let payload):
            return .asked(askId: payload.askId ?? "", at: payload.askedAt.flatMap(WireDate.date(from:)) ?? Date())
        case .acceptedWithoutPayload, .undecodable: return .asked(askId: "", at: Date())
        case .timedOut: return nil
        case .refused(let refusal): return LocationAskOutcome.refused(code: refusal.code ?? refusal.errorCode, statusCode: 0)
        }
    }

    static func answerOutcome(_ ack: SocketAck<AnswerAck>) -> LocationAskAnswerOutcome? {
        switch ack {
        case .accepted(let payload): return .answered(at: payload.answeredAt.flatMap(WireDate.date(from:)) ?? Date())
        case .acceptedWithoutPayload, .undecodable: return .answered(at: Date())
        case .timedOut: return nil
        case .refused(let refusal):
            return LocationAskAnswerOutcome.refused(code: refusal.code ?? refusal.errorCode, statusCode: 0)
        }
    }

    struct AskAck: Decodable, Sendable { let askId: String?; let askedAt: String? }
    struct AnswerAck: Decodable, Sendable { let answeredAt: String? }
}
