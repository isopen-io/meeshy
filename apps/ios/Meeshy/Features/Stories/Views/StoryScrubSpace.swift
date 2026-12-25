import SwiftUI

/// Espace de coordonnées commun du système scrub du story viewer : posé sur le
/// ZStack racine du canvas, il aligne les cadres publiés par les tuiles des
/// barres, la position du doigt du DragGesture et le rendu du vol.
nonisolated enum StoryScrubSpace {
    static let name = "storyViewerScrubSpace"
}

/// Cadre du bouton cœur dans `StoryScrubSpace` — cible du vol de réaction.
/// Publié par le bouton (Sidebar), lu par le viewer pour l'overlay de vol.
nonisolated struct StoryHeartFrameKey: PreferenceKey {
    nonisolated static let defaultValue: CGRect = .zero
    static func reduce(value: inout CGRect, nextValue: () -> CGRect) {
        let next = nextValue()
        if next != .zero { value = next }
    }
}
