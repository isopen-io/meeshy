import Combine
import SwiftUI
import UIKit
import MeeshyUI

/// **La vue d'appel vit dans SA fenêtre, au-dessus de toute présentation (#8725).**
///
/// Elle était un `.fullScreenCover` posé sur la racine. UIKit ne présente
/// qu'UN contrôleur modal par présentateur : dès que la racine présentait déjà
/// quelque chose — viewer de story, composer, feuille du flux qui porte les
/// réels, galerie image / vidéo / audio d'une conversation — la couverture
/// d'appel n'avait nulle part où se poser (« already presenting »). L'appel
/// sonnait sans vue : on ne pouvait ni décrocher, ni refuser, ni le voir.
///
/// Une `UIWindow` dédiée ne dépend d'AUCUNE présentation : elle se pose sur la
/// scène par-dessus la fenêtre principale, quel que soit ce que celle-ci
/// présente aujourd'hui ou présentera demain — aucun écran n'a à la câbler.
/// Réduire l'appel la retire : l'écran d'en dessous n'a jamais été démonté ni
/// recouvert d'un modal, il reprend la main tel quel.
enum CallWindowPresentation {
    /// La vue d'appel plein écran se montre-t-elle ? La même règle que la
    /// couverture qu'elle remplace : un appel vivant (ou son panneau de fin) en
    /// mode plein écran. Réduit (`.pip`, `.bubble`) ⇒ la fenêtre se retire.
    static func isVisible(callState: CallState, displayMode: CallDisplayMode) -> Bool {
        CallState.shouldPresentFullScreenCover(callState: callState, displayMode: displayMode)
    }

    /// Au-dessus de la fenêtre principale ET de tout ce qu'elle présente, sous
    /// les alertes système.
    static let windowLevel = UIWindow.Level(rawValue: UIWindow.Level.alert.rawValue - 1)
}

/// Ce que le présentateur demande à UIKit — une couture pour que le témoin
/// joue la montée et le retrait sans scène réelle.
@MainActor
protocol CallWindowHosting: AnyObject {
    /// `false` quand aucune scène n'est au premier plan (appel qui sonne
    /// pendant que l'app est en arrière-plan) : la montée se rejoue à
    /// l'activation de la scène.
    func show(_ manager: CallManager) -> Bool
    func hide()
    /// La scène `scene` s'est déconnectée : si elle portait la fenêtre
    /// d'appel, celle-ci est relâchée et la réponse est `true`.
    func releaseIfHosted(on scene: UIScene) -> Bool
}

/// Suit la pile d'appel et monte / retire la fenêtre selon
/// `CallWindowPresentation.isVisible`. Ne construit JAMAIS la pile : il lit
/// `CallManagerHost` (#7955), dont `manager` reste `nil` hors appel.
@MainActor
final class CallWindowPresenter {
    nonisolated deinit {}
    static let shared = CallWindowPresenter()

    private let hosting: CallWindowHosting
    private let viewing: ConversationViewingReporting
    private let clearing: CallScreenClearing
    private var clearedCallKey: String??
    private var subscription: AnyCancellable?
    private var activation: AnyCancellable?
    private var disconnection: AnyCancellable?
    private weak var pendingManager: CallManager?
    /// La pile dont l'écran est monté — pour le remonter si sa scène disparaît.
    private weak var shownManager: CallManager?
    private(set) var isShowing = false

    /// `viewing` : l'écran d'appel en grand fait quitter la conversation
    /// (#9065) ; réduit, l'utilisateur y revient s'il l'a sous les yeux.
    init(
        hosting: CallWindowHosting = CallOverlayWindowHost(),
        viewing: ConversationViewingReporting = ConversationViewingReporter.shared,
        clearing: CallScreenClearing = CallScreenClearer()
    ) {
        self.hosting = hosting
        self.viewing = viewing
        self.clearing = clearing
    }

    var isBound: Bool { subscription != nil }

