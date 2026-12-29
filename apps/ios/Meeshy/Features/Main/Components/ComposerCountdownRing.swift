import SwiftUI
import MeeshyUI
import MeeshySDK

/// **Le temps qui reste d'une prise vocale se lit en rond** (#26781).
///
/// Sous un plafond, un anneau entoure ce que l'utilisateur regarde : le ■ quand la prise est mains libres, le point
/// rouge qui clignote quand le doigt tient le micro — un cercle plus grand, puisqu'il n'y a pas de bouton à longer.
/// `CaptureCountdown` décide de la part et de la fin proche ; sans plafond, il n'y a pas d'anneau.
nonisolated enum ComposerCountdownRingLaw {

    /// Le bord extérieur de l'anneau, dans la cible de 44 pt de la marque.
    static func diameter(_ mark: ComposerVoiceBandLaw.Mark) -> Double {
        switch mark {
        case .stop: return 38
        case .dot: return 42
        }
    }

    /// La part du plafond déjà prise, ou rien quand la prise n'en a pas.
    static func progress(elapsed: TimeInterval, limit: TimeInterval?) -> Double? {
        guard let limit, limit > 0 else { return nil }
        return CaptureCountdown.fraction(elapsed: elapsed, limit: limit)
    }

    /// Les dix dernières secondes : l'anneau passe à l'orange, comme « encore N s ».
    static func warns(elapsed: TimeInterval, limit: TimeInterval?) -> Bool {
        CaptureCountdown.of(elapsed: elapsed, limit: limit).isClosing
    }
}

/// Pose l'anneau autour de la marque, dans la même place de 44 pt pour les deux : le compteur ne bouge pas au verrou.
/// L'anneau du kit se tait (`label: nil`, le minuteur dit déjà le temps) et saute à sa valeur en mouvement réduit.
struct ComposerCountdownRing: ViewModifier {
    let mark: ComposerVoiceBandLaw.Mark
    let duration: TimeInterval
    let limit: TimeInterval?
    let ink: Color

    func body(content: Content) -> some View {
        if let progress = ComposerCountdownRingLaw.progress(elapsed: duration, limit: limit) {
            content
                .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                .overlay {
                    MeeshyProgressRing(progress: progress, label: nil,
                                       diameter: CGFloat(ComposerCountdownRingLaw.diameter(mark)),
                                       tint: .solid(arcColor), showsPercent: false)
                }
        } else {
            content
        }
    }

    private var arcColor: Color {
        ComposerCountdownRingLaw.warns(elapsed: duration, limit: limit) ? MeeshyColors.warning : ink
    }
}
