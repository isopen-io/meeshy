import Foundation

/// #24128 — ce que la vignette de l'appel réduit montre, et rien d'autre :
/// l'image de l'autre (sa vidéo, sinon son avatar), MA caméra en incrustation
/// quand elle est allumée et seulement alors, l'icône du partage quand je
/// partage mon écran (son toucher propose de l'arrêter), et le micro coupé de
/// l'autre. Ni nom, ni durée, ni qualité de connexion : #24308 — celle-ci se lit
/// dans « Qualité de l'appel » en plein écran et sur le bandeau du haut.
struct CallReducedFrame: Equatable, Sendable {
    let showsSelfInset: Bool
    let showsShareBadge: Bool
    let abnormal: CallStateIcon?

    static func resolve(
        isLocalVideoEnabled: Bool,
        hasLocalVideoTrack: Bool,
        isLocalVideoSuspended: Bool,
        isSharingScreen: Bool,
        isPeerMuted: Bool
    ) -> CallReducedFrame {
        CallReducedFrame(
            showsSelfInset: isLocalVideoEnabled && hasLocalVideoTrack && !isLocalVideoSuspended,
            showsShareBadge: isSharingScreen,
            abnormal: isPeerMuted ? .peerMuted : nil
        )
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
