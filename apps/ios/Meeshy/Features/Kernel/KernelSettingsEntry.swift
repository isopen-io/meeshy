import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// Entrée « My Kernel » de l'écran Sécurité : ouvre le coffre en feuille.
/// Le coffre vit dans sa propre pile de navigation, ses réglages s'y empilent.
struct KernelSettingsEntry: View {
    @State private var isPresented = false
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.colorScheme) private var scheme

    private static var open: String { String(localized: "kernel.entry.open", defaultValue: "Ouvrir My Kernel", bundle: .main) }
    private static var summary: String {
        String(localized: "kernel.entry.summary", defaultValue: "Un coffre chiffré sur ton téléphone, ouvert par ton code. Meeshy ne reçoit pas ce code.", bundle: .main)
    }

    /// Le coffre à côté de sa phrase ; au-dessus d'elle quand le texte est très grand.
    private var layout: AnyLayout {
        typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: MeeshySpacing.md))
            : AnyLayout(HStackLayout(spacing: MeeshySpacing.lg))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            SettingsSectionHeader(title: String(localized: "kernel.title", defaultValue: "Kernel", bundle: .main), icon: "lock.square.stack.fill", color: MeeshyColors.indigo400Hex)
            MeeshyGroupCard(surface: .accent, tint: MeeshyColors.brandPrimary, label: "\(Self.open). \(Self.summary)", onPress: { isPresented = true }) {
                layout {
                    KernelVaultArt(side: 84).accessibilityHidden(true)
                        .environment(\.kernelHoldsKept, KernelKeptAvailability.shared.verdict() == .served)
                    VStack(alignment: .leading, spacing: MeeshySpacing.xsPlus) {
                        Text(Self.open).font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .bold))
                        Text(Self.summary).font(MeeshyFont.relative(MeeshyFont.subheadSize))
                            .foregroundStyle(MeeshyColors.textSecondary(isDark: scheme == .dark))
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(MeeshySpacing.lg)
            }
            .accessibilityIdentifier("security.kernel")
        }
        .sheet(isPresented: $isPresented) { KernelSettingsSheet() }
    }
}

/// La feuille garde le modèle en vie le temps de l'ouverture ; la fermer, c'est
/// SORTIR du Kernel : clés effacées et session serveur révoquée. Réglages et
/// le toast « Gardé dans … · Ouvrir » la montent.
struct KernelSettingsSheet: View {
    /// Montée par UIKit (`KernelOpenPresenter`), la feuille se referme par lui.
    private let onClose: (() -> Void)?
    private let look: KernelScreenLook
    @StateObject private var model: KernelVaultModel
    @Environment(\.dismiss) private var dismiss

    init(model: @escaping @autoclosure () -> KernelVaultModel = KernelVaultModel.forNewScreen(), look: KernelScreenLook = .sheet,
         onClose: (() -> Void)? = nil) {
        _model = StateObject(wrappedValue: model())
        self.look = look
        self.onClose = onClose
    }

    var body: some View {
        NavigationStack {
            Group {
                if model.isAvailable { KernelRootView(model: model, onLeave: close, hostOwnsExit: true) } else { KernelUnavailableView() }
            }
            .toolbar { ToolbarItem(placement: .cancellationAction) { exitButton } }
        }
        // Ce qui attendait dans la file finit de partir sans l'écran (#22949).
        .onDisappear {
            if KernelLingering.shared.holds(model) || !KernelQueueRunner.shared.takesOver(model) { KernelLingering.shared.hostClosed(model) }
        }
        // Une publication gardée s'ouvre là où elle vit : le Kernel se referme d'abord, clés effacées (#26059). Seul « Voir
        // dans la conversation » le retient (`KernelLingering.leave`).
        .closesForConversationOpening(.sheet, close: close)
    }

