import MeeshySDK
import MeeshyUI
import SwiftUI

/// L'entrée du Kernel : rend la phase courante. En mode « choisir » (onglet
/// My Kernel), un élément envoyé est annoncé à l'hôte, déchiffré, puis remis.
struct KernelRootView: View {
    @Environment(\.meeshyPanelExit) private var panelExit
    enum Mode {
        case browse
        /// Chaque pièce envoyée, de son annonce à son arrivée (#23822, #23823).
        case pick(@MainActor (KernelPickEvent) -> Void)
    }

    @ObservedObject var model: KernelVaultModel
    var mode: Mode = .browse
    /// Quitter le Kernel sans rien ouvrir (« Annuler » de N5) : l'hôte décide
    /// où l'on revient, jamais un `dismiss()` qui fermerait l'hôte entier.
    let onLeave: () -> Void
    /// Aller dans les Chats ferme l'hôte entier ; absent, comme quitter.
    var onGoToChats: (() -> Void)?
    /// L'hôte porte déjà sa propre fermeture (« Fermer » d'une barre de feuille) : le contenu ne la redouble pas
    /// (« Sortir » de l'accueil, « Fermer » de la bienvenue). Défaut : le contenu la montre (panneau d'ajout).
    var hostOwnsExit = false
    @State private var destroying = false
    @Environment(\.scenePhase) private var scenePhase
    /// Le chat pour lequel on ouvre ce Kernel (#26802).
    @Environment(\.kernelChatRequest) private var asked

    var body: some View {
        content
            .environment(\.kernelHostLeave, onGoToChats ?? onLeave)
            .task { await model.refresh() }
            .adaptiveOnChange(of: scenePhase) { _, phase in model.scenePhaseChanged(phase) }
            // Le serveur a changé l'état (pause, destruction, code changé) : on oublie les clés.
            .onReceive(NotificationCenter.default.publisher(for: .kernelStateChanged)) { notification in
                model.stateChanged(notification.object as? KernelStateEvent)
            }
            .sheet(isPresented: $destroying) { KernelDestroyConfirmView(model: model) }
            .modifier(KernelPrivacyShield())
            .environment(\.kernelHoldsKept, model.servesMessages)
            // Sans Kernel, ce qu'il rangeait serait introuvable : les chats redeviennent protégés, avec leur code (#26777).
            .adaptiveOnChange(of: KernelChatsShelf.isGone(model.phase), initial: true) { _, gone in
                guard gone else { return }
                ConversationLockManager.shared.releaseKernelConversations()
                // Après l'avoir libéré, jamais avant : admis par un Kernel disparu, il s'ouvrirait sans son code.
                openAskedChat()
            }
            .adaptiveOnChange(of: handsOverAskedChat, initial: true) { _, handsOver in if handsOver { openAskedChat() } }
    }

    private func openAskedChat() {
        KernelChatOpening(leaving: model, closeHost: { (onGoToChats ?? onLeave)() }).serve(asked)
    }

    private var handsOverAskedChat: Bool {
        KernelChatOpening.handsOver(phase: model.phase, keepsChat: asked.map { ConversationLockManager.shared.isInKernel($0.conversationId) } ?? true)
    }

    @ViewBuilder private var content: some View {
        if KernelRootView.showsSetup(phase: model.phase, settingUp: model.setupInProgress) {
            KernelSetupView(model: model, showsClose: !hostOwnsExit, onClose: onLeave)
        } else {
            phaseContent.overlay(alignment: .topTrailing) { closedExit }
        }
    }

    /// L'assistant N0 → N2d : un Kernel à créer, ou une création en cours.
    nonisolated static func showsSetup(phase: KernelPhase, settingUp: Bool) -> Bool {
        settingUp || phase == .intro
    }

    /// Fermé, le Kernel n'a pas de puces : la croix du panneau étendu se pose au coin de l'écran du code.
    @ViewBuilder private var closedExit: some View {
        if case .open = model.phase {
            EmptyView()
        } else if let panelExit {
            MeeshyPanelExitButton(panelExit)
        }
    }

