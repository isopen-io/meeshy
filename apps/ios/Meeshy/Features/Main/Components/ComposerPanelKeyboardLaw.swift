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
    case conversation, preview, storyViewer, mediaReply, postDetail, feedComments, profileQuick

    var keyboardMargin: ComposerKeyboardMargin {
        switch self {
        case .conversation, .preview: .system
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

/// **Clavier → panneau sans saut.** Chez un hôte `.system`, clavier levé, le
/// panneau PREND sa place d'un coup, dans la passe où le clavier s'en va : la
/// barre ne bouge pas, le clavier glisse et le découvre. Ailleurs, ou sans
/// clavier, il monte dans le ressort du kit.
nonisolated enum ComposerPanelArrival: Equatable, Sendable {
    case ridesKeyboard
    case rises

    static func resolve(keyboardShown: Bool, margin: ComposerKeyboardMargin) -> Self {
        keyboardShown && margin.panelHoldsKeyboardSpace ? .ridesKeyboard : .rises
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

    static func waitsForKeyboard(margin: ComposerKeyboardMargin) -> Bool { margin.panelHoldsKeyboardSpace }

    private enum Phase: Equatable, Sendable { case idle, awaiting, rising }
    private var phase = Phase.idle

    var awaiting: Bool { phase != .idle }

    mutating func request() { phase = .awaiting }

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

/// **Le relais panneau ↔ clavier de la barre**, hors du corps de la vue : l'attente du clavier et l'écart relevé
/// ne sont pas dessinés, donc ne vivent pas dans un `@State` qui recalculerait la barre à chaque écriture.
/// `close` ferme le panneau avec l'arrivée donnée (`UniversalComposerBar.setPanel`).
final class ComposerPanelKeyboardDriver {
    nonisolated deinit {}
    typealias Close = @MainActor (ComposerPanelArrival) -> Void

    private var handoff = ComposerPanelKeyboardReturn()
    let probe = ComposerDockedKeyboardProbe()

    /// Le champ prend le focus panneau ouvert : chez un hôte `.system`, le panneau attend le clavier ; ailleurs il
    /// cède sur le ressort pendant que le clavier monte, comme avant la recette 1.
    func awaitKeyboard(margin: ComposerKeyboardMargin, close: @escaping Close) {
        guard ComposerPanelKeyboardReturn.waitsForKeyboard(margin: margin) else { return close(.rises) }
        guard !handoff.awaiting else { return }
        handoff.request()
        Task { @MainActor [weak self] in
            guard await cancellableSleep(for: ComposerPanelKeyboardReturn.wait), self?.handoff.timedOut() == true else { return }
            close(.rises)
        }
    }

    /// `keyboardWillShow` : le clavier demandé est en route ; un clavier lent garde le panneau jusqu'au plafond long.
    func keyboardWillShow(close: @escaping Close) {
        guard handoff.keyboardWillShow() else { return }
        Task { @MainActor [weak self] in
            guard await cancellableSleep(for: ComposerPanelKeyboardReturn.risingCap), self?.handoff.risingTimedOut() == true else { return }
            close(.rises)
        }
    }

    /// `keyboardDidShow` : le clavier couvre le panneau, qui part d'un coup ; la barre reprend la marge du clavier.
    func keyboardDidShow(panelOpen: Bool, close: Close) {
        guard handoff.keyboardArrived(), panelOpen else { return }
        close(.ridesKeyboard)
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
