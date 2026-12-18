import MeeshyUI
import SwiftUI

/// LE CHAMP SPECTRAL DU TALKIE (#24075) : pendant que je parle à quelqu'un, le spectre de ma voix occupe TOUT le bloc
/// qui porte le geste — la fiche de la carte, le bloc du profil — en fond, derrière son contenu.
nonisolated enum TalkieSpectrumFieldLaw {
    /// Sous « Réduire les animations » : un niveau fixe, dessiné une fois.
    static let reducedLevel: Float = 0.5
    /// Le voile à l'accent, du silence à la pleine voix.
    static let veilAtSilence: Double = 0.06
    static let veilAtFullVoice: Double = 0.22
    static let ribbonOpacity: Double = 0.4
    /// Le champ naît petit et s'agrandit jusqu'au bloc entier.
    static let entranceScale: CGFloat = 0.3

    /// Le champ ne se montre que pour la voix de CE sens vers (ou depuis) CETTE personne.
    static func shows(userId: String, direction: TalkieVoiceDirection, voices: Set<TalkieVoiceKey>) -> Bool {
        voices.contains(TalkieVoiceKey(userId: userId, direction: direction))
    }

    static func veilOpacity(level: Float) -> Double {
        guard level.isFinite else { return veilAtSilence }
        let clamped = Double(min(1, max(0, level)))
        return veilAtSilence + (veilAtFullVoice - veilAtSilence) * clamped
    }
}

/// Le champ, posé en fond d'un bloc : il prend la taille qu'on lui donne, ne prend pas le doigt et se tait pour
/// VoiceOver. Il n'observe que les voix de SA personne, publiées au début et à la fin ; chaque image relit le registre
/// dans son propre dessin, sans rien publier — le bloc qui le porte ne se redessine pas.
struct TalkieSpectrumField: View {
    let userId: String
    let direction: TalkieVoiceDirection
    let tint: Color
    let stage: any TalkieVoiceStageProviding
    /// D'où le champ s'agrandit : le bouton que le doigt tient.
    let anchor: UnitPoint

    @StateObject private var voices: TalkieVoiceStageObserver
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    init(userId: String, direction: TalkieVoiceDirection = .outgoing, tint: Color, anchor: UnitPoint = .center,
         stage: any TalkieVoiceStageProviding = TalkieVoiceStage.shared) {
        self.userId = userId
        self.direction = direction
        self.tint = tint
        self.anchor = anchor
        self.stage = stage
        _voices = StateObject(wrappedValue: TalkieVoiceStageObserver(stage: stage, userId: userId))
    }

    var body: some View {
        let reduceMotion = MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
        let shows = TalkieSpectrumFieldLaw.shows(userId: userId, direction: direction, voices: voices.voices)
        ZStack {
            if shows {
                TalkieSpectrumDrawing(userId: userId, direction: direction, tint: tint, stage: stage, isStill: reduceMotion)
                    .transition(reduceMotion
                        ? .opacity
                        : .opacity.combined(with: .scale(scale: TalkieSpectrumFieldLaw.entranceScale, anchor: anchor)))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .animation(MeeshyMotion.animation(.rise, reduce: reduceMotion), value: shows)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// Le dessin : un voile à l'accent dont la force suit le niveau moyen, et le spectre en ruban sur toute la surface.
private struct TalkieSpectrumDrawing: View {
    let userId: String
    let direction: TalkieVoiceDirection
    let tint: Color
    let stage: any TalkieVoiceStageProviding
    let isStill: Bool

    nonisolated private static let spectrum = Gradient(colors: [
        MeeshyColors.orange500, MeeshyColors.amber500, MeeshyColors.info, MeeshyColors.blue500,
    ])

    var body: some View {
        if isStill {
            Canvas { graphics, size in
                Self.draw(level: TalkieSpectrumFieldLaw.reducedLevel,
                          shape: TalkieRibbonLaw.reducedShape(level: TalkieSpectrumFieldLaw.reducedLevel, size: size),
                          tint: tint, size: size, in: &graphics)
            }
        } else {
            TimelineView(.animation) { _ in
                let bands = stage.bands(for: userId, direction: direction,
                                        now: TalkieVoiceStage.hostNow() - TalkieVoiceStage.readLag)
                let tint = tint
                Canvas { graphics, size in
                    Self.draw(level: TalkieBubbleLaw.meanLevel(bands: bands),
                              shape: TalkieRibbonLaw.shape(bands: bands, size: size),
                              tint: tint, size: size, in: &graphics)
                }
            }
        }
    }

    nonisolated private static func draw(level: Float, shape: Path, tint: Color, size: CGSize,
                                         in graphics: inout GraphicsContext) {
        graphics.fill(Path(CGRect(origin: .zero, size: size)),
                      with: .color(tint.opacity(TalkieSpectrumFieldLaw.veilOpacity(level: level))))
        var ribbon = graphics
        ribbon.opacity = TalkieSpectrumFieldLaw.ribbonOpacity
        ribbon.fill(shape, with: .linearGradient(spectrum, startPoint: .zero, endPoint: CGPoint(x: size.width, y: 0)))
    }
}
