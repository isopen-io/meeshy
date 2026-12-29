import Foundation
import os

/// `presence:app-state` de la socket de messages : l'app dit si elle est au PREMIER PLAN, et la passerelle choisit, à
/// chaque appel entrant, entre la sonnerie dans l'app (socket) et la poussée VoIP (CallKit) — une app en arrière-plan
/// garde sa socket une quarantaine de secondes sans pouvoir sonner. L'état vit PAR SOCKET : il est redit à chaque
/// connexion.
///
/// Tant que l'app n'a rien dit, rien ne part. Un appel VoIP ou un talkie réveille le processus et connecte sa socket sans
/// qu'aucun écran ne soit ouvert : se dire au premier plan ferait sonner l'appel suivant dans une app que personne ne
/// regarde. Une socket muette vaut l'arrière-plan pour la sonnerie, et `applicationBecameActive` parle à l'ouverture.
///
/// La passerelle ACCUSE l'état une fois appliqué au compte de la socket (#26647). `NOT_AUTHENTICATED` : il est arrivé
/// avant la fin de l'authentification, la sonnerie n'en tient pas compte, et il est redit UNE fois, à `authenticated`.
/// `success` répond pour la PRÉSENCE du compte. La sonnerie lit l'état par un autre chemin, qui n'accuse rien et se tait
/// au-delà de 30 déclarations par minute : l'accusé ne prouve pas qu'elle l'a retenu.
/// Sans accusé dans le délai (passerelle antérieure, socket endormie), rien ne repart : la connexion suivante redira
/// l'état. Même rôle que `AppStatePresenceReporter.kt` (Android) et `app-state-presence.ts` (web).
///
/// La socket se donne UNE fois, à sa connexion : tout ce qui suit (changement d'état, reprise) part sur elle, sans
/// qu'un appelant ait à la redonner. Elle est tenue FAIBLEMENT : le gestionnaire en reste seul propriétaire.
final class AppStatePresenceReporter: Sendable {
    static let acknowledgementDelay: Double = 3
    static let notAuthenticated = "NOT_AUTHENTICATED"

    /// Ce que la connexion courante a appris de sa déclaration : un refus et `authenticated` arrivent dans un ordre ou
    /// dans l'autre, et l'état n'est redit qu'à leur rencontre.
    private enum Standing {
        case silent
        case refused
        case authenticated
        case restated
    }

    private struct State {
        /// `nil` tant que l'app n'a rien dit.
        var foreground: Bool?
        var connection = 0
        var standing = Standing.silent
        weak var emitter: (any SocketAckEmitting)?

        var statement: Statement? {
            foreground.map { Statement(foreground: $0, connection: connection, emitter: emitter) }
        }

        /// Ce que la socket précédente avait appris tombe avec elle.
        mutating func bind(to socket: (any SocketAckEmitting)?) {
            connection += 1
            standing = .silent
            emitter = socket
        }
    }

    private struct Statement {
        let foreground: Bool
        let connection: Int
        let emitter: (any SocketAckEmitting)?
    }

    private let state = Locked(uncheckedState: State())

    /// Le dernier état dit par l'app ; `nil` tant qu'elle n'a rien dit.
    var declared: Bool? { state.mutateUnchecked { known in known.foreground } }

    /// L'app change d'état : il part tout de suite, et il est retenu pour les connexions suivantes.
    func declare(_ foreground: Bool) {
        let statement = state.mutateUnchecked { (known: inout State) -> Statement? in
            known.foreground = foreground
            return known.statement
        }
        emit(statement)
    }

    /// Une socket fraîche ne sait rien : le dernier état dit lui est redit.
    func connected(on emitter: (any SocketAckEmitting)?) {
        let statement = state.mutateUnchecked { (known: inout State) -> Statement? in
            known.bind(to: emitter)
            return known.statement
        }
        emit(statement)
    }

    /// La socket est démontée : l'état dit d'ici la suivante est retenu, jamais remis à celle qui s'en va.
    func disconnected() {
        state.mutateUnchecked { known in known.bind(to: nil) }
    }

    /// L'état part-il sur cette socket ?
    func isBound(to socket: any SocketAckEmitting) -> Bool {
        state.mutateUnchecked { known in known.emitter === socket }
    }

    /// `authenticated` : la passerelle connaît maintenant le compte de la socket.
    func authenticated(_ data: [Any]) {
        guard (data.first as? [String: Any])?["success"] as? Bool == true else { return }
        restate(onMeeting: .authenticated, from: nil)
    }

    private func emit(_ statement: Statement?) {
        guard let statement else { return }
        let payload: [String: Bool] = ["foreground": statement.foreground]
        let connection = statement.connection
        statement.emitter?.sendAck(
            SocketEvent.presenceAppState.rawValue, payload, timeout: AppStatePresenceReporter.acknowledgementDelay
        ) { [weak self] items in
            let ack = SocketAck<SocketAckNoPayload>.parse(items.first, payloadAt: .none)
            guard case .refused(let refusal) = ack, refusal.code == AppStatePresenceReporter.notAuthenticated else { return }
            self?.restate(onMeeting: .refused, from: connection)
        }
    }

    /// `connection` nomme la connexion qui a reçu le refus : celui d'une connexion passée ne dit rien de la courante.
    private func restate(onMeeting news: Standing, from connection: Int?) {
        let due = state.mutateUnchecked { (known: inout State) -> Statement? in
            guard connection == nil || connection == known.connection else { return nil }
            switch (known.standing, news) {
            case (.silent, _):
                known.standing = news
                return nil
            case (.refused, .authenticated), (.authenticated, .refused):
                known.standing = .restated
                return known.statement
            default:
                return nil
            }
        }
        guard let due else { return }
        Logger.socket.info("MessageSocket: app state refused before authentication — restated now that the socket is authenticated")
        emit(due)
    }
}