    /// « Fermer » d'une feuille ; « < » d'un plein écran, qui ramène à la liste.
    @ViewBuilder private var exitButton: some View {
        switch look {
        case .sheet:
            Button(String(localized: "kernel.close", defaultValue: "Fermer"), action: close)
        case .fullScreen:
            Button(action: close) { Image(systemName: "chevron.backward") }
                .accessibilityLabel(String(localized: "a11y.back", bundle: .main))
                .accessibilityIdentifier("kernel.back")
        }
    }

    private func close() {
        guard let onClose else { return dismiss() }
        onClose()
    }
}

/// Comment le Kernel se présente : en feuille, ou en plein écran avec « < » et le glissé du bord de tête.
enum KernelScreenLook: Equatable { case sheet, fullScreen }

/// **G7 — « Ouvrir » du toast mène au Kernel, quel que soit l'hôte** (#22451).
/// Le toast est global et vit quelques secondes : l'hôte qui a gardé (panneau
/// replié, feuille Sources fermée, visionneuse quittée) peut ne plus être là.
/// Le Kernel se présente donc au-dessus de ce qui est présenté à cet instant —
/// une feuille posée à la racine y serait refusée sans bruit —, code demandé.
///
/// Tant qu'il est là, il passe devant ce qui joue : une story se fige au lieu
/// de finir dessous et de le refermer avec son lecteur (#26059).
///
/// Un panneau d'ajout encore à l'écran passe d'abord (#22948, décision 21) : le
/// toast y mène à l'onglet « My Kernel », sans feuille par-dessus la conversation.
@MainActor
final class KernelOpenPresenter {
    nonisolated deinit {}
    static let shared = KernelOpenPresenter()
    static let holder = "kernel"

    private let interruption: PlaybackInterruption
    private let top: @MainActor () -> UIViewController?
    private var closer: KernelScreenCloser?
    /// L'ouverture qui attend qu'un autre écran ait fini de paraître ou de se fermer.
    private var opening: Task<Void, Never>?
    private let inlineHosts = NSHashTable<AnyObject>.weakObjects()
    private let presentsSheet: (@MainActor (KernelChatRequest?) -> Void)?

    /// `presentsSheet` : ce qui remplace la feuille UIKit (témoins).
    init(presentsSheet: (@MainActor (KernelChatRequest?) -> Void)? = nil,
         interruption: PlaybackInterruption = .shared,
         top: @escaping @MainActor () -> UIViewController? = { KernelOpenPresenter.topViewController() }) {
        self.presentsSheet = presentsSheet
        self.interruption = interruption
        self.top = top
    }

    /// Retenu faiblement, et interrogé au toucher : un panneau parti ne répond plus.
    func register(_ inlineHost: any KernelInlineHost) {
        inlineHosts.add(inlineHost)
    }

    /// `chip` : ce que le Kernel ouvert montre d'abord. Un panneau d'ajout choisit des pièces, il ne montre pas les chats
    /// rangés : eux s'ouvrent toujours en feuille (#26777).
    ///
    /// `request` : le chat rangé qu'on veut atteindre. Le Kernel ouvert y mène aussitôt (#26802).
    ///
    /// `look` : en plein écran, il passe devant tout, panneau d'ajout compris.
    func open(on chip: KernelHomeChip = .home, for request: KernelChatRequest? = nil, as look: KernelScreenLook = .sheet) {
        let inline = inlineHosts.allObjects.compactMap { $0 as? any KernelInlineHost }.first { $0.isOnScreen }
        if let inline, chip != .chats, look == .sheet { return inline.openKernel(on: chip) }
        guard let presentsSheet else {
            let exit = KernelScreenCloser()
            return open(as: look, closedBy: exit) {
                KernelHostedScenePhase { KernelSettingsSheet(look: look, onClose: { exit.close() }) }
                    .environment(\.kernelOpensOn, KernelHomeOpening(chip: chip))
                    .environment(\.kernelChatRequest, request)
            }
        }
        presentsSheet(request)
    }

