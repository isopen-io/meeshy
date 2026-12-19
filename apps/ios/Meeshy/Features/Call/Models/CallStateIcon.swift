import Foundation

/// #24129 — un état de l'appel qui se dit par une ICÔNE seule : micro coupé (le
/// mien ou celui de l'autre), réseau absent, reconnexion, serveur perdu,
/// haut-parleur. La phrase entière n'est plus écrite à l'écran ; elle reste le
/// libellé que VoiceOver lit (`accessibilityLabel`, avec les mots de l'écran
/// d'appel dans `CallView+Connected.swift`).
enum CallStateIcon: Equatable, CaseIterable, Sendable {
    case reconnecting
    case networkLost
    case signalingDegraded
    case muted
    case peerMuted
    case speaker

    /// La teinte de l'icône, que la vue traduit en couleur sémantique.
    enum Tone: Equatable, Sendable {
        case warning
        case error
        case neutral
        case info
    }

    var symbol: String {
        switch self {
        case .reconnecting: return "arrow.triangle.2.circlepath"
        case .networkLost: return "wifi.exclamationmark"
        case .signalingDegraded: return "antenna.radiowaves.left.and.right.slash"
        case .muted: return "mic.slash.fill"
        case .peerMuted: return "mic.slash"
        case .speaker: return "speaker.wave.3.fill"
        }
    }

    var tone: Tone {
        switch self {
        case .reconnecting, .networkLost, .signalingDegraded: return .warning
        case .muted: return .error
        case .peerMuted: return .neutral
        case .speaker: return .info
        }
    }

    /// Les états de la rangée sous la durée, dans l'ordre où ils se lisent.
    static func statusRow(
        isReconnecting: Bool,
        isMuted: Bool,
        isPeerMuted: Bool,
        isSpeaker: Bool,
        isSignalingDegraded: Bool
    ) -> [CallStateIcon] {
        [
            isReconnecting ? .reconnecting : nil,
            isMuted ? .muted : nil,
            isPeerMuted ? .peerMuted : nil,
            isSpeaker ? .speaker : nil,
            isSignalingDegraded ? .signalingDegraded : nil,
        ].compactMap { $0 }
    }
}
