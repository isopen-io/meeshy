import Combine
import Foundation
import SocketIO

// La batterie des proches (#14147) sur la socket de messages : `battery:changed`, `battery:cleared` et
// `battery:pull-requested`, dans la room `user:<id>` (`packages/shared/types/socketio-events/battery-event-names.ts`).

public extension Notification.Name {
    /// `battery:changed` — l'objet est un `BatteryChanged`.
    static let batteryChanged = Notification.Name("me.meeshy.batteryChanged")
    /// `battery:cleared` — l'objet est un `BatteryCleared`.
    static let batteryCleared = Notification.Name("me.meeshy.batteryCleared")
    /// `battery:pull-requested` — l'objet est un `BatteryPullRequested`.
    static let batteryPullRequested = Notification.Name("me.meeshy.batteryPullRequested")
    /// `battery:asked` — l'objet est un `BatteryAsked` : quelqu'un demande si j'ai la charge.
    static let batteryAsked = Notification.Name("me.meeshy.batteryAsked")
    /// `battery:ask-answered` — l'objet est un `BatteryAskAnswered` : la réponse à MA demande.
    static let batteryAskAnswered = Notification.Name("me.meeshy.batteryAskAnswered")
}

/// Les trois flux de la batterie, typés. Un écran s'y abonne sans connaître `NotificationCenter`.
public enum BatteryEvents {
    public static var changed: AnyPublisher<BatteryChanged, Never> { publisher(.batteryChanged) }
    public static var cleared: AnyPublisher<BatteryCleared, Never> { publisher(.batteryCleared) }
    public static var pullRequested: AnyPublisher<BatteryPullRequested, Never> { publisher(.batteryPullRequested) }
    public static var asked: AnyPublisher<BatteryAsked, Never> { publisher(.batteryAsked) }
    public static var askAnswered: AnyPublisher<BatteryAskAnswered, Never> { publisher(.batteryAskAnswered) }

    private static func publisher<Event>(_ name: Notification.Name) -> AnyPublisher<Event, Never> {
        NotificationCenter.default.publisher(for: name)
            .compactMap { $0.object as? Event }
            .eraseToAnyPublisher()
    }
}

extension MessageSocketRoutes {

    static func battery(_ m: MessageSocketManager) -> [SocketInboundRoute] {
        [
            m.route(.batteryChanged, BatteryChanged.self) { _, event in
                NotificationCenter.default.post(name: .batteryChanged, object: event)
            },
            m.route(.batteryCleared, BatteryCleared.self) { _, event in
                NotificationCenter.default.post(name: .batteryCleared, object: event)
            },
            m.route(.batteryPullRequested, BatteryPullRequested.self) { _, event in
                NotificationCenter.default.post(name: .batteryPullRequested, object: event)
            },
            m.route(.batteryAsked, BatteryAsked.self) { _, event in
                NotificationCenter.default.post(name: .batteryAsked, object: event)
            },
            m.route(.batteryAskAnswered, BatteryAskAnswered.self) { _, event in
                NotificationCenter.default.post(name: .batteryAskAnswered, object: event)
            },
        ]
    }
}

// MARK: - Émettre

/// Le relevé porté par la socket quand elle est connectée, sinon par REST (`POST /me/device/battery`).
public final class BatterySocketReportSender: BatteryReportSending {
    public static let shared = BatterySocketReportSender(manager: .shared, rest: BatteryService.shared)

    private let manager: MessageSocketManager
    private let rest: BatteryServiceProviding

    init(manager: MessageSocketManager, rest: BatteryServiceProviding) {
        self.manager = manager
        self.rest = rest
    }

    public func send(_ report: BatteryReport) async -> BatteryReportOutcome {
        guard let socket = manager.socket, socket.status == .connected else { return await rest.report(report) }
        let ack = await socket.emitWithAck(
            .batteryReport, report.wirePayload, as: ReportAck.self, payloadAt: .data, timingOutAfter: 10
        )
        let outcome = Self.outcome(ack)
        return outcome == .offline ? await rest.report(report) : outcome
    }

