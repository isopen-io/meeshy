import SwiftUI
import MeeshyUI

/// **L'appel de CET appareil, tel que les surfaces qui annoncent un appel en cours le lisent**
/// (#24185). Posé une seule fois à la racine (`CallPresentationLayer`), il descend par
/// l'environnement : la ligne de liste et la bulle du fil comparent leur conversation ou leur
/// `callId` sans observer l'appel elles-mêmes.
nonisolated struct ActiveCallIdentity: Equatable, Sendable {
    let callId: String?
    let conversationId: String?
    let state: CallState

    static let none = ActiveCallIdentity(callId: nil, conversationId: nil, state: .idle)

    /// Ce que l'appareil est, face à un appel qu'une surface annonce.
    enum Presence: Equatable, Sendable {
        /// L'appareil n'y est pas : la surface propose de le rejoindre.
        case notIn
        /// L'appareil y est : la surface le dit, et le geste ramène l'écran d'appel.
        case inTheCall
        /// L'appareil sonne pour cet appel : le bandeau porte la réponse, la surface ne propose rien.
        case ringingHere
        /// L'appel vient de finir sur l'appareil (#24323) : la liste garde encore l'appel en cours du serveur une
        /// fraction de seconde, et proposer de le joindre serait faux. La surface ne propose rien.
        case endedHere

        /// La ligne de liste montre sa pastille (« Dedans » ou « Joindre ») : ni pendant la sonnerie, ni juste après la fin.
        var showsListChip: Bool { self == .inTheCall || self == .notIn }
    }

    func presence(callId: String) -> Presence {
        presence(matches: self.callId == callId)
    }

    func presence(conversationId: String) -> Presence {
        presence(matches: self.conversationId == conversationId)
    }

    private func presence(matches: Bool) -> Presence {
        guard matches else { return .notIn }
        if state.isEnded { return .endedHere }
        guard state.isActive else { return .notIn }
        if case .ringing(isOutgoing: false) = state { return .ringingHere }
        return .inTheCall
    }
}

nonisolated extension ActiveCallIdentity.Presence {
    /// Le fond de la pastille de ligne : le vert de « Dedans » (informatif), la couleur primaire de « Joindre ».
    var listChipFill: Color { self == .inTheCall ? MeeshyColors.success : MeeshyColors.brandPrimary }

    /// Le mot de la pastille, lisible sur son fond (#26823) : l'encre d'un aplat d'appel, blanche hors du vert.
    var listChipInk: Color { CallBannerContrast.glyphInk(onSolid: listChipFill) }
}

extension ActiveCallIdentity {
    @MainActor
    init(of manager: CallManager?) {
        guard let manager, manager.callState.isActive || manager.callState.isEnded else {
            self = .none
            return
        }
        self.init(callId: manager.currentCallId, conversationId: manager.conversationId, state: manager.callState)
    }
}

private struct ActiveCallIdentityKey: EnvironmentKey {
    static let defaultValue = ActiveCallIdentity.none
}

extension EnvironmentValues {
    var activeCallIdentity: ActiveCallIdentity {
        get { self[ActiveCallIdentityKey.self] }
        set { self[ActiveCallIdentityKey.self] = newValue }
    }
}

/// Les mots d'un appel dans lequel on est déjà.
enum LiveCallSelfCopy {
    static var inTheCall: String {
        String(localized: "call.live.self.in", defaultValue: "Vous êtes dans l'appel", bundle: .main)
    }

    /// #24305 — la pastille de la ligne de liste, un mot : « Dedans » (informatif, vert de la ligne) quand on
    /// y est, « Joindre » (actionnable, couleur primaire) sinon. VoiceOver garde la phrase (`inTheCall`).
    static var inTheCallShort: String {
        String(localized: "call.list.inside", defaultValue: "Dedans", bundle: .main)
    }

    static var enter: String {
        String(localized: "call.list.enter", defaultValue: "Joindre", bundle: .main)
    }

    static var backHint: String {
        String(localized: "call.live.self.back.a11y", defaultValue: "Touchez deux fois pour revenir à l'appel", bundle: .main)
    }
}
