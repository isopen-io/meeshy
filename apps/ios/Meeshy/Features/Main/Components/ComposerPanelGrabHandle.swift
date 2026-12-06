import SwiftUI
import MeeshyUI

/// **La poignée du tiroir du (+)**. Décorative tant qu'il n'y a pas d'aperçu
/// photothèque en dessous ; dès que le strip est monté, elle devient le
/// raccourci vers la photothèque COMPLÈTE — celle du système, avec ses onglets
/// Photos / Albums, exactement le picker que le composer de story ouvre.
///
/// Le geste reprend la grammaire de la feuille système et SUIT LE DOIGT
/// (#21963) : vers le HAUT le tiroir grandit sous le doigt, vers le BAS il se
/// replie ; au relâcher, `ComposerPanelHandleLaw` décide (photothèque, fermeture
/// ou rien), et en deçà du seuil le ressort du kit rend la hauteur. La hauteur
/// elle-même appartient à la barre, qui lit `track.heightDelta`.
struct ComposerPanelGrabHandle: View {
    @Binding var track: ComposerPanelHandleTrack
    let color: Color
    /// `true` quand un aperçu photothèque est monté sous la poignée.
    let reachesLibrary: Bool
    let reduceMotion: Bool
    let onOpenLibrary: () -> Void
    let onClose: () -> Void

    @GestureState private var isTouching = false

    var body: some View {
        // Branche explicite plutôt que `highPriorityGesture(optionnel)` : la
        // surcharge qui accepte un geste `nil` n'existe qu'à partir d'iOS 18 et
        // l'app plancher à 16.
        if reachesLibrary {
            ComposerPanelGrabCapsule(color: color, emphasis: 0.55)
                // Bande tactile confortable : 4 pt de haut ne s'attrapent pas.
                .contentShape(Rectangle().inset(by: -12))
                // `highPriority` : sans ça, le `DragGesture` global de
                // `expandedComposer` gagne l'arbitrage et le geste vers le haut
                // n'arrive jamais jusqu'ici.
                .highPriorityGesture(drag)
                .adaptiveOnChange(of: isTouching) { _, touching in
                    guard !touching, track != ComposerPanelHandleTrack() else { return }
                    meeshyWithMotion(.rise, reduceMotion: reduceMotion) { track.interrupt() }
                }
                .accessibilityElement()
                .accessibilityLabel(String(localized: "composer.a11y.panelHandle", defaultValue: "Poignée du panneau", bundle: .main))
                .accessibilityHint(String(localized: "composer.a11y.panelHandleHint", defaultValue: "Glisser vers le haut pour ouvrir toute la photothèque", bundle: .main))
                // VoiceOver ne peut pas produire le drag : il lui faut l'action
                // nommée, sinon le raccourci n'existe que pour le doigt.
                .accessibilityAction(named: Text(String(localized: "composer.a11y.openFullLibrary", defaultValue: "Ouvrir toute la photothèque", bundle: .main))) {
                    onOpenLibrary()
                }
        } else {
            ComposerPanelGrabCapsule(color: color, emphasis: 0.4)
                .accessibilityHidden(true)
        }
    }

    private var drag: some Gesture {
        DragGesture(minimumDistance: 10, coordinateSpace: .global)
            .updating($isTouching) { _, touching, _ in touching = true }
            .onChanged { track.drag($0.translation.height) }
            .onEnded { value in
                var settled = track
                let outcome = settled.release(translation: value.translation.height,
                                              predicted: value.predictedEndTranslation.height)
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) { track = settled }
                switch outcome {
                case .openFullLibrary:
                    HapticFeedback.medium()
                    onOpenLibrary()
                case .closePanel:
                    onClose()
                case .ignore:
                    break
                }
            }
    }
}