    /// Idempotent : les deux racines (iPhone, iPad) le demandent au montage.
    func bind(host: CallManagerHost = .shared) {
        guard subscription == nil else { return }
        subscription = host.$manager
            .map { manager -> AnyPublisher<(CallManager, Bool)?, Never> in
                guard let manager else { return Just(nil).eraseToAnyPublisher() }
                return manager.$callState
                    .combineLatest(manager.$displayMode)
                    .map { (manager, CallWindowPresentation.isVisible(callState: $0, displayMode: $1)) }
                    .eraseToAnyPublisher()
            }
            .switchToLatest()
            // `@Published` émet en `willSet` : un saut de boucle laisse la pile
            // porter la nouvelle valeur quand la vue d'appel la lira.
            .receive(on: DispatchQueue.main)
            .sink { [weak self] update in
                self?.apply(manager: update?.0, visible: update?.1 ?? false)
            }
        activation = NotificationCenter.default
            .publisher(for: UIScene.didActivateNotification)
            .sink { [weak self] _ in self?.retryPendingShow() }
        // iPad : la fenêtre principale fermée en plein appel emportait l'écran
        // d'appel avec sa scène, `isShowing` restant vrai — l'appel continuait
        // sans écran. Il se remonte sur une scène restante.
        disconnection = NotificationCenter.default
            .publisher(for: UIScene.didDisconnectNotification)
            .sink { [weak self] note in
                guard let self, let scene = note.object as? UIScene,
                      self.isShowing, self.hosting.releaseIfHosted(on: scene) else { return }
                self.overlayLost()
            }
    }

    /// La fenêtre d'appel a perdu sa scène alors que l'appel la demandait
    /// encore : on la remonte ailleurs, ou à la prochaine activation de scène.
    func overlayLost() {
        guard isShowing else { return }
        isShowing = false
        guard let manager = shownManager else { return }
        pendingManager = manager
        retryPendingShow()
    }

    func retryPendingShow() {
        guard let manager = pendingManager else { return }
        apply(manager: manager, visible: true)
    }

    func apply(manager: CallManager?, visible: Bool) {
        viewing.setCallScreenShown(manager != nil && visible)
        guard let manager, visible else {
            pendingManager = nil
            shownManager = nil
            guard isShowing else { return }
            isShowing = false
            hosting.hide()
            return
        }
        guard !isShowing else { return }
        isShowing = hosting.show(manager)
        shownManager = manager
        pendingManager = isShowing ? nil : manager
        clearScreenOnceFor(manager)
    }

    private func clearScreenOnceFor(_ manager: CallManager) {
        guard isShowing, clearedCallKey != .some(manager.currentCallId) else { return }
        clearedCallKey = .some(manager.currentCallId)
        clearing.clearForCall()
    }
}

/// Un appel qui se lance, sonne ou se rejoint ferme tout clavier et toute
/// feuille de l'app : rien ne reste ouvert sous l'écran d'appel, ni ne
/// reparaît quand l'appel se réduit. Une fois par appel — revenir d'un appel
/// réduit ne ferme pas ce qu'on a ouvert pendant.
@MainActor
protocol CallScreenClearing: AnyObject {
    func clearForCall()
}

enum CallScreenSheets {
    /// Une feuille (y compris un popover) se ferme ; un plein écran, une
    /// alerte ou une présentation sur mesure restent.
    static func isSheet(_ style: UIModalPresentationStyle, isAlert: Bool) -> Bool {
        guard !isAlert else { return false }
        switch style {
        case .pageSheet, .formSheet, .automatic, .popover: return true
        default: return false
        }
    }

    /// Dans une pile de présentations, de la plus basse à la plus haute, le
    /// rang de la première feuille : la fermer depuis son présentateur
    /// emporte tout ce qui est posé au-dessus d'elle.
    static func firstSheetIndex(in chain: [(style: UIModalPresentationStyle, isAlert: Bool)]) -> Int? {
        chain.firstIndex { isSheet($0.style, isAlert: $0.isAlert) }
    }
}

