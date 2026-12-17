import Foundation

/// **Ce que lit l'appelant avant le décroché** (#24183) : l'état réel de l'appel, jamais une minuterie
/// seule. `.ringing(isOutgoing: true)` = l'autre appareil n'est pas encore joint ; `.offering` = il
/// sonne (l'appelé rejoint dès la sonnerie, avant tout geste).
enum CallOutgoingStatus: Equatable {
    case calling
    case waiting
    case ringing

    static func of(state: CallState, waitedLong: Bool) -> Self {
        if case .offering = state { return .ringing }
        return waitedLong ? .waiting : .calling
    }

    var text: String {
        switch self {
        case .calling: return String(localized: "call.outgoing.ringing", defaultValue: "Appel…", bundle: .main)
        case .waiting: return String(localized: "call.outgoing.waiting", defaultValue: "En attente du correspondant…", bundle: .main)
        case .ringing: return String(localized: "call.pill.status.ringing", defaultValue: "Sonnerie…", bundle: .main)
        }
    }

    var hint: String? {
        guard case .waiting = self else { return nil }
        return String(localized: "call.outgoing.waiting.hint", defaultValue: "Le correspondant n'a pas encore répondu.", bundle: .main)
    }
}
