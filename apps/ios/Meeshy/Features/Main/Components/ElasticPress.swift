import SwiftUI
import UIKit
import UIKit.UIGestureRecognizerSubclass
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
    /// L'appui ne s'enfonce qu'après cet instant immobile (#25345) : une liste qui part sous le doigt ne fait pas
    /// clignoter la carte, comme un bouton du système dans un défilement.
    static let pressArmDelay: Double = 0.1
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

/// L'appui observé par un reconnaisseur que le SYSTÈME arbitre (#25345) : il ne consomme ni le toucher, ni l'appui
/// long, ni le défilement, et se désiste dès que le doigt voyage. Un `DragGesture(minimumDistance: 0)` simultané
/// retenait le défilement de la liste quand le doigt partait d'une carte.
///
/// `isEnabled` plutôt qu'un `if` chez l'appelant : l'identité de la vue reste stable, seule l'observation s'éteint.
/// Une carte qui n'ouvre rien ne s'enfonce pas. Avant iOS 18, la carte ne rebondit qu'au toucher franc.
struct ElasticPress: ViewModifier {
    let scale: CGFloat
    let isEnabled: Bool
    @State private var isPressed = false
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
            .modifier(ElasticPressObservation(isEnabled: isEnabled) { isPressed = $0 })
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

// MARK: - L'observation de l'appui (#25345)

/// Le reconnaisseur posé sur la carte, là où le système le permet.
struct ElasticPressObservation: ViewModifier {
    let isEnabled: Bool
    let onPressChange: (Bool) -> Void

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.gesture(ElasticPressObserver(isEnabled: isEnabled, onPressChange: onPressChange))
        } else {
            content
        }
    }
}

@available(iOS 18.0, *)
private struct ElasticPressObserver: UIGestureRecognizerRepresentable {
    let isEnabled: Bool
    let onPressChange: (Bool) -> Void

    func makeCoordinator(converter: CoordinateSpaceConverter) -> ElasticPressDelegate { ElasticPressDelegate() }

    func makeUIGestureRecognizer(context: Context) -> ElasticPressRecognizer {
        let recognizer = ElasticPressRecognizer()
        recognizer.delegate = context.coordinator
        recognizer.onPressChange = onPressChange
        recognizer.isEnabled = isEnabled
        return recognizer
    }

    func updateUIGestureRecognizer(_ recognizer: ElasticPressRecognizer, context: Context) {
        recognizer.onPressChange = onPressChange
        recognizer.isEnabled = isEnabled
    }

    func handleUIGestureRecognizerAction(_ recognizer: ElasticPressRecognizer, context: Context) {}
}

/// Le délégué ne retient personne : l'observation coexiste avec tout autre geste.
final class ElasticPressDelegate: NSObject, UIGestureRecognizerDelegate {
    nonisolated deinit {}

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        true
    }
}

/// **L'appui d'une carte, observé sans rien retenir** (#25345) : le reconnaisseur ne quitte jamais l'état
/// « possible » tant que le doigt est tenu, donc il ne gagne aucun geste et n'en fait attendre aucun. Il annonce
/// l'appui après `pressArmDelay` d'immobilité, le relâche au lever, et se DÉSISTE dès que le doigt voyage : la liste
/// défile, la carte se pose. Ni les touchers de la vue ni leur fin ne sont retardés.
final class ElasticPressRecognizer: UIGestureRecognizer {
    var onPressChange: (Bool) -> Void = { _ in }
    private var origin: CGPoint?
    private var isPressed = false
    private var arming: Task<Void, Never>?

    override init(target: Any?, action: Selector?) {
        super.init(target: target, action: action)
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
    }

    convenience init() {
        self.init(target: nil, action: nil)
    }

    nonisolated deinit {}

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        guard origin == nil, touches.count == 1, let touch = touches.first else { return giveUp() }
        press(at: touch.location(in: view))
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let touch = touches.first else { return }
        move(to: touch.location(in: view))
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        lift()
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        lift()
    }

    override func reset() {
        super.reset()
        release()
    }

    /// Le doigt se pose : l'appui s'annonce s'il reste immobile jusqu'au délai d'armement.
    func press(at point: CGPoint) {
        origin = point
        arming?.cancel()
        arming = Task { @MainActor [weak self] in
            guard await cancellableSleep(for: .milliseconds(Int(ElasticPressLaw.pressArmDelay * 1000))) else { return }
            self?.armPress()
        }
    }

    /// Le délai d'armement est passé : un doigt toujours posé enfonce la carte, un doigt parti n'enfonce rien.
    func armPress() {
        guard origin != nil else { return }
        setPressed(true)
    }

    /// Le doigt bouge : au-delà du jeu toléré, il défile ou balaie, et l'observation se désiste.
    func move(to point: CGPoint) {
        guard let origin else { return }
        let travel = CGSize(width: point.x - origin.x, height: point.y - origin.y)
        guard !ElasticPressLaw.holds(translation: travel) else { return }
        giveUp()
    }

    /// Le doigt se lève : l'appui se relâche, et le rebond du toucher franc prend la suite.
    func lift() {
        giveUp()
    }

    private func giveUp() {
        release()
        if state == .possible { state = .failed }
    }

    private func release() {
        arming?.cancel()
        arming = nil
        origin = nil
        setPressed(false)
    }

    private func setPressed(_ pressed: Bool) {
        guard pressed != isPressed else { return }
        isPressed = pressed
        onPressChange(pressed)
    }
}
