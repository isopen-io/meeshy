import SwiftUI

/// L'ouverture du plein écran, dite au lecteur d'écran quand aucun pourcentage ne la porte (#21694).
struct AudioFullscreenAccessibilityAction: ViewModifier {
    let open: (() -> Void)?

    func body(content: Content) -> some View {
        if let open {
            content.accessibilityAction(named: Text(String(localized: "media.audio.open.fullscreen.action",
                                                           defaultValue: "Ouvrir en plein écran", bundle: .module)),
                                        open)
        } else {
            content
        }
    }
}