    func open(as look: KernelScreenLook = .sheet, closedBy exit: KernelScreenCloser = KernelScreenCloser(),
              @ViewBuilder _ sheet: () -> some View) {
        guard opening == nil, closer?.isInPlace != true else { return }
        let controller = KernelOpenController(rootView: sheet())
        controller.onShown = { [interruption] in interruption.begin(by: Self.holder) }
        controller.onGone = { [interruption] in interruption.end(by: Self.holder) }
        if look == .fullScreen {
            controller.modalPresentationStyle = .fullScreen
            controller.modalTransitionStyle = .crossDissolve
            controller.edgeBack = KernelEdgeBack { exit.close() }
        }
        exit.screen = controller
        closer = exit
        guard let host = top(), !host.isCaughtInTransition else { return showOnceFree(controller) }
        show(controller, on: host)
    }

    private func showOnceFree(_ controller: UIViewController) {
        opening = Task {
            defer { opening = nil }
            // Touchée depuis l'écran verrouillé, une notification arrive avant que la fenêtre soit devant (#26802).
            for _ in 0..<40 where top() == nil {
                guard await cancellableSleep(for: .milliseconds(50)) else { return }
            }
            await UIViewController.untilNoneMoves(above: top)
            guard !Task.isCancelled, let host = top() else { return }
            show(controller, on: host)
        }
    }

    private func show(_ controller: UIViewController, on host: UIViewController) {
        host.present(controller, animated: true)
        // Refusé par UIKit, ou remis à plus tard : rien n'est devant, rien ne se fige avant qu'il ne paraisse.
        guard controller.presentingViewController != nil else { return }
        interruption.begin(by: Self.holder)
    }

    func close() {
        opening?.cancel()
        closer?.close()
    }

    private static func topViewController() -> UIViewController? {
        var top = DeviceLayout.activeWindow?.rootViewController
        while let presented = top?.presentedViewController, !presented.isBeingDismissed {
            top = presented
        }
        return top
    }
}

/// Dit son arrivée, même tardive, et son départ quel qu'en soit le chemin : « Fermer », un glissé vers le bas, ou l'hôte
/// emporté. Couvert par un écran plus haut, il n'est pas parti.
private final class KernelOpenController<Content: View>: UIHostingController<Content> {
    var onShown: (() -> Void)?
    var onGone: (() -> Void)?
    /// Le glissé du bord d'un plein écran ; une feuille se glisse vers le bas.
    var edgeBack: KernelEdgeBack?

    nonisolated deinit {}

    override func viewDidLoad() {
        super.viewDidLoad()
        edgeBack?.install(on: view)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        onShown?()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        guard isBeingDismissed || presentingViewController == nil else { return }
        onGone?()
        (onShown, onGone) = (nil, nil)
    }
}

/// **Le glissé depuis le bord de tête referme le plein écran du Kernel**, comme « < ». Présenté et non poussé, il n'a pas le
/// retour de la pile. Un défilement horizontal parti du bord lui cède.
@MainActor
final class KernelEdgeBack: NSObject, UIGestureRecognizerDelegate {
    /// En deçà, et sans élan, le doigt a renoncé.
    nonisolated static let distance: CGFloat = 60
    nonisolated static let speed: CGFloat = 500

    private let onBack: () -> Void

    nonisolated deinit {}

    init(onBack: @escaping () -> Void) {
        self.onBack = onBack
        super.init()
    }

    func install(on view: UIView) {
        let pan = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(panned(_:)))
        pan.edges = view.effectiveUserInterfaceLayoutDirection == .rightToLeft ? .right : .left
        pan.delegate = self
        view.addGestureRecognizer(pan)
    }

    /// `travel` et `velocity` vers l'intérieur de l'écran.
    nonisolated static func goesBack(travel: CGFloat, velocity: CGFloat) -> Bool {
        travel > 0 && velocity >= 0 && (travel >= distance || velocity >= speed)
    }

    @objc private func panned(_ pan: UIScreenEdgePanGestureRecognizer) {
        guard pan.state == .ended, let view = pan.view else { return }
        let inward: CGFloat = pan.edges == .right ? -1 : 1
        guard Self.goesBack(travel: pan.translation(in: view).x * inward, velocity: pan.velocity(in: view).x * inward) else { return }
        onBack()
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldBeRequiredToFailBy otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        otherGestureRecognizer is UIPanGestureRecognizer
    }
}

