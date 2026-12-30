import MeeshySDK
import MeeshyUI
import SwiftUI

/// **Ce qu'un code protège ne se lit pas dans le sélecteur d'apps** (#26800) : iOS y photographie l'écran, liste ou fil
/// ouverts. Un fond opaque les couvre dès que la fenêtre n'est plus au premier plan. Posé PAR-DESSUS le contenu, jamais
/// comme un effet sur lui.
struct ProtectedContentCover: View {
    /// Lu en quittant le premier plan : un code posé pendant que l'écran était ouvert compte aussi.
    let isProtected: @MainActor () -> Bool
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        if Self.hides(phase: scenePhase, isProtected: isProtected()) {
            ZStack {
                ThemeManager.shared.backgroundPrimary
                Image(systemName: "lock.fill")
                    .font(MeeshyFont.relative(MeeshyFont.titleSize, weight: .semibold))
                    .foregroundStyle(.secondary)
            }
            .ignoresSafeArea()
            .accessibilityHidden(true)
        }
    }

    nonisolated static func hides(phase: ScenePhase, isProtected: Bool) -> Bool {
        isProtected && phase != .active
    }
}

/// Le fil d'une conversation à code, couvert hors du premier plan.
struct ProtectedThreadCover: ViewModifier {
    let conversationId: String

    func body(content: Content) -> some View {
        content.overlay { ProtectedContentCover { ConversationLockManager.shared.hidesContent(of: conversationId) } }
    }
}