@MainActor
final class CallScreenClearer: CallScreenClearing {
    nonisolated deinit {}

    func clearForCall() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        let windows = (DeviceLayout.activeWindowScene?.windows ?? [])
            .filter { !($0 is CallPassthroughWindow) && $0.windowLevel < CallReturnPoint.windowLevel }
        windows.forEach { window in
            window.endEditing(true)
            dismissSheets(above: window.rootViewController)
        }
    }

    private func dismissSheets(above root: UIViewController?) {
        var chain: [UIViewController] = []
        var cursor = root?.presentedViewController
        while let presented = cursor {
            chain.append(presented)
            cursor = presented.presentedViewController
        }
        let styles = chain.map { (style: $0.modalPresentationStyle, isAlert: $0 is UIAlertController) }
        guard let index = CallScreenSheets.firstSheetIndex(in: styles) else { return }
        chain[index].presentingViewController?.dismiss(animated: false)
    }
}

/// La fenêtre réelle. Créée à la montée, relâchée au retrait : hors appel,
/// aucune vue d'appel ne reste en mémoire.
@MainActor
final class CallOverlayWindowHost: CallWindowHosting {
    nonisolated deinit {}
    private var window: UIWindow?
    private weak var previousKeyWindow: UIWindow?

    func show(_ manager: CallManager) -> Bool {
        guard window == nil else { return true }
        // TOUJOURS la fenêtre principale (décision du porteur, 2026-10-14) : un appel lancé ou reçu pendant qu'une
        // conversation ou les réels ont leur propre fenêtre s'affiche là où vit sa présentation — et son PiP.
        guard let scene = CallWindowScene.target(activating: true) else { return false }
        let main = scene.keyWindow ?? scene.windows.first
        previousKeyWindow = main
        // Un clavier ouvert dans l'écran d'en dessous (réponse à une story,
        // composer) vit dans une fenêtre système PLUS HAUTE que la nôtre : il
        // recouvrirait les boutons Décrocher / Refuser.
        main?.endEditing(true)

        let controller = UIHostingController(rootView: CallView(callManager: manager, mesh: .shared))
        controller.view.backgroundColor = .clear
        let overlay = UIWindow(windowScene: scene)
        overlay.windowLevel = CallWindowPresentation.windowLevel
        overlay.overrideUserInterfaceStyle = main?.overrideUserInterfaceStyle ?? .unspecified
        overlay.rootViewController = controller
        overlay.accessibilityViewIsModal = true
        window = overlay

        let fade = CallShareCapsuleMotion.windowFade(reduceMotion: UIAccessibility.isReduceMotionEnabled, appearing: true, fromForm: CallPipMorph.consumeFormHandoff())
        overlay.alpha = fade > 0 ? 0 : 1
        overlay.makeKeyAndVisible()
        if fade > 0 { UIView.animate(withDuration: fade, delay: 0, options: [.curveEaseOut]) { overlay.alpha = 1 } }
        return true
    }

    func releaseIfHosted(on scene: UIScene) -> Bool {
        guard let overlay = window, overlay.windowScene == nil || overlay.windowScene === scene else { return false }
        window = nil
        previousKeyWindow = nil
        overlay.isHidden = true
        overlay.rootViewController = nil
        return true
    }

    func hide() {
        guard let overlay = window else { return }
        window = nil
        let restoreKey = previousKeyWindow
        previousKeyWindow = nil
        let finish = { [weak self] in
            overlay.isHidden = true
            overlay.rootViewController = nil
            // Un appel remonté pendant le fondu possède déjà sa fenêtre : lui
            // reprendre le statut de fenêtre clé la rendrait sourde au clavier.
            guard self?.window == nil else { return }
            restoreKey?.makeKey()
        }
        let fade = CallShareCapsuleMotion.windowFade(reduceMotion: UIAccessibility.isReduceMotionEnabled, appearing: false)
        UIView.animate(withDuration: fade, delay: 0, options: [.curveEaseIn]) {
            overlay.alpha = 0
        } completion: { _ in finish() }
    }
}