/// **« Fermer » d'un écran du Kernel présenté par UIKit** (#26521) : il agit sur l'écran lui-même, jamais sur ce que l'app a
/// cru présenter. UIKit refuse de fermer pendant une animation : la fermeture attend qu'elle finisse. Demandée deux fois, elle
/// n'emporte pas l'écran du dessous.
@MainActor
final class KernelScreenCloser {
    nonisolated deinit {}
    /// Tenu par UIKit tant qu'il est à l'écran.
    weak var screen: UIViewController?
    private var isAsked = false
    private var hasBeenShown = false
    /// Fermé par la fin de la session : personne n'a renoncé à ce que l'écran montrait.
    private(set) var isSessionOver = false

    /// Devant, même couvert, et pas en train de partir.
    var isInPlace: Bool {
        guard let screen else { return false }
        return screen.presentingViewController != nil && !screen.isBeingDismissed
    }

    var isStillAsked: Bool { isInPlace && !isAsked }

    /// « Fermer » touché juste avant garde son sens.
    func closeForSessionEnd() {
        if !isAsked { isSessionOver = true }
        close()
    }

    func close() {
        guard !isAsked else { return }
        isAsked = true
        guard !hasLeft() else { return }
        Task {
            for _ in 0..<100 {
                guard await cancellableSleep(for: .milliseconds(50)), !hasLeft() else { return }
            }
            isAsked = false
        }
    }

    /// Le présentateur referme aussi ce que cet écran a présenté ; `screen.dismiss` n'aurait fermé que l'écran du dessus.
    private func hasLeft() -> Bool {
        guard let screen else { return true }
        guard let presenter = screen.presentingViewController else { return hasBeenShown }
        hasBeenShown = true
        if !screen.isCaughtInTransition { presenter.dismiss(animated: true) }
        return false
    }
}

extension UIViewController {
    /// Un écran paraît ou s'en va, ici ou au-dessus : UIKit refuse alors d'en présenter ou d'en fermer un autre.
    var isCaughtInTransition: Bool {
        sequence(first: self as UIViewController) { $0.presentedViewController }.contains { $0.isBeingPresented || $0.isBeingDismissed }
    }

    /// Un écran qui paraît ou se ferme encore laisse d'abord la place, deux secondes au plus.
    static func untilNoneMoves(above top: @MainActor () -> UIViewController?) async {
        for _ in 0..<40 {
            guard top()?.isCaughtInTransition == true, await cancellableSleep(for: .milliseconds(50)) else { return }
        }
    }
}

/// Un hôte qui montre le Kernel EN LIGNE.
@MainActor
protocol KernelInlineHost: AnyObject {
    /// Vu à cet instant : dans une fenêtre, et rien de présenté par-dessus.
    var isOnScreen: Bool { get }
    func openKernel(on chip: KernelHomeChip)
}

/// Posée derrière un panneau qui sert l'onglet « My Kernel » : tant qu'elle est
/// à l'écran, « Ouvrir » du toast y mène (#22948).
struct KernelInlineHostProbe: UIViewRepresentable {
    let onOpen: (KernelHomeChip) -> Void

    func makeUIView(context: Context) -> ProbeView {
        let probe = ProbeView()
        probe.isUserInteractionEnabled = false
        probe.onOpen = onOpen
        KernelOpenPresenter.shared.register(probe)
        return probe
    }

    func updateUIView(_ uiView: ProbeView, context: Context) { uiView.onOpen = onOpen }

