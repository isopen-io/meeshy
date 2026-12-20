import Foundation
import MeeshySDK

/// L'état de l'interrupteur unique « Mode fantôme » (#25125) : les six traces ET la position. Il n'est stocké nulle
/// part — un drapeau à lui mentirait dès qu'un réglage bouge seul — et se lit dans ce que chaque réglage dit.
///
/// La position en fait partie : masquée, elle n'est plus émise vers personne, sauf vers un Sang qui tient l'accord au
/// palier (#25213, #25222), et aucun client ne le recueille encore (#20362).
nonisolated enum GhostModeSwitch {
    static let settingsCount = TraceKind.allCases.count + 1

    static func retained(traces: Int, positionMasked: Bool) -> Int {
        traces + (positionMasked ? 1 : 0)
    }

    static func state(retainedTraces: Int, positionMasked: Bool) -> TraceGhostState {
        switch retained(traces: retainedTraces, positionMasked: positionMasked) {
        case 0: return .off
        case settingsCount: return .on
        default: return .partial
        }
    }
}
