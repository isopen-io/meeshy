import MeeshySDK
import MeeshyUI
import SwiftUI

/// L'entrée du Kernel : rend la phase courante. En mode « choisir » (feuille
/// Sources, onglet Kernel), un élément touché est déchiffré puis rendu à l'hôte.
struct KernelRootView: View {
    enum Mode {
        case browse
        case pick((KernelPickedItem) -> Void)
    }

    @ObservedObject var model: KernelVaultModel
    var mode: Mode = .browse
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
            KernelUnlockView(model: model, info: info)
        case .pausedUntil(let until, let failures):
            KernelLockoutView(until: until, failures: failures) { destroying = true }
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
struct KernelPickedItem {
    let data: Data
    let name: String
    let mimeType: String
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
