import Foundation
import os

/// `presence:app-state` de la socket de messages : l'app dit si elle est au PREMIER PLAN, et la passerelle choisit, à
/// chaque appel entrant, entre la sonnerie dans l'app (socket) et la poussée VoIP (CallKit) — une app en arrière-plan
/// garde sa socket une quarantaine de secondes sans pouvoir sonner. L'état vit PAR SOCKET : il est redit à chaque
/// connexion, et vaut « premier plan » tant que l'app n'a rien dit, une socket ne se connectant qu'app ouverte.
///
/// La passerelle ACCUSE l'état une fois appliqué au compte de la socket (#26647). `NOT_AUTHENTICATED` : il est arrivé
/// avant la fin de l'authentification, la sonnerie n'en tient pas compte, et il est redit UNE fois, à `authenticated`.
/// Sans accusé dans le délai (passerelle antérieure, socket endormie), rien ne repart : la connexion suivante redira
/// l'état. Même rôle que `AppStatePresenceReporter.kt` (Android) et `app-state-presence.ts` (web).
final class AppStatePresenceReporter: Sendable {
    static let acknowledgementDelay: Double = 3
    static let notAuthenticated = "NOT_AUTHENTICATED"

    /// Ce que la connexion courante a appris de sa déclaration : un refus et `authenticated` arrivent dans un ordre ou
    /// dans l'autre, et l'état n'est redit qu'à leur rencontre.
    private enum Standing: Sendable {
        case silent
        case refused
        case authenticated
        case restated
    }

    private struct State: Sendable {
        var foreground = true
        var connection = 0
        var standing = Standing.silent
    }

    private struct Statement: Sendable {
        let foreground: Bool
        let connection: Int
    }

    private let state = Locked(State())

    /// L'app change d'état : il part tout de suite, et il est retenu pour les connexions suivantes.
    func declare(_ foreground: Bool, on emitter: (any SocketAckEmitting)?) {
        let statement = state.mutate { (known: inout State) -> Statement in
            known.foreground = foreground
            return Statement(foreground: foreground, connection: known.connection)
        }
        emit(statement, on: emitter)
    }

    /// Une socket fraîche ne sait rien : le dernier état dit lui est redit, et ce que la précédente avait appris tombe.
    func connected(on emitter: (any SocketAckEmitting)?) {
        let statement = state.mutate { (known: inout State) -> Statement in
            known.connection += 1
            known.standing = .silent
            return Statement(foreground: known.foreground, connection: known.connection)
        }
        emit(statement, on: emitter)
    }

    /// `authenticated` : la passerelle connaît maintenant le compte de la socket.
    func authenticated(_ data: [Any], on emitter: (any SocketAckEmitting)?) {
        guard (data.first as? [String: Any])?["success"] as? Bool == true else { return }
        restate(onMeeting: .authenticated, from: nil, on: emitter)
    }

    private func emit(_ statement: Statement, on emitter: (any SocketAckEmitting)?) {
        let payload: [String: Bool] = ["foreground": statement.foreground]
        emitter?.sendAck(
            SocketEvent.presenceAppState.rawValue, payload, timeout: AppStatePresenceReporter.acknowledgementDelay
        ) { [weak self, weak emitter] items in
            let ack = SocketAck<SocketAckNoPayload>.parse(items.first, payloadAt: .none)
            guard case .refused(let refusal) = ack, refusal.code == AppStatePresenceReporter.notAuthenticated else { return }
            self?.restate(onMeeting: .refused, from: statement.connection, on: emitter)
        }
    }

    /// `connection` nomme la connexion qui a reçu le refus : celui d'une connexion passée ne dit rien de la courante.
    private func restate(onMeeting news: Standing, from connection: Int?, on emitter: (any SocketAckEmitting)?) {
        let due = state.mutate { (known: inout State) -> Statement? in
            guard connection == nil || connection == known.connection else { return nil }
            switch (known.standing, news) {
            case (.silent, _):
                known.standing = news
                return nil
            case (.refused, .authenticated), (.authenticated, .refused):
                known.standing = .restated
                return Statement(foreground: known.foreground, connection: known.connection)
            default:
                return nil
            }
        }
        guard let due else { return }
        Logger.socket.info("MessageSocket: app state refused before authentication — restated now that the socket is authenticated")
        emit(due, on: emitter)
    }
}
