import Foundation

/// #24128 — ce que la vignette de l'appel réduit montre, et rien d'autre :
/// l'image de l'autre (sa vidéo, sinon son avatar), MA caméra en incrustation
/// quand elle est allumée et seulement alors, l'icône du partage quand je
/// partage mon écran (son toucher propose de l'arrêter), et une seule icône
/// d'état ANORMAL — réseau perdu, reconnexion, serveur perdu, micro de l'autre
/// coupé. Ni nom, ni durée, ni barres de signal quand tout va bien.
struct CallReducedFrame: Equatable, Sendable {
    let showsSelfInset: Bool
    let showsShareBadge: Bool
    let abnormal: CallStateIcon?

    static func resolve(
        isLocalVideoEnabled: Bool,
        hasLocalVideoTrack: Bool,
        isLocalVideoSuspended: Bool,
        isSharingScreen: Bool,
        isReconnecting: Bool,
        isNetworkLost: Bool,
        isSignalingDegraded: Bool,
        isPeerMuted: Bool
    ) -> CallReducedFrame {
        CallReducedFrame(
            showsSelfInset: isLocalVideoEnabled && hasLocalVideoTrack && !isLocalVideoSuspended,
            showsShareBadge: isSharingScreen,
            abnormal: abnormalState(
                isReconnecting: isReconnecting,
                isNetworkLost: isNetworkLost,
                isSignalingDegraded: isSignalingDegraded,
                isPeerMuted: isPeerMuted
            )
        )
    }

    /// Un seul état à la fois, le plus grave d'abord : une coupure du lien
    /// prime sur le micro de l'autre.
    private static func abnormalState(isReconnecting: Bool, isNetworkLost: Bool, isSignalingDegraded: Bool, isPeerMuted: Bool) -> CallStateIcon? {
        if isReconnecting { return .reconnecting }
        if isNetworkLost { return .networkLost }
        if isSignalingDegraded { return .signalingDegraded }
        return isPeerMuted ? .peerMuted : nil
    }

    /// Ce que VoiceOver lit de la vignette entière : la personne, l'état de
    /// l'appel, puis ce que montrent les icônes.
    func accessibilityLabel(callState: String, peerName: String?) -> String {
        let person = peerName.flatMap { $0.isEmpty ? nil : $0 }
        let parts: [String?] = [
            [callState, person].compactMap { $0 }.joined(separator: " — "),
            abnormal?.accessibilityLabel,
            showsShareBadge ? Self.sharingLabel : nil,
        ]
        return parts.compactMap { $0 }.joined(separator: ", ")
    }

    static var sharingLabel: String {
        String(localized: "call.reduced.sharing.a11y", defaultValue: "Partage d’écran en cours", bundle: .main)
    }

    static var stopShareLabel: String {
        String(localized: "call.reduced.stopShare", defaultValue: "Arrêter le partage", bundle: .main)
    }
}