// MARK: - Le point de retour d'un appel réduit (#8739)

/// **Un appel réduit reste atteignable par-dessus tout plein écran (#8739).**
///
/// Réduit, l'appel retombait sur la pastille et la bulle montées dans la
/// racine : un viewer de story, une visionneuse image / vidéo ou le composer —
/// des présentations modales de la fenêtre principale — les recouvraient.
/// L'appel continuait, mais on ne pouvait y revenir qu'en fermant le plein
/// écran. La bulle vit désormais dans une fenêtre PASSE-PLAT au-dessus de la
/// fenêtre principale : elle ne capte que les touches posées sur elle, ne
/// devient jamais fenêtre clé, et la pastille couverte se replie en bulle.
enum CallReturnPoint {
    /// La fenêtre existe tant qu'un appel vivant est réduit, et pendant sa fin (#24389) : la vignette y dit
    /// « Appel terminé » avant de se résorber, au lieu de partir avec sa fenêtre.
    static func isWindowNeeded(callState: CallState, displayMode: CallDisplayMode, isHandingOff: Bool = false) -> Bool {
        guard displayMode != .fullScreen else { return callState.isActive && isHandingOff }
        return callState.isActive || callState.isEnded
    }

    /// La bulle se montre en mode bulle, et en mode pastille quand un plein
    /// écran recouvre la pastille. Jamais pendant le PiP système, qui est
    /// lui-même le point de retour.
    ///
    /// Dans la conversation de l'appel (#18457, #24156), le compteur d'en-tête
    /// suffit : la bulle s'y tait, en audio comme en vidéo.
    static func showsBubble(
        displayMode: CallDisplayMode,
        callState: CallState,
        isSystemPiPActive: Bool,
        isMainScreenCovered: Bool,
        isInCallConversation: Bool = false,
        isVideo: Bool = false
    ) -> Bool {
        switch CallReducedPresence.resolve(
            displayMode: displayMode,
            isActive: callState.isActive,
            isSystemPiPActive: isSystemPiPActive,
            isInCallConversation: isInCallConversation,
            isVideo: isVideo
        ) {
        case .bubble: return true
        case .pill: return isMainScreenCovered
        case .headerOnly, .none: return false
        }
    }

    /// #17763, P18.10 — pendant MON partage, l'appel réduit est la capsule qui
    /// porte « Arrêter » : ni le glissé ni VoiceOver ne la replient en bulle
    /// (même voie que le web, #17760). Hors partage, rien ne change (#17731).
    static func mayCollapseToBubble(isSharing: Bool) -> Bool {
        !isSharing
    }

    /// #17763 — la bulle ne se montre plus pendant mon partage que si un plein
    /// écran de l'app recouvre la capsule : « Arrêter » l'y accompagne. #19696 —
    /// l'appel réduit n'a plus aucun bouton d'appel ; « Arrêter le partage » est la
    /// seule commande qui reste, garde de confidentialité.
    static func showsShareStop(isSharing: Bool) -> Bool {
        isSharing
    }

    /// Une présentation PLEIN ÉCRAN de la racine recouvre la pastille ; une
    /// alerte ou une FEUILLE ne la recouvrent pas — sous une feuille, le bandeau
    /// reste visible en haut, et la vignette par-dessus ferait deux formes
    /// réduites à la fois (#24156).
    static func isCovered(root: UIViewController?) -> Bool {
        guard let presented = root?.presentedViewController else { return false }
        return !CallScreenSheets.isSheet(presented.modalPresentationStyle, isAlert: presented is UIAlertController)
            && !(presented is UIAlertController)
    }