    /// L'accusé lu : `tracked` dit si ce téléphone est celui que la passerelle suit ; une échéance vaut hors ligne
    /// (et le relevé repasse par REST).
    static func outcome(_ ack: SocketAck<ReportAck>) -> BatteryReportOutcome {
        switch ack {
        case .accepted(let payload): return payload.tracked ? .tracked : .ignored
        case .acceptedWithoutPayload: return .ignored
        case .timedOut: return .offline
        case .refused(let refusal): return BatteryService.reportOutcome(code: refusal.code)
        case .undecodable: return .refused
        }
    }

    struct ReportAck: Decodable, Sendable { let tracked: Bool }
}

// MARK: - « Tu as la charge ? »

/// Qui porte « Tu as la charge ? » et sa réponse jusqu'à la passerelle : la socket quand elle est connectée, sinon REST.
/// Une réponse partie d'une action de notification en arrière-plan passe par REST directement (`answerByREST`).
public protocol BatteryAskSending: Sendable {
    /// `battery:ask` — `own` est MON relevé, joint à la demande ; `nil` quand l'appareil ne le lit pas.
    func ask(userId: String, own: BatteryReport?) async -> BatteryAskOutcome
    /// `battery:ask-answer` — Oui ou Non, avec mon relevé : les deux réponses l'envoient une fois.
    func answer(askId: String, answer: BatteryAskAnswer, report: BatteryReport) async -> BatteryAskAnswerOutcome
}

public final class BatteryAskSocketSender: BatteryAskSending {
    public static let shared = BatteryAskSocketSender(manager: .shared, rest: BatteryService.shared)

    private let manager: MessageSocketManager
    private let rest: BatteryServiceProviding

    init(manager: MessageSocketManager, rest: BatteryServiceProviding) {
        self.manager = manager
        self.rest = rest
    }

    public func ask(userId: String, own: BatteryReport?) async -> BatteryAskOutcome {
        guard let socket = manager.socket, socket.status == .connected else { return await rest.ask(userId: userId, own: own) }
        let ack = await socket.emitWithAck(
            .batteryAsk, BatteryAskBody(own: own).socketPayload(userId: userId),
            as: AskAck.self, payloadAt: .data, timingOutAfter: 10
        )
        guard let outcome = Self.askOutcome(ack) else { return await rest.ask(userId: userId, own: own) }
        return outcome
    }

    public func answer(askId: String, answer: BatteryAskAnswer, report: BatteryReport) async -> BatteryAskAnswerOutcome {
        guard let socket = manager.socket, socket.status == .connected else {
            return await rest.answerAsk(askId: askId, answer: answer, report: report)
        }
        let ack = await socket.emitWithAck(
            .batteryAskAnswer, BatteryAskAnswerBody(answer: answer, report: report).socketPayload(askId: askId),
            as: AnswerAck.self, payloadAt: .data, timingOutAfter: 10
        )
        guard let outcome = Self.answerOutcome(ack) else {
            return await rest.answerAsk(askId: askId, answer: answer, report: report)
        }
        return outcome
    }

    /// L'accusé lu ; `nil` quand la socket n'a pas répondu à temps : la demande repasse alors par REST.
    static func askOutcome(_ ack: SocketAck<AskAck>) -> BatteryAskOutcome? {
        switch ack {
        case .accepted(let payload): return .asked(askId: payload.askId, at: WireDate.date(from: payload.askedAt) ?? Date())
        case .acceptedWithoutPayload, .undecodable: return .asked(askId: "", at: Date())
        case .timedOut: return nil
        case .refused(let refusal): return BatteryAskOutcome.refused(code: refusal.code ?? refusal.errorCode, statusCode: 0)
        }
    }

    static func answerOutcome(_ ack: SocketAck<AnswerAck>) -> BatteryAskAnswerOutcome? {
        switch ack {
        case .accepted(let payload): return .answered(at: WireDate.date(from: payload.answeredAt) ?? Date())
        case .acceptedWithoutPayload, .undecodable: return .answered(at: Date())
        case .timedOut: return nil
        case .refused(let refusal): return BatteryAskAnswerOutcome.refused(code: refusal.code ?? refusal.errorCode, statusCode: 0)
        }
    }

    struct AskAck: Decodable, Sendable { let askId: String; let askedAt: String }
    struct AnswerAck: Decodable, Sendable { let answeredAt: String }
}
