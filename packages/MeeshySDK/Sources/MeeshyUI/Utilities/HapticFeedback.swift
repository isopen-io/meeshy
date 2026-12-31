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
/// - le cran d'un vrai sélecteur (index alphabétique, cadran, frise) ;
/// - une touche du pavé de code du Kernel (directive porteur, #26929) : la plus faible, `keyTap`, car on y tape sans
///   regarder.
///
/// Elle n'accompagne PAS : le toucher d'un autre bouton, l'ouverture ou la fermeture
/// d'un menu, d'une feuille, d'un panneau, d'un onglet, une bascule, le
/// défilement d'une page, une apparition ou un changement programmatique, ni
/// une seconde haptique pour le même acte. **Une pièce jointe ne vibre qu'à son
/// envoi, à sa réception ou à l'échec de l'envoi** (directive porteur, #26511) : la choisir, la
/// charger, la coller, la télécharger ou la retirer se voit, et reste muet. Le cliquet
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
/// **Cinq voix** (directives porteur, #25178, #25289 puis #26929) : l'impact DOUX, celui qui valide le code du Kernel, pour
/// tout ce qui réussit, se déclenche ou franchit un seuil — envoi et réception compris ; la vibration d'ÉCHEC du système
/// pour une erreur ou un refus ; la touche d'un code, le même impact doux à moindre force ; et deux voix propres à l'enregistrement vocal, l'impact RIGIDE quand la prise commence
/// et la notification de SUCCÈS quand elle finit. Les noms d'appel (`light`, `medium`, `success`…) restent, ils disent
/// l'intention du site ; ce qu'ils jouent se lit ici, dans `HapticSignature.of(_:)`, et nulle part ailleurs.
public nonisolated enum HapticSignature: Equatable, Sendable {
    case soft
    case key
    case failure
    case recordingStart
    case recordingEnd

    public enum Intent: CaseIterable, Sendable {
        case light, medium, heavy, rigid, soft, success, warning, error
        case recordingStarted, recordingEnded
        case keyTap
    }

    public static func of(_ intent: Intent) -> HapticSignature {
        switch intent {
        case .error, .warning: return .failure
        case .recordingStarted: return .recordingStart
        case .recordingEnded: return .recordingEnd
        case .keyTap: return .key
        case .light, .medium, .heavy, .rigid, .soft, .success: return .soft
        }
    }

    /// La prise vocale vibre à son BASCULEMENT, et seulement là : l'interface qui observe `isRecording` la joue, aucun
    /// site d'appel n'y ajoute la sienne. Un « en cours » publié deux fois ne revibre pas.
    public static func recordingTransition(wasRecording: Bool, isRecording: Bool) -> Intent? {
        guard wasRecording != isRecording else { return nil }
        return isRecording ? .recordingStarted : .recordingEnded
    }
}

public struct HapticFeedback {

    /// La force d'une touche, sur 1 : on la sent sans qu'elle couvre la réponse au code.
    public nonisolated static let keyIntensity: CGFloat = 0.5

    #if canImport(UIKit) && os(iOS)
    @MainActor private static let softGenerator = UIImpactFeedbackGenerator(style: .soft)
    @MainActor private static let notificationGenerator = UINotificationFeedbackGenerator()
    @MainActor private static let rigidGenerator = UIImpactFeedbackGenerator(style: .rigid)
    #endif

    @MainActor
    public static func play(_ intent: HapticSignature.Intent) {
        #if canImport(UIKit) && os(iOS)
        switch HapticSignature.of(intent) {
        case .soft:
            softGenerator.prepare()
            softGenerator.impactOccurred()
        case .key:
            softGenerator.impactOccurred(intensity: keyIntensity)
            softGenerator.prepare()
        case .failure:
            notificationGenerator.prepare()
            notificationGenerator.notificationOccurred(.error)
        case .recordingStart:
            rigidGenerator.prepare()
            rigidGenerator.impactOccurred()
        case .recordingEnd:
            notificationGenerator.prepare()
            notificationGenerator.notificationOccurred(.success)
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
    @MainActor public static func recordingStarted() { play(.recordingStarted) }
    @MainActor public static func recordingEnded() { play(.recordingEnded) }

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

/// **La prise vocale vibre où elle se VOIT** (#25289) : posé sur l'interface d'un enregistreur, il joue
/// `recordingStarted` quand `isRecording` passe à vrai et `recordingEnded` quand il retombe — quel que soit le chemin
/// (bouton, appui long, envoi, annulation, plafond atteint, îlot). Le montage ne vibre pas.
public struct RecordingHaptics: ViewModifier {
    let isRecording: Bool

    public init(isRecording: Bool) {
        self.isRecording = isRecording
    }

    public func body(content: Content) -> some View {
        content.adaptiveOnChange(of: isRecording) { was, now in
            guard let intent = HapticSignature.recordingTransition(wasRecording: was, isRecording: now) else { return }
            HapticFeedback.play(intent)
        }
    }
}

extension View {
    /// Les deux voix de la prise vocale, jouées à son basculement (`RecordingHaptics`).
    public func recordingHaptics(isRecording: Bool) -> some View {
        modifier(RecordingHaptics(isRecording: isRecording))
    }
}
