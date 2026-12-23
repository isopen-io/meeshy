import SwiftUI
import MeeshySDK

// ============================================================================
// MARK: - Clavier ↔ panneau sans saut, sur l'hôte qui le permet (recette 1)
// ============================================================================

/// **Qui lève la barre au-dessus du clavier.** Le fil laisse SwiftUI appliquer
/// la marge du clavier : le panneau peut alors la TENIR (la barre l'ignore, le
/// clavier glisse sur le panneau). Le lecteur de story soulève la barre lui-même
/// (`keyboard.isVisible ? keyboard.height : …`) et les feuilles comptent leur
/// hauteur : tenir la place en plus montait le champ de deux claviers. Ceux-là
/// gardent l'échange d'avant, le panneau cédant au clavier sur le ressort du kit.
nonisolated enum ComposerKeyboardMargin: Equatable, Sendable {
    case system
    case host

    /// Un hôte qui ne se déclare pas garde l'échange sur le ressort.
    static let unannounced = ComposerKeyboardMargin.host

    var panelHoldsKeyboardSpace: Bool { self == .system }
}

/// Les hôtes de `UniversalComposerBar` ; chacun se déclare par `.composerBarHost(_:)`.
nonisolated enum ComposerBarHost: CaseIterable, Sendable {
    case conversation, preview, storyViewer, mediaReply, postDetail, feedComments, profileQuick, bringReply

    var keyboardMargin: ComposerKeyboardMargin {
        switch self {
        case .conversation, .preview, .bringReply: .system
        case .storyViewer, .mediaReply, .postDetail, .feedComments, .profileQuick: .host
        }
    }
}

private struct ComposerKeyboardMarginKey: EnvironmentKey {
    static let defaultValue = ComposerKeyboardMargin.unannounced
}

extension EnvironmentValues {
    var composerKeyboardMargin: ComposerKeyboardMargin {
        get { self[ComposerKeyboardMarginKey.self] }
        set { self[ComposerKeyboardMarginKey.self] = newValue }
    }
}

/// L'hôte dit qui lève la barre au-dessus du clavier : `.composerBarHost(.storyViewer)`.
struct ComposerBarHostDeclaration: ViewModifier {
    let host: ComposerBarHost

    func body(content: Content) -> some View {
        content.environment(\.composerKeyboardMargin, host.keyboardMargin)
    }
}

/// **Clavier → panneau sans saut.** Chez un hôte `.system`, clavier levé, un
/// panneau de LA HAUTEUR du clavier prend sa place d'un coup, dans la passe où
/// le clavier s'en va : la barre ne bouge pas, le clavier glisse et le découvre.
/// Un panneau d'une autre hauteur (plancher de 460 sur l'iPad, de 324 sur un
/// iPhone SE, plafond en paysage), un autre hôte ou l'absence de clavier : il
/// monte dans le ressort du kit — posé d'un coup, il ferait sauter la barre.
nonisolated enum ComposerPanelArrival: Equatable, Sendable {
    case ridesKeyboard
    case rises

    /// L'écart que l'œil ne voit pas entre la compacte et le clavier.
    static let seamTolerance: CGFloat = 2

    static func resolve(keyboardShown: Bool, margin: ComposerKeyboardMargin,
                        compactHeight: CGFloat, keyboardHeight: CGFloat) -> Self {
        let sameHeight = abs(compactHeight - keyboardHeight) <= seamTolerance
        return keyboardShown && margin.panelHoldsKeyboardSpace && sameHeight ? .ridesKeyboard : .rises
    }

    var animatesLayout: Bool { self == .rises }

    /// Applique `change` sans animation quand le panneau prend la place du clavier, sur le ressort du kit sinon.
    @MainActor
    func apply(reduceMotion: Bool, _ change: () -> Void) {
        guard animatesLayout else {
            var still = Transaction()
            still.disablesAnimations = true
            return withTransaction(still, change)
        }
        meeshyWithMotion(.rise, reduceMotion: reduceMotion, change)
    }

    /// Panneau ouvert chez un hôte `.system`, il TIENT la place du clavier. Un champ du panneau qui tape rend
    /// la marge au clavier (#22866).
    static func holdsKeyboardSpace(open: Bool, fieldFocused: Bool, margin: ComposerKeyboardMargin) -> Bool {
        margin.panelHoldsKeyboardSpace && open && !fieldFocused
    }

    /// La valeur que suit l'animation implicite de la barre : figée quand le panneau prend la place du clavier.
    static func motionKey(open: Bool, arrival: Self) -> Bool {
        open && arrival.animatesLayout
    }
}