    @ViewBuilder private var phaseContent: some View {
        switch model.phase {
        case .loading:
            KernelHandOffView()
        case .unavailable:
            KernelUnavailableView(message: KernelVaultModel.message(for: KernelServiceError.unavailable)) { Task { await model.refresh() } }
        case .failed(let message):
            KernelUnavailableView(message: message) { Task { await model.refresh() } }
        case .intro:
            EmptyView()
        case .locked(let info):
            KernelUnlockView(model: model, info: info, onCancel: onLeave)
        case .pausedUntil(let until, let failures, let interrupted):
            KernelLockoutView(until: until, failures: failures, isInterrupted: interrupted, onElapsed: { Task { await model.pauseElapsed() } }) { destroying = true }
        case .destroyed(let at, let cause):
            KernelDestroyedView(at: at, cause: cause) { model.setupInProgress = true }
        case .open where asked?.isPending == true:
            // Le fil arrive : l'accueil du Kernel ne passe pas devant lui.
            KernelHandOffView()
        case .open:
            KernelHomeView(model: model, mode: mode, showsExit: !hostOwnsExit, onExit: onLeave)
        }
    }
}

/// L'instant où le Kernel n'a rien à montrer : son état se lit, ou le chat demandé arrive.
private struct KernelHandOffView: View {
    var body: some View {
        ProgressView()
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(KernelHomeCopy.loading)
    }
}

struct KernelUnavailableView: View {
    var message: String = String(localized: "kernel.unavailable", defaultValue: "My Kernel n'est pas encore disponible sur cet appareil.")
    var retry: (() -> Void)?

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: "lock.slash").font(.largeTitle).foregroundStyle(.secondary).accessibilityHidden(true)
            Text(message).multilineTextAlignment(.center).foregroundStyle(.secondary)
            if let retry {
                MeeshyButton(String(localized: "kernel.retry", defaultValue: "Réessayer"), kind: .outline, action: retry)
            }
        }
        .padding(MeeshySpacing.xxl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// Un élément du Kernel envoyé ailleurs, sans confirmation (#23822). Il voyage
/// EN MÉMOIRE jusqu'à l'hôte : la seule copie écrite est celle de la pièce jointe
/// qui part. Sa vignette (déchiffrée du manifeste) l'accompagne jusqu'à la zone.
nonisolated struct KernelPickedItem: Sendable {
    let data: Data
    let name: String
    let mimeType: String
    var thumbnail: Data? = nil
    /// La tuile qui l'annonçait dans la zone d'envoi : elle cède la place à la pièce.
    var arrivalId: String? = nil
}

/// L'annonce d'une pièce qui part : la zone la montre aussitôt, vignette comprise.
nonisolated struct KernelPickStart: Sendable, Equatable {
    let id: String
    let name: String
    let mimeType: String
    let thumbnail: Data?
}

/// Ce que l'accueil du Kernel remet à l'hôte, pièce par pièce (#23823) :
/// l'annonce, la progression de la lecture, l'arrivée ou l'échec. `left` : on est sorti du Kernel avant qu'elle arrive.
nonisolated enum KernelPickEvent: Sendable {
    case started(KernelPickStart)
    case progressed(id: String, fraction: Double)
    case delivered(id: String, KernelPickedItem)
    case failed(id: String)
    case left(id: String)
}

/// Masque le contenu dans le sélecteur d'apps et pendant une capture d'écran.
struct KernelPrivacyShield: ViewModifier {
    @Environment(\.scenePhase) private var scenePhase
    @State private var isCaptured = DeviceLayout.anyScreenIsCaptured

    func body(content: Content) -> some View {
        content
            .blur(radius: Self.blurs(phase: scenePhase, captured: isCaptured) ? 30 : 0)
            .onReceive(NotificationCenter.default.publisher(for: UIScreen.capturedDidChangeNotification)) { _ in
                isCaptured = DeviceLayout.anyScreenIsCaptured
            }
    }

    nonisolated static func blurs(phase: ScenePhase, captured: Bool) -> Bool {
        phase != .active || captured
    }
}