    final class ProbeView: UIView, KernelInlineHost {
        var onOpen: ((KernelHomeChip) -> Void)?

        nonisolated deinit {}

        var isOnScreen: Bool {
            guard let window, window.bounds.intersects(convert(bounds, to: window)), !bounds.isEmpty else { return false }
            var responder: UIResponder? = self
            while let current = responder, !(current is UIViewController) { responder = current.next }
            guard let cover = (responder as? UIViewController)?.presentedViewController else { return true }
            return cover.isBeingDismissed
        }

        func openKernel(on chip: KernelHomeChip) { onOpen?(chip) }
    }
}

/// **La phase de la scène, pour une vue montée par UIKit** : hors d'une scène
/// SwiftUI, `scenePhase` n'est jamais `.active`, et le bouclier du Kernel
/// floutait tout. Elle se lit de la SCÈNE de la fenêtre hôte, jamais de
/// l'application : sur iPad, une fenêtre du Kernel passée à l'arrière-plan
/// pendant qu'une autre fenêtre Meeshy reste devant laisse l'application
/// active — le Kernel doit pourtant se refermer et se flouter.
struct KernelHostedScenePhase<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @StateObject private var tracker = KernelScenePhaseTracker()

    var body: some View {
        content()
            .environment(\.scenePhase, tracker.phase)
            .background(KernelWindowSceneReader { scene in
                tracker.attach(to: scene, initial: KernelScenePhaseTracker.phase(of: scene.activationState))
            })
    }
}

/// Suit UNE scène par ses propres notifications (`object: scene`) : une autre
/// fenêtre, ou l'application entière, ne la fait pas changer de phase.
@MainActor
final class KernelScenePhaseTracker: ObservableObject {
    nonisolated deinit {}
    @Published private(set) var phase: ScenePhase
    private let center: NotificationCenter
    private var observers: [NSObjectProtocol] = []
    private weak var scene: AnyObject?

    /// Avant d'être posée dans une fenêtre, la vue n'a pas de scène : elle
    /// reste floutée (`.inactive`) plutôt que de montrer le coffre en aveugle.
    init(center: NotificationCenter = .default, initial: ScenePhase = .inactive) {
        self.center = center
        self.phase = initial
    }

    func attach(to scene: AnyObject, initial: ScenePhase) {
        guard scene !== self.scene else { return }
        observers.forEach(center.removeObserver)
        self.scene = scene
        phase = initial
        let transitions: [(Notification.Name, ScenePhase)] = [
            (UIScene.didActivateNotification, .active),
            (UIScene.willDeactivateNotification, .inactive),
            (UIScene.willEnterForegroundNotification, .inactive),
            (UIScene.didEnterBackgroundNotification, .background),
        ]
        observers = transitions.map { name, next in
            center.addObserver(forName: name, object: scene, queue: nil) { [weak self] _ in
                MainActor.assumeIsolated { self?.phase = next }
            }
        }
    }

    nonisolated static func phase(of state: UIScene.ActivationState) -> ScenePhase {
        switch state {
        case .foregroundActive: return .active
        case .foregroundInactive: return .inactive
        case .background, .unattached: return .background
        @unknown default: return .background
        }
    }
}

/// Rend la scène de la fenêtre où la vue est posée, dès qu'elle y est posée.
private struct KernelWindowSceneReader: UIViewRepresentable {
    let onScene: (UIWindowScene) -> Void

    func makeUIView(context: Context) -> SceneProbe {
        let probe = SceneProbe()
        probe.isUserInteractionEnabled = false
        probe.onScene = onScene
        return probe
    }

    func updateUIView(_ uiView: SceneProbe, context: Context) { uiView.onScene = onScene }

    final class SceneProbe: UIView {
        var onScene: ((UIWindowScene) -> Void)?

        nonisolated deinit {}

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard let scene = window?.windowScene else { return }
            // Hors de la passe de rendu : la phase publiée ne se change pas pendant une mise à jour de vue.
            Task { @MainActor [weak self] in self?.onScene?(scene) }
        }
    }
}

