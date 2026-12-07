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
    @State private var creating = false
    @State private var destroying = false
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        content
            .task { await model.refresh() }
            .adaptiveOnChange(of: scenePhase) { _, phase in model.scenePhaseChanged(phase) }
            // Le serveur a changé l'état (pause, destruction, code changé) : on oublie les clés.
            .onReceive(NotificationCenter.default.publisher(for: .kernelStateChanged)) { _ in
                model.forgetKeys()
                Task { await model.refresh() }
            }
            .sheet(isPresented: $destroying) { KernelDestroyConfirmView(model: model) }
            .modifier(KernelPrivacyShield())
    }

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .loading:
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        case .unavailable:
            KernelUnavailableView()
        case .failed(let message):
            KernelUnavailableView(message: message) { Task { await model.refresh() } }
        case .intro:
            if creating { KernelCreateView(model: model) } else { KernelIntroView { creating = true } }
        case .locked(let info):
            KernelUnlockView(model: model, info: info, onCancel: onLeave)
        case .pausedUntil(let until, let failures):
            KernelLockoutView(until: until, failures: failures, onElapsed: { Task { await model.refresh() } }) { destroying = true }
        case .destroyed(let at, let byFailures):
            if creating { KernelCreateView(model: model) } else {
                KernelDestroyedView(at: at, byFailures: byFailures) { creating = true }
            }
        case .open:
            KernelHomeView(model: model, mode: mode)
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

/// S7 — ce que l'on dit avant qu'un élément quitte le Kernel : la cible est-elle
/// chiffrée de bout en bout ?
nonisolated struct KernelExitNotice: Equatable, Sendable {
    let isEndToEnd: Bool

    var title: String {
        String(localized: "kernel.leave.title", defaultValue: "Ce fichier quitte ton Kernel")
    }

    var body: String {
        isEndToEnd
            ? String(localized: "kernel.leave.body.e2ee", defaultValue: "Ton correspondant en recevra une copie. Cette conversation est chiffrée de bout en bout : le serveur Meeshy ne pourra pas la lire.")
            : String(localized: "kernel.leave.body.server", defaultValue: "Ton correspondant en recevra une copie. Cette conversation n'est pas chiffrée de bout en bout : le serveur Meeshy pourra la lire.")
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