    /// Le contrôleur qui décide de la barre d'état de l'app : la présentation
    /// la plus haute, puis l'enfant auquel elle délègue. Une fenêtre posée
    /// au-dessus prend la main sur la barre d'état — sans ce relais, la bulle
    /// ferait reparaître l'heure par-dessus une visionneuse qui la cache.
    static func statusBarOwner(root: UIViewController?) -> UIViewController? {
        guard var owner = root else { return nil }
        while let presented = owner.presentedViewController, !(presented is UIAlertController) {
            owner = presented
        }
        while let child = owner.childForStatusBarHidden {
            owner = child
        }
        return owner
    }

    /// Au-dessus de la fenêtre principale et de ses présentations, sous la
    /// vue d'appel plein écran.
    static let windowLevel = UIWindow.Level(rawValue: CallWindowPresentation.windowLevel.rawValue - 1)
}

/// Fenêtre passe-plat : seules les touches posées dans `interactiveFrame` lui
/// reviennent, toutes les autres descendent à l'app. Elle ne devient jamais
/// fenêtre clé : le clavier et le focus restent sur l'app.
final class CallPassthroughWindow: UIWindow {
    nonisolated deinit {}
    var interactiveFrame: CGRect = .zero

    override var canBecomeKey: Bool { false }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        guard interactiveFrame.contains(point) else { return nil }
        return super.hitTest(point, with: event)
    }
}

/// Le cadre touchable de la bulle, remonté par la mise en page — jamais lu
/// sur une fenêtre pendant le rendu (#8772).
struct CallReturnPointFrameKey: PreferenceKey {
    static let defaultValue: CGRect = .zero
    static func reduce(value: inout CGRect, nextValue: () -> CGRect) {
        let next = nextValue()
        guard !next.isEmpty else { return }
        value = next
    }
}

/// Ce que l'écran de l'app montre en dessous : un plein écran recouvre-t-il
/// la pastille ?
@MainActor
final class CallScreenCoverage: ObservableObject {
    nonisolated deinit {}
    @Published private(set) var isMainScreenCovered = false
    /// La conversation que l'écran principal montre, relue à la même cadence
    /// que le recouvrement : la bulle sait ainsi si elle est dans la
    /// conversation de l'appel (#18457).
    @Published private(set) var visibleConversationId: String?

    func update(_ isCovered: Bool) {
        guard isCovered != isMainScreenCovered else { return }
        isMainScreenCovered = isCovered
    }

    func update(visibleConversationId: String?) {
        guard visibleConversationId != self.visibleConversationId else { return }
        self.visibleConversationId = visibleConversationId
    }
}

@MainActor
final class CallReturnPointFrameSink {
    nonisolated deinit {}
    private weak var window: CallPassthroughWindow?

    init(window: CallPassthroughWindow?) {
        self.window = window
    }

    func update(_ frame: CGRect) {
        window?.interactiveFrame = frame
    }
}

struct CallReturnPointRoot: View {
    @ObservedObject var callManager: CallManager
    @ObservedObject var coverage: CallScreenCoverage
    let frameSink: CallReturnPointFrameSink

    var body: some View {
        ZStack(alignment: .top) {
            bubble
            // #23183 — la grande bannière d'un appel au premier plan partage la fenêtre
            // passe-plat de la bulle : l'écran d'en dessous reste touchable.
            CallInAppBannerView(callManager: callManager)
        }
        // #24156 — seule pendant la sonnerie, la bannière serait centrée par le contrôleur hôte.
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .onPreferenceChange(CallReturnPointFrameKey.self) { frameSink.update($0) }
    }

    private var bubble: some View {
        CallBubbleView(callManager: callManager,
            isMainScreenCovered: coverage.isMainScreenCovered,
            isInCallConversation: CallReducedPresence.isInCallConversation(
                visibleConversationId: coverage.visibleConversationId,
                callConversationId: callManager.conversationId
            )
        )
            .meeshyAnimation(MeeshyAnimation.springDefault, reduced: MeeshyMotion.reducedFade, value: callManager.displayMode)
    }
}