/// #22601 — l'entrée n'existe que sur un serveur qui SERT le Kernel. Un serveur
/// jamais vu est appris par la lecture de l'état du coffre (son premier appel
/// réel, sans sonde de plus) ; un verdict connu ne coûte aucune requête.
/// #22695 — et dans un build qui embarque le client OPAQUE : sans lui, le coffre
/// ne s'ouvre pas, donc l'entrée est absente plutôt qu'un écran « indisponible ».
enum KernelEntryAvailability {
    static func isShown(_ verdict: GatewayCapabilityVerdict, hasClient: Bool) -> Bool {
        hasClient && verdict == .served
    }

    /// Un build sans client n'interroge jamais `/me/kernel` : l'entrée y est
    /// absente quoi que serve le serveur (tout build de CI et de production
    /// tant que la release du client n'est pas publiée).
    @MainActor
    static func resolve(
        hasClient: Bool = KernelOpaqueProvider.isEmbedded,
        memory: GatewayCapabilityMemory = .shared,
        origin: String = GatewayCapabilityMemory.currentOrigin,
        readStatus: @MainActor () async -> Void = { _ = try? await KernelService.shared.status() }
    ) async -> GatewayCapabilityVerdict {
        if hasClient, memory.verdict(.kernel, origin: origin) == .unknown { await readStatus() }
        return memory.verdict(.kernel, origin: origin)
    }

    /// #22453 — **Qui peut GARDER dans le Kernel** : le SEUL prédicat des trois
    /// chemins (appui long, plein écran, publication). Un invité n'a pas de
    /// Kernel — le coffre est celui d'un compte — et le verdict du serveur,
    /// gardé par origine sans expiration, survit à un passage en invité : la
    /// disponibilité seule ne suffit donc jamais.
    nonisolated static func offersKeep(kernelAvailable: Bool, isRegistered: Bool) -> Bool {
        kernelAvailable && isRegistered
    }

    /// La MÊME loi que l'entrée des réglages : un serveur CONNU pour servir le
    /// Kernel, et un build qui embarque le client. Lu de la mémoire, sans
    /// requête : un menu d'appui long n'attend pas le réseau.
    @MainActor
    static func isAvailable(memory: GatewayCapabilityMemory = .shared,
                            origin: String = GatewayCapabilityMemory.currentOrigin,
                            hasClient: Bool = KernelOpaqueProvider.isEmbedded) -> Bool {
        isShown(memory.verdict(.kernel, origin: origin), hasClient: hasClient)
    }

    /// Ce qu'on sait du Kernel de ce serveur, sans requête ; un build sans client n'a rien à demander.
    @MainActor
    static func known(memory: GatewayCapabilityMemory = .shared, origin: String = GatewayCapabilityMemory.currentOrigin,
                      hasClient: Bool = KernelOpaqueProvider.isEmbedded) -> GatewayCapabilityVerdict {
        hasClient ? memory.verdict(.kernel, origin: origin) : .absent
    }

    @MainActor
    static func offersKeep(isRegistered: Bool,
                           memory: GatewayCapabilityMemory = .shared,
                           origin: String = GatewayCapabilityMemory.currentOrigin,
                           hasClient: Bool = KernelOpaqueProvider.isEmbedded) -> Bool {
        offersKeep(kernelAvailable: isAvailable(memory: memory, origin: origin, hasClient: hasClient), isRegistered: isRegistered)
    }

    /// Un compte, et pas une session anonyme — hors d'une conversation, où
    /// l'autorité du fil dit en plus si on y est entré en invité.
    nonisolated static func isRegisteredAccount(_ user: MeeshyUser?) -> Bool {
        guard let user else { return false }
        return user.isAnonymous != true
    }

    @MainActor
    static var accountIsRegistered: Bool { isRegisteredAccount(AuthManager.shared.currentUser) }
}
