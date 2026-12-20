import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

/// **Doctrine : une haptique dit ce que l'œil ne voit pas, ou ce que le doigt
/// doit savoir.** Utilisée partout, elle ne dit plus rien (HIG, « Playing
/// haptics »). Elle accompagne :
/// - l'ISSUE d'un acte asynchrone, irréversible ou invisible : envoi, appel
///   reçu ou terminé, enregistrement, sauvegarde, succès ou échec (`success`,
///   `error`, `warning`) — une seule fois : `FeedbackToastManager.showSuccess`,
///   `showError` et `showNotice` vibrent déjà, leur appelant ne vibre pas ;
/// - un appui long qui SE DÉCLENCHE : le seuil franchi dit au doigt que le
///   geste a pris ;
/// - un glisser qui franchit un SEUIL de décision : balayer pour répondre ou
///   fermer, une détente qui engage, une cible de dépôt atteinte, un
///   aimantage, un bord ;
/// - le cran d'un vrai sélecteur (index alphabétique, cadran, frise).
///
/// Elle n'accompagne PAS : le toucher d'un bouton, l'ouverture ou la fermeture
/// d'un menu, d'une feuille, d'un panneau, d'un onglet, une bascule, le
/// défilement d'une page, une apparition ou un changement programmatique, ni
/// une seconde haptique pour le même acte. Le cliquet
/// `HapticDoctrineRatchetTests` garde le compte des impacts.
///
/// Lightweight wrapper around `UIFeedbackGenerator` so call sites stay
/// short (`HapticFeedback.success()`) and platform-isolated. The real
/// generators only exist on iOS — on other Apple platforms (visionOS
/// runtime tests, macOS), the methods compile to no-ops.
///
/// Methods are `@MainActor`: `UIFeedbackGenerator` requires main-thread
/// invocation, and the cost of hopping a few microseconds in a swipe
/// gesture is negligible compared to skipping the haptic entirely.
///
/// Generators are kept as static `@MainActor`-isolated singletons so the
/// swipe / drag hot paths that fire dozens of taptics per second don't
/// allocate and tear down a fresh `UIImpactFeedbackGenerator` on every
/// call. `prepare()` is invoked before each event so the engine stays
/// warm — without it the very first tap feels missing.
/// **Deux voix, et deux seulement** (directive porteur, #25178) : l'impact DOUX, celui qui valide le code
/// du Kernel, pour tout ce qui réussit, se déclenche ou franchit un seuil ; la vibration d'ÉCHEC du système pour une
/// erreur ou un refus. Les noms d'appel (`light`, `medium`, `success`…) restent, ils disent l'intention du site ;
/// ce qu'ils jouent se lit ici, dans `HapticSignature.of(_:)`, et nulle part ailleurs.
public nonisolated enum HapticSignature: Equatable, Sendable {
    case soft
    case failure

    public enum Intent: CaseIterable, Sendable {
        case light, medium, heavy, rigid, soft, success, warning, error
    }

    public static func of(_ intent: Intent) -> HapticSignature {
        switch intent {
        case .error, .warning: return .failure
        case .light, .medium, .heavy, .rigid, .soft, .success: return .soft
        }
    }
}

public struct HapticFeedback {

    #if canImport(UIKit) && os(iOS)
    @MainActor private static let softGenerator = UIImpactFeedbackGenerator(style: .soft)
    @MainActor private static let notificationGenerator = UINotificationFeedbackGenerator()
    #endif

    @MainActor
    public static func play(_ intent: HapticSignature.Intent) {
        #if canImport(UIKit) && os(iOS)
        switch HapticSignature.of(intent) {
        case .soft:
            softGenerator.prepare()
            softGenerator.impactOccurred()
        case .failure:
            notificationGenerator.prepare()
            notificationGenerator.notificationOccurred(.error)
        }
        #endif
    }

    @MainActor public static func light() { play(.light) }
    @MainActor public static func medium() { play(.medium) }
    @MainActor public static func heavy() { play(.heavy) }
    @MainActor public static func rigid() { play(.rigid) }
    @MainActor public static func soft() { play(.soft) }
    @MainActor public static func success() { play(.success) }
    @MainActor public static func warning() { play(.warning) }
    @MainActor public static func error() { play(.error) }

    #if canImport(UIKit) && os(iOS)
    @MainActor
    public static func impact(_ style: UIImpactFeedbackGenerator.FeedbackStyle) {
        play(.soft)
    }

    @MainActor
    public static func notification(_ type: UINotificationFeedbackGenerator.FeedbackType) {
        switch type {
        case .success: success()
        case .warning: warning()
        case .error: error()
        @unknown default: warning()
        }
    }
    #endif
}
