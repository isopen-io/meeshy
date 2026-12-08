import MeeshySDK
import MeeshyUI
import SwiftUI

/// L'entrée du Kernel : rend la phase courante. En mode « choisir » (feuille
/// Sources, onglet Kernel), un élément touché est déchiffré puis rendu à l'hôte.
struct KernelRootView: View {
    enum Mode {
        case browse
        /// `exit` dit où part l'élément choisi, pour l'avertissement S7.
        case pick(exit: KernelExitNotice, (KernelPickedItem) -> Void)
    }

    @ObservedObject var model: KernelVaultModel
    var mode: Mode = .browse
    /// Quitter le Kernel sans rien ouvrir (« Annuler » de N5) : l'hôte décide
    /// où l'on revient, jamais un `dismiss()` qui fermerait l'hôte entier.
    let onLeave: () -> Void
    /// L'assistant de création a quitté la bienvenue : il reste à l'écran jusqu'à
    /// sa fin, même quand le coffre, créé, passe à `.open` (N2c).
    @State private var settingUp = false
    @State private var destroying = false
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        content
            .task { await model.refresh() }
            .adaptiveOnChange(of: scenePhase) { _, phase in model.scenePhaseChanged(phase) }
            // Le serveur a changé l'état (pause, destruction, code changé) : on oublie les clés.
            .onReceive(NotificationCenter.default.publisher(for: .kernelStateChanged)) { notification in
                // L'écho d'une action de cet appareil (création, code de catégorie) ne referme rien.
                if let event = notification.object as? KernelStateEvent, !model.stateEventLocks(reason: event.reason) { return }
                model.forgetKeys()
                Task { await model.refresh() }
            }
            .sheet(isPresented: $destroying) { KernelDestroyConfirmView(model: model) }
            .modifier(KernelPrivacyShield())
    }

    @ViewBuilder private var content: some View {
        if KernelRootView.showsSetup(phase: model.phase, settingUp: settingUp) {
            KernelSetupView(model: model, onStart: { settingUp = true }, onDone: { settingUp = false },
                            onClose: { settingUp = false; onLeave() })
        } else {
            phaseContent
        }
    }

    /// L'assistant N0 → N2d : un Kernel à créer, ou une création en cours.
    nonisolated static func showsSetup(phase: KernelPhase, settingUp: Bool) -> Bool {
        settingUp || phase == .intro
    }

    @ViewBuilder private var phaseContent: some View {
        switch model.phase {
        case .loading:
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        case .unavailable:
            KernelUnavailableView()
        case .failed(let message):
            KernelUnavailableView(message: message) { Task { await model.refresh() } }
        case .intro:
            EmptyView()
        case .locked(let info):
            KernelUnlockView(model: model, info: info, onCancel: onLeave)
        case .pausedUntil(let until, let failures):
            KernelLockoutView(until: until, failures: failures, onElapsed: { Task { await model.refresh() } }) { destroying = true }
        case .destroyed(let at, let byFailures):
            KernelDestroyedView(at: at, byFailures: byFailures) { settingUp = true }
        case .open:
            KernelHomeView(model: model, mode: mode, onExit: onLeave)
        }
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

/// Un élément du Kernel choisi pour partir ailleurs (S7 avertit avant).
/// Il voyage EN MÉMOIRE jusqu'à l'hôte : la seule copie écrite est celle de
/// la pièce jointe qui part, une fois l'avertissement accepté.
nonisolated struct KernelPickedItem: Sendable {
    let data: Data
    let name: String
    let mimeType: String
}

/// S7 — ce que l'on dit avant qu'un élément quitte le Kernel. La porte Sources
/// n'ouvre que là où les pièces partent lisibles par le serveur
/// (`ConversationFileDoor.offersSources`) : l'avertissement le dit, sans
/// variante « chiffrée » qui promettrait un envoi que la conversation refuse.
nonisolated struct KernelExitNotice: Equatable, Sendable {
    var title: String {
        String(localized: "kernel.leave.title", defaultValue: "Ce fichier quitte ton Kernel")
    }

    var body: String {
        String(localized: "kernel.leave.body.server", defaultValue: "Ton correspondant en recevra une copie. Cette conversation n'est pas chiffrée de bout en bout : le serveur Meeshy pourra la lire.")
    }
}

/// Masque le contenu dans le sélecteur d'apps et pendant une capture d'écran.
struct KernelPrivacyShield: ViewModifier {
    @Environment(\.scenePhase) private var scenePhase
    @State private var isCaptured = DeviceLayout.anyScreenIsCaptured

    func body(content: Content) -> some View {
        content
            .blur(radius: scenePhase != .active || isCaptured ? 30 : 0)
            .onReceive(NotificationCenter.default.publisher(for: UIScreen.capturedDidChangeNotification)) { _ in
                isCaptured = DeviceLayout.anyScreenIsCaptured
            }
    }
}