/// **Panneau → clavier sans saut** (hôte `.system`) : le clavier monte SUR le
/// panneau, et le panneau ne part qu'une fois le clavier POSÉ (`keyboardDidShow`).
/// Sans clavier qui monte (clavier physique), le délai de secours le retire ;
/// un clavier ANNONCÉ (`keyboardWillShow`) mais lent — premier clavier à froid,
/// appareil chargé — prolonge l'attente jusqu'à `risingCap`.
nonisolated struct ComposerPanelKeyboardReturn: Equatable, Sendable {
    static let wait: Duration = .milliseconds(900)
    static let risingCap: Duration = .milliseconds(2500)

    /// Le panneau attend le clavier là où il tient sa place, s'il ne lui est pas plus BAS : le clavier qui monte
    /// le recouvre sans cacher la barre, puis le panneau part (`resolve` dit s'il part d'un coup ou sur le ressort).
    static func waitsForKeyboard(margin: ComposerKeyboardMargin, compactHeight: CGFloat, keyboardHeight: CGFloat) -> Bool {
        margin.panelHoldsKeyboardSpace && compactHeight >= keyboardHeight - ComposerPanelArrival.seamTolerance
    }

    private enum Phase: Equatable, Sendable { case idle, awaiting, rising }
    private var phase = Phase.idle

    var awaiting: Bool { phase != .idle }

    mutating func request() { phase = .awaiting }

    /// Le panneau s'est rouvert : la demande en cours n'a plus d'objet.
    mutating func forget() { phase = .idle }

    /// Vrai si l'attente passe au plafond long : le clavier demandé est en route.
    mutating func keyboardWillShow() -> Bool {
        guard phase == .awaiting else { return false }
        phase = .rising
        return true
    }

    /// Vrai une seule fois : le panneau part maintenant.
    mutating func keyboardArrived() -> Bool { settle(from: [.awaiting, .rising]) }

    /// Vrai si aucun clavier ne s'est annoncé pendant `wait`.
    mutating func timedOut() -> Bool { settle(from: [.awaiting]) }

    /// Vrai si le clavier annoncé n'est pas posé à `risingCap`.
    mutating func risingTimedOut() -> Bool { settle(from: [.rising]) }

    private mutating func settle(from phases: Set<Phase>) -> Bool {
        guard phases.contains(phase) else { return false }
        phase = .idle
        return true
    }
}

/// **La couture panneau ↔ clavier d'une barre** : l'hôte et les deux hauteurs, lus une fois par geste.
nonisolated struct ComposerPanelKeyboardSeam: Equatable, Sendable {
    let margin: ComposerKeyboardMargin
    let compactHeight: CGFloat
    let keyboardHeight: CGFloat

    func arrival(keyboardShown: Bool) -> ComposerPanelArrival {
        .resolve(keyboardShown: keyboardShown, margin: margin, compactHeight: compactHeight, keyboardHeight: keyboardHeight)
    }

    var waitsForKeyboard: Bool {
        ComposerPanelKeyboardReturn.waitsForKeyboard(margin: margin, compactHeight: compactHeight, keyboardHeight: keyboardHeight)
    }

    /// Clavier posé, la hauteur où le panneau se replie avant de partir ; `nil`, il part tel quel.
    var landingFold: CGFloat? {
        ComposerPanelKeyboardLanding.foldHeight(arrival: arrival(keyboardShown: true), keyboardHeight: keyboardHeight)
    }
}

/// **Clavier posé sous un panneau plus haut que lui** (plancher de 460 sur l'iPad, de 324 sur un iPhone SE) :
/// fermer le panneau sur le ressort faisait bondir la barre — la marge du clavier s'appliquait d'un coup pendant
/// que le panneau sortait encore. Il se replie donc d'abord à la hauteur du clavier, sur le ressort du kit, puis
/// part d'un coup, comme un panneau qui a la hauteur du clavier.
nonisolated enum ComposerPanelKeyboardLanding {
    /// `nil` : le panneau part tel quel ; sinon la hauteur sur laquelle il se replie avant de partir.
    static func foldHeight(arrival: ComposerPanelArrival, keyboardHeight: CGFloat) -> CGFloat? {
        arrival == .rises && keyboardHeight > 0 ? keyboardHeight : nil
    }
}

/// **L'écart sous la barre, relevé clavier POSÉ.** La géométrie ne fait que
/// NOTER le bas de la barre (aucun état écrit, donc aucun recalcul de la barre
/// par image) ; l'écart se fixe au `keyboardDidShow`, où un relevé pris pendant
/// une animation interrompue ne peut plus devenir la hauteur compacte.
final class ComposerDockedKeyboardProbe {
    nonisolated deinit {}
    private var barMaxY: CGFloat?

    func observe(barMaxY: CGFloat) { self.barMaxY = barMaxY }

    func settle(focused: Bool, panelOpen: Bool, margin: ComposerKeyboardMargin,
                windowHeight: CGFloat, ownBottomPadding: CGFloat) -> CGFloat? {
        guard focused, !panelOpen, margin.panelHoldsKeyboardSpace, let barMaxY else { return nil }
        return ComposerPanelHeightLaw.dockedKeyboardHeight(windowHeight: windowHeight, barMaxY: barMaxY,
                                                           ownBottomPadding: ownBottomPadding)
    }
}