@MainActor
protocol CallReturnPointHosting: AnyObject {
    func show(_ manager: CallManager, coverage: CallScreenCoverage) -> Bool
    func hide()
    /// Recopie la barre d'état de l'écran d'en dessous.
    func refreshAppearance()
    /// Voir `CallWindowHosting.releaseIfHosted(on:)`.
    func releaseIfHosted(on scene: UIScene) -> Bool
}

/// Le contrôleur de la fenêtre passe-plat ne décide pas de la barre d'état :
/// il rend celle de l'écran que l'app montre en dessous.
final class CallReturnPointController: UIHostingController<CallReturnPointRoot> {
    nonisolated deinit {}
    private var followed: (hidden: Bool, style: UIStatusBarStyle)?

    private var appOwner: UIViewController? {
        CallReturnPoint.statusBarOwner(root: DeviceLayout.measurementWindow?.rootViewController)
    }

    override var prefersStatusBarHidden: Bool { appOwner?.prefersStatusBarHidden ?? false }
    override var preferredStatusBarStyle: UIStatusBarStyle { appOwner?.preferredStatusBarStyle ?? .default }

    func followAppStatusBar() {
        let owner = appOwner
        let current = (hidden: owner?.prefersStatusBarHidden ?? false, style: owner?.preferredStatusBarStyle ?? .default)
        guard followed.map({ $0.hidden != current.hidden || $0.style != current.style }) ?? true else { return }
        followed = current
        setNeedsStatusBarAppearanceUpdate()
    }
}

/// Monte la fenêtre passe-plat tant qu'un appel est réduit. Le recouvrement
/// de la pastille se relit à la cadence de `coveragePollInterval` : un
/// plein écran SwiftUI ne prévient pas l'écran qu'il recouvre (#9052).
@MainActor
final class CallReturnPointPresenter {
    nonisolated deinit {}
    static let shared = CallReturnPointPresenter()
    static let coveragePollInterval: TimeInterval = 0.3

    let coverage: CallScreenCoverage
    private let hosting: CallReturnPointHosting
    private let probe: @MainActor () -> Bool
    private var subscription: AnyCancellable?
    private var activation: AnyCancellable?
    private var polling: AnyCancellable?
    private var disconnection: AnyCancellable?
    private weak var pendingManager: CallManager?
    private weak var shownManager: CallManager?
    private(set) var isShowing = false

    init(
        hosting: CallReturnPointHosting = CallReturnPointWindowHost(),
        coverage: CallScreenCoverage = CallScreenCoverage(),
        probe: @escaping @MainActor () -> Bool = {
            CallReturnPoint.isCovered(root: DeviceLayout.measurementWindow?.rootViewController)
        }
    ) {
        self.hosting = hosting
        self.coverage = coverage
        self.probe = probe
    }

    var isBound: Bool { subscription != nil }

    func bind(host: CallManagerHost = .shared) {
        guard subscription == nil else { return }
        subscription = host.$manager
            .map { manager -> AnyPublisher<(CallManager, Bool)?, Never> in
                guard let manager else { return Just(nil).eraseToAnyPublisher() }
                return manager.$callState
                    .combineLatest(manager.$displayMode, CallFormHandoff.shared.$isHandingOff)
                    .map { state, mode, handingOff in
                        (manager, CallReturnPoint.isWindowNeeded(callState: state, displayMode: mode, isHandingOff: handingOff))
                    }
                    .eraseToAnyPublisher()
            }
            .switchToLatest()
            .receive(on: DispatchQueue.main)
            .sink { [weak self] update in
                self?.apply(manager: update?.0, needed: update?.1 ?? false)
            }
        activation = NotificationCenter.default
            .publisher(for: UIScene.didActivateNotification)
            .sink { [weak self] _ in self?.retryPendingShow() }
        disconnection = NotificationCenter.default
            .publisher(for: UIScene.didDisconnectNotification)
            .sink { [weak self] note in
                guard let self, let scene = note.object as? UIScene,
                      self.isShowing, self.hosting.releaseIfHosted(on: scene) else { return }
                self.overlayLost()
            }
    }

    func retryPendingShow() {
        guard let manager = pendingManager else { return }
        apply(manager: manager, needed: true)
    }

