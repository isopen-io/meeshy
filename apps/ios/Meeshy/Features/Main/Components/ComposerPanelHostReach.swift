import SwiftUI
import MeeshyUI

/// **Le panneau d'ajout monte jusqu'à l'en-tête de l'hôte, puis le recouvre** (#24592).
///
/// L'hôte qui porte un en-tête (la conversation) le déclare par `composerHostHeader` : la grande
/// hauteur amène la zone — barre et panneau — jusqu'au BAS mesuré de cet en-tête, jamais à une
/// fraction arbitraire de l'écran. Au-delà, toute la galerie prend l'écran et l'en-tête s'efface
/// sous le doigt, progressivement ; redescendre, ou fermer le panneau, le rend.
nonisolated enum ComposerPanelHostReach {
    /// La place entre le bas de la barre et le bas de l'en-tête : ce que la zone peut occuper.
    static func zoneHeight(windowHeight: CGFloat, barBottomInset: CGFloat, headerBottom: CGFloat) -> CGFloat {
        max(0, windowHeight - barBottomInset - headerBottom)
    }

    /// Ce que l'en-tête cède sous le doigt, de 0 (entier) à 1 (effacé) : rien jusqu'à la grande
    /// hauteur, puis la course qui reste jusqu'au haut de la fenêtre, 1 pour 1. Sans galerie
    /// entière, la zone s'arrête sous l'en-tête et il ne cède jamais.
    static func headerYield(height: CGFloat, in detents: ComposerPanelDetents) -> CGFloat {
        guard detents.offered.contains(.gallery) else { return 0 }
        let large = detents.height(.large)
        let span = detents.reach(from: .large) - large
        guard span > 0 else { return height > large ? 1 : 0 }
        return min(max((height - large) / span, 0), 1)
    }

    /// Posé sur une détente : seule toute la galerie efface l'en-tête.
    static func headerYield(settled detent: ComposerPanelDetent) -> CGFloat {
        detent == .gallery ? 1 : 0
    }
}

/// **Panneau ouvert, la zone prend toute la largeur du viewport** (#24592) ; fermée, la barre garde ses marges.
nonisolated enum ComposerPanelSpan {
    static func horizontalInset(panelOpen: Bool, resting: CGFloat) -> CGFloat {
        panelOpen ? 0 : resting
    }
}

/// Ce que l'en-tête de l'hôte cède au panneau, que la poignée écrit et que seul l'en-tête observe :
/// à 120 Hz, ni la barre ni l'écran de la conversation ne se réévaluent.
@MainActor
final class ComposerPanelHostCover: ObservableObject {
    @Published private(set) var headerYield: CGFloat = 0

    func follow(_ yield: CGFloat) {
        guard yield != headerYield else { return }
        headerYield = yield
    }

    nonisolated deinit {}
}

/// L'en-tête que l'hôte déclare à la barre : son bas dans la fenêtre, et la boîte où la poignée écrit ce qu'il cède.
struct ComposerHostHeader {
    /// Le bas de la barre au-dessus du bas de la fenêtre, panneau ouvert : sa marge basse
    /// (`expandedComposer`), le panneau tenant la place du clavier jusqu'au bord.
    static let barBottomInset: CGFloat = MeeshySpacing.xs

    let bottom: CGFloat
    let cover: ComposerPanelHostCover

    func zoneHeight(windowHeight: CGFloat) -> CGFloat {
        ComposerPanelHostReach.zoneHeight(windowHeight: windowHeight, barBottomInset: Self.barBottomInset, headerBottom: bottom)
    }
}

private struct ComposerHostHeaderKey: EnvironmentKey {
    static let defaultValue: ComposerHostHeader? = nil
}

extension EnvironmentValues {
    var composerHostHeader: ComposerHostHeader? {
        get { self[ComposerHostHeaderKey.self] }
        set { self[ComposerHostHeaderKey.self] = newValue }
    }
}

/// L'en-tête de l'hôte cède au panneau : il glisse vers le haut en fondant (le fondu seul sous
/// « Réduire les animations »), et ne retient ni toucher ni VoiceOver une fois effacé. Le panneau
/// qui se ferme, par quelque chemin que ce soit, le rend aussitôt (`ComposerAddPanelPresence`).
struct ComposerPanelHeaderYield: ViewModifier {
    @ObservedObject var cover: ComposerPanelHostCover
    let travel: CGFloat
    let reduceMotion: Bool

    func body(content: Content) -> some View {
        let yield = cover.headerYield
        content
            .opacity(1 - yield)
            .offset(y: reduceMotion ? 0 : -travel * yield)
            .allowsHitTesting(yield < 1)
            .accessibilityHidden(yield >= 1)
            .onReceive(NotificationCenter.default.publisher(for: ComposerAddPanelPresence.didChange)) { note in
                guard note.userInfo?[ComposerAddPanelPresence.isOpenKey] as? Bool == false else { return }
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) { cover.follow(0) }
            }
    }
}