/// **Le relais panneau ↔ clavier de la barre**, hors du corps de la vue : l'attente du clavier, le repli et l'écart
/// relevé ne sont pas dessinés, donc ne vivent pas dans un `@State` qui recalculerait la barre à chaque écriture.
/// Un seul délai vit à la fois, annulé dès que sa demande se conclut ou s'abandonne : celui d'une demande passée
/// ne conclut jamais la suivante.
final class ComposerPanelKeyboardDriver {
    nonisolated deinit {}
    typealias Close = @MainActor (ComposerPanelArrival) -> Void
    typealias Sleep = @MainActor (Duration) async -> Bool

    /// Ce que le relais lit et écrit de la barre, le temps d'un geste.
    struct Bar {
        let seam: ComposerPanelKeyboardSeam
        let reduceMotion: Bool
        /// Ferme le panneau avec l'arrivée donnée (`UniversalComposerBar.setPanel`).
        let close: Close
        /// Pose la hauteur de repli du panneau (`nil` : sa détente).
        let fold: @MainActor (CGFloat?) -> Void
    }

    private var handoff = ComposerPanelKeyboardReturn()
    private var deadline: Task<Void, Never>?
    private var landing: Task<Void, Never>?
    private let sleep: Sleep
    let probe = ComposerDockedKeyboardProbe()

    init(sleep: @escaping Sleep = { await cancellableSleep(for: $0) }) {
        self.sleep = sleep
    }

    /// Le champ prend le focus panneau ouvert : s'il `waits` (`ComposerPanelKeyboardReturn.waitsForKeyboard`), le
    /// panneau attend le clavier ; sinon il cède sur le ressort pendant que le clavier monte, comme avant la recette 1.
    func awaitKeyboard(waits: Bool, close: @escaping Close) {
        guard waits else { return close(.rises) }
        guard !handoff.awaiting else { return }
        handoff.request()
        arm(after: ComposerPanelKeyboardReturn.wait, close: close) { $0.timedOut() }
    }

    func awaitKeyboard(_ bar: Bar) { awaitKeyboard(waits: bar.seam.waitsForKeyboard, close: bar.close) }

    /// `keyboardWillShow` : le clavier demandé est en route ; un clavier lent garde le panneau jusqu'au plafond long.
    /// `rising` : le panneau qui l'attend s'efface avec lui (#26168).
    func keyboardWillShow(rising: () -> Void = {}, close: @escaping Close) {
        guard handoff.keyboardWillShow() else { return }
        rising()
        arm(after: ComposerPanelKeyboardReturn.risingCap, close: close) { $0.risingTimedOut() }
    }

    /// `keyboardDidShow` : le clavier couvre le panneau, qui part avec l'`arrival` que les hauteurs permettent.
    func keyboardDidShow(panelOpen: Bool, arrival: ComposerPanelArrival, close: Close) {
        guard handoff.keyboardArrived() else { return }
        disarm()
        guard panelOpen else { return }
        close(arrival)
    }

    /// Clavier posé : un panneau de sa hauteur part d'un coup ; plus haut, il s'y replie sur le ressort du kit,
    /// puis part d'un coup (`ComposerPanelKeyboardLanding`).
    func keyboardDidShow(panelOpen: Bool, _ bar: Bar) {
        keyboardDidShow(panelOpen: panelOpen, arrival: bar.seam.arrival(keyboardShown: true)) { arrival in
            guard let fold = bar.seam.landingFold else { return bar.close(arrival) }
            meeshyWithMotion(.rise, reduceMotion: bar.reduceMotion) { bar.fold(fold) }
            let rise = bar.reduceMotion ? 0 : MeeshyMotionRecipe.resolve(token: .rise).durationMilliseconds
            let sleep = sleep
            landing = Task { @MainActor in
                if rise > 0, !(await sleep(.milliseconds(rise))) { return }
                guard !Task.isCancelled else { return }
                bar.close(.ridesKeyboard)
                bar.fold(nil)
            }
        }
    }

    /// Le panneau se rouvre : la demande en cours, son délai et un repli en route s'oublient.
    func forget() {
        handoff.forget()
        disarm()
        landing?.cancel()
        landing = nil
    }

    private func disarm() {
        deadline?.cancel()
        deadline = nil
    }

    private func arm(after duration: Duration, close: @escaping Close,
                     settles: @escaping @MainActor (inout ComposerPanelKeyboardReturn) -> Bool) {
        disarm()
        let sleep = sleep
        deadline = Task { @MainActor [weak self] in
            guard await sleep(duration), !Task.isCancelled, let self, settles(&self.handoff) else { return }
            self.deadline = nil
            close(.rises)
        }
    }
}

/// Le panneau ouvert chez un hôte `.system` tient la place du clavier (la barre ignore sa marge), et la barre
/// écoute le clavier qui monte puis se pose.
struct ComposerPanelKeyboardEvents: ViewModifier {
    let holdsSpace: Bool
    /// Une feuille comptée (`composerPanelYieldsToHost`) garde sa zone sûre ; le fil ignore aussi celle-ci.
    let yieldsToHost: Bool
    let onWillShow: () -> Void
    let onDidShow: () -> Void

    func body(content: Content) -> some View {
        content
            .ignoresSafeArea(yieldsToHost ? .keyboard : .all, edges: holdsSpace ? .bottom : [])
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in onWillShow() }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in onDidShow() }
    }
}
