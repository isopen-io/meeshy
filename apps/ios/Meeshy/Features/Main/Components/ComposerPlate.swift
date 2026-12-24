import SwiftUI
import MeeshyUI

/// **La barre de saisie est transparente, au repos comme au focus** (#25712, directive porteur) : ses boutons ronds et
/// son champ flottent, chacun dans son verre. La plaque ne paraît que pour porter ce qui s'ouvre avec la ligne :
/// un bandeau au-dessus d'elle, la bande du vocal, ou le panneau du (+).
nonisolated enum ComposerPlateLaw {
    struct Context: Equatable, Sendable {
        var recording = false
        var panelOpen = false
        /// Une réponse ou une modification.
        var quoted = false
        /// Des pièces jointes ou leur aperçu.
        var attached = false
        /// La bande au-dessus de la ligne est occupée : emojis, durées, détail d'un effet, mentions.
        var bandOpen = false
    }

    static func isShown(_ context: Context) -> Bool {
        context.recording || context.panelOpen || context.quoted || context.attached || context.bandOpen
    }

    /// Le panneau ouvert floute le fil : translucide ou opaque, jamais transparent. Ses
    /// couleurs se devinent, aucun mot ni aucune forme ne se lit.
    static func blurs(panelOpen: Bool) -> Bool { panelOpen }

    /// Le voile posé sur ce flou (#26168) : un seul fond du titre aux images, plus dense vers le bas, jamais opaque.
    static func veil(panelOpen: Bool) -> [(opacity: Double, location: CGFloat)] {
        guard panelOpen else { return [(0, 0), (0, 1)] }
        return [(MeeshyOpacity.light, 0), (MeeshyOpacity.medium, 0.2), (MeeshyOpacity.strong, 1)]
    }
}

/// Ce que la bande au-dessus de la ligne dit à la plaque : elle seule sait qui l'occupe (`ComposerFieldBandOccupant`).
nonisolated struct ComposerBandOpenKey: PreferenceKey {
    static var defaultValue: Bool { false }

    static func reduce(value: inout Bool, nextValue: () -> Bool) {
        value = value || nextValue()
    }
}

/// La plaque de verre de la barre (`ComposerPlateLaw`) : elle paraît et s'efface en fondu, avec le bandeau qu'elle
/// porte, d'un seul mouvement `.rise`.
struct ComposerPlate<S: Shape>: ViewModifier {
    let context: ComposerPlateLaw.Context
    let shape: S
    let tint: Color?

    @State private var bandOpen = false
    @Environment(\.colorScheme) private var colorScheme

    private var served: ComposerPlateLaw.Context {
        var served = context
        served.bandOpen = served.bandOpen || bandOpen
        return served
    }

    func body(content: Content) -> some View {
        content
            .onPreferenceChange(ComposerBandOpenKey.self) { bandOpen = $0 }
            .background {
                shape.fill(Color.clear)
                    .meeshyGlass(in: shape, tone: .theme, tint: tint)
                    .overlay { if ComposerPlateLaw.blurs(panelOpen: served.panelOpen) { shape.fill(.ultraThinMaterial) } }
                    .overlay { veil }
                    .opacity(ComposerPlateLaw.isShown(served) ? 1 : 0)
                    .allowsHitTesting(false)
            }
            .meeshyMotion(.rise, value: served)
    }

    private var veil: some View {
        let ink = MeeshyColors.backgroundPrimary(isDark: colorScheme == .dark)
        let stops = ComposerPlateLaw.veil(panelOpen: served.panelOpen)
            .map { Gradient.Stop(color: ink.opacity($0.opacity), location: $0.location) }
        return shape.fill(LinearGradient(stops: stops, startPoint: .top, endPoint: .bottom))
    }
}

/// Un élément sans verre à lui, posé hors du champ (porte au-dessus de (+), compteur), garde le sien : la barre n'a plus
/// de plaque derrière elle quand on écrit (#25712).
struct ComposerFloatingGlass: ViewModifier {
    var outset: CGFloat = 0

    func body(content: Content) -> some View {
        content.background {
            Capsule().fill(Color.clear)
                .meeshyGlass(in: Capsule(), tone: .theme)
                .padding(.horizontal, -outset)
                .allowsHitTesting(false)
        }
    }
}
