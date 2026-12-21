import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le toucher élastique d'une carte** (#22421) : elle s'enfonce au contact et
/// dépasse au relâché avant de se poser. Sous « Réduire les animations », aucune
/// échelle : la carte s'estompe à l'appui et revient.
nonisolated enum ElasticPressLaw {
    static let pressScale: CGFloat = 0.96
    static let reducedPressOpacity: Double = 0.85
    static let pressResponse: Double = 0.18
    static let pressDamping: Double = 0.8
    static let releaseResponse: Double = 0.34
    static let releaseDamping: Double = 0.5
    static let reducedFadeDuration: Double = 0.12
    /// Au-delà, le doigt défile ou balaie : l'appui se relâche.
    static let travelSlop: CGFloat = 10
    /// Le toucher franc garde la carte enfoncée ce temps de plus, puis la relâche : le rebond se voit même quand le
    /// doigt n'a fait que passer (#25176).
    static let tapHold: Double = 0.08
    /// L'ouverture part au sommet du dépassement, jamais avant (#25176) : la carte a rebondi quand la navigation la
    /// recouvre.
    static let tapOpenDelay: Double = 0.26

    /// Le délai avant l'ouverture : sans mouvement, rien à attendre.
    static func openDelay(reduceMotion: Bool) -> Double {
        reduceMotion ? 0 : tapOpenDelay
    }

    static func scale(pressed: Bool, reduceMotion: Bool, pressedScale: CGFloat = ElasticPressLaw.pressScale) -> CGFloat {
        pressed && !reduceMotion ? pressedScale : 1
    }

    static func opacity(pressed: Bool, reduceMotion: Bool) -> Double {
        pressed && reduceMotion ? reducedPressOpacity : 1
    }

    static func holds(translation: CGSize) -> Bool {
        abs(translation.width) <= travelSlop && abs(translation.height) <= travelSlop
    }

    static func settle(pressed: Bool) -> Animation {
        pressed
            ? .spring(response: pressResponse, dampingFraction: pressDamping)
            : .spring(response: releaseResponse, dampingFraction: releaseDamping)
    }

    static var reducedAnimation: Animation {
        .easeOut(duration: reducedFadeDuration)
    }
}

/// La réponse rendue, pilotée par un état pressé venu d'un geste ou d'un bouton.
private struct ElasticPressResponse: ViewModifier {
    let isPressed: Bool
    let scale: CGFloat
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var userForcedReduceMotion

    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: userForcedReduceMotion)
    }

    func body(content: Content) -> some View {
        content
            .scaleEffect(ElasticPressLaw.scale(pressed: isPressed, reduceMotion: reduceMotion, pressedScale: scale))
            .opacity(ElasticPressLaw.opacity(pressed: isPressed, reduceMotion: reduceMotion))
            .meeshyAnimation(ElasticPressLaw.settle(pressed: isPressed),
                             reduced: ElasticPressLaw.reducedAnimation, value: isPressed)
    }
}

/// **Rebondir, PUIS ouvrir** (#25176) : la carte qui s'enfonce pose cette action pour ce qu'elle contient ; le toucher
/// franc d'une carte (`CardFrankTap`) la lit et lui confie son ouverture. Sans elle, l'ouverture part aussitôt.
struct CardBounceAction {
    let run: @MainActor (@escaping () -> Void) -> Void
}

private struct CardBounceActionKey: EnvironmentKey {
    static let defaultValue: CardBounceAction? = nil
}

extension EnvironmentValues {
    var cardBounce: CardBounceAction? {
        get { self[CardBounceActionKey.self] }
        set { self[CardBounceActionKey.self] = newValue }
    }
}

/// L'appui observé par un geste SIMULTANÉ : il ne consomme ni le toucher, ni
/// l'appui long, ni le défilement, et se relâche seul quand un autre geste
/// prend la main.
///
/// `isEnabled` plutôt qu'un `if` chez l'appelant : l'identité de la vue reste stable, seule l'observation s'éteint.
/// Une carte qui n'ouvre rien ne s'enfonce pas.
struct ElasticPress: ViewModifier {
    let scale: CGFloat
    let isEnabled: Bool
    @GestureState private var isPressed = false
    @State private var isBouncing = false
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var userForcedReduceMotion

    init(scale: CGFloat = ElasticPressLaw.pressScale, isEnabled: Bool = true) {
        self.scale = scale
        self.isEnabled = isEnabled
    }

    func body(content: Content) -> some View {
        content
            .environment(\.cardBounce, isEnabled ? CardBounceAction(run: bounceThenOpen) : nil)
            .modifier(ElasticPressResponse(isPressed: isPressed || isBouncing, scale: scale))
            .simultaneousGesture(
                DragGesture(minimumDistance: 0)
                    .updating($isPressed) { value, pressed, _ in
                        pressed = ElasticPressLaw.holds(translation: value.translation)
                    },
                including: isEnabled ? .all : .subviews
            )
    }

    /// La carte reste enfoncée un instant, se relâche en dépassant, et n'ouvre qu'au sommet du rebond.
    @MainActor
    private func bounceThenOpen(_ open: @escaping () -> Void) {
        let delay = ElasticPressLaw.openDelay(
            reduceMotion: MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: userForcedReduceMotion))
        guard delay > 0 else {
            open()
            return
        }
        isBouncing = true
        Task { @MainActor in
            guard await cancellableSleep(for: .milliseconds(Int(ElasticPressLaw.tapHold * 1000))) else { return }
            isBouncing = false
            guard await cancellableSleep(for: .milliseconds(Int((delay - ElasticPressLaw.tapHold) * 1000))) else { return }
            open()
        }
    }
}

/// La même réponse pour un `Button` : l'état pressé est celui du système.
struct ElasticPressButtonStyle: ButtonStyle {
    var scale: CGFloat = ElasticPressLaw.pressScale

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .modifier(ElasticPressResponse(isPressed: configuration.isPressed, scale: scale))
    }
}