    /// La bulle a perdu sa scène (fenêtre fermée sur iPad) : remontée ailleurs.
    func overlayLost() {
        guard isShowing else { return }
        isShowing = false
        polling = nil
        guard let manager = shownManager else { return }
        pendingManager = manager
        retryPendingShow()
    }

    func apply(manager: CallManager?, needed: Bool) {
        guard let manager, needed else {
            pendingManager = nil
            shownManager = nil
            guard isShowing else { return }
            isShowing = false
            polling = nil
            coverage.update(false)
            hosting.hide()
            return
        }
        guard !isShowing else { return }
        isShowing = hosting.show(manager, coverage: coverage)
        shownManager = manager
        pendingManager = isShowing ? nil : manager
        guard isShowing else { return }
        refreshCoverage()
        polling = Timer.publish(every: Self.coveragePollInterval, tolerance: 0.1, on: .main, in: .common)
            .autoconnect()
            .sink { [weak self] _ in self?.refreshCoverage() }
    }

    /// La conversation que l'écran principal montre, remise par la racine (la
    /// seule à connaître son routeur) ; relue à chaque passage de la sonde (#18457).
    var visibleConversationProvider: (() -> String?)?

    func refreshCoverage() {
        coverage.update(probe())
        coverage.update(visibleConversationId: visibleConversationProvider?())
        hosting.refreshAppearance()
    }
}

@MainActor
final class CallReturnPointWindowHost: CallReturnPointHosting {
    nonisolated deinit {}
    private var window: CallPassthroughWindow?

    func refreshAppearance() {
        (window?.rootViewController as? CallReturnPointController)?.followAppStatusBar()
    }

    func show(_ manager: CallManager, coverage: CallScreenCoverage) -> Bool {
        guard window == nil else { return true }
        guard let scene = CallWindowScene.target() else { return false }
        let overlay = CallPassthroughWindow(windowScene: scene)
        let root = CallReturnPointRoot(
            callManager: manager,
            coverage: coverage,
            frameSink: CallReturnPointFrameSink(window: overlay)
        )
        let controller = CallReturnPointController(rootView: root)
        controller.view.backgroundColor = .clear
        overlay.windowLevel = CallReturnPoint.windowLevel
        overlay.overrideUserInterfaceStyle = DeviceLayout.measurementWindow?.overrideUserInterfaceStyle ?? .unspecified
        overlay.rootViewController = controller
        overlay.isHidden = false
        window = overlay
        return true
    }

    func hide() {
        guard let overlay = window else { return }
        window = nil
        Task { @MainActor in
            overlay.isHidden = true
            overlay.rootViewController = nil
        }
    }

    func releaseIfHosted(on scene: UIScene) -> Bool {
        guard let overlay = window, overlay.windowScene == nil || overlay.windowScene === scene else { return false }
        hide()
        return true
    }
}


/// La scène où un appel se montre : la fenêtre principale, ramenée au premier plan si une fenêtre détachée
/// l'occupait ; à défaut (un seul écran, registre pas encore servi), la scène active.
@MainActor
enum CallWindowScene {
    /// `activating` : l'écran d'appel lui-même ramène la fenêtre principale ; le point de retour, réaffiché à chaque
    /// réduction, ne vole jamais le focus. Ni l'un ni l'autre sur un appareil à fenêtre unique, ni app inactive
    /// (bannière CallKit, Centre de contrôle).
    static func target(activating: Bool = false) -> UIWindowScene? {
        guard let primary = MainWindowRegistry.shared.primaryWindowScene,
              primary.activationState != .unattached else {
            return DeviceLayout.activeWindowScene
        }
        if activating,
           UIApplication.shared.supportsMultipleScenes,
           UIApplication.shared.applicationState == .active,
           primary.activationState != .foregroundActive {
            UIApplication.shared.requestSceneSessionActivation(primary.session, userActivity: nil, options: nil)
        }
        return primary
    }
}
