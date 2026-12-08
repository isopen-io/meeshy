import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// Entrée « My Kernel » de l'écran Sécurité : ouvre le coffre en feuille.
/// Le coffre vit dans sa propre pile de navigation, ses réglages s'y empilent.
struct KernelSettingsEntry: View {
    @State private var isPresented = false
    private var theme: ThemeManager { ThemeManager.shared }
    private let tint = MeeshyColors.indigo500

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            SecuritySectionHeader(title: String(localized: "kernel.title", defaultValue: "My Kernel", bundle: .main), icon: "lock.square.stack.fill", color: MeeshyColors.indigo400Hex)
            SettingsSentence(text: String(localized: "kernel.entry.summary", defaultValue: "Un coffre chiffré de bout en bout, ouvert par votre code. Personne d'autre, pas même Meeshy, ne voit son contenu.", bundle: .main))
            Button {
                HapticFeedback.light()
                isPresented = true
            } label: {
                HStack(spacing: MeeshySpacing.md) {
                    Image(systemName: "lock.square.stack")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(tint)
                        .frame(width: MeeshyControlSize.small, height: MeeshyControlSize.small)
                        .accessibilityHidden(true)
                    Text(String(localized: "kernel.entry.open", defaultValue: "Ouvrir My Kernel", bundle: .main))
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(theme.textPrimary)
                    Spacer()
                    Image(systemName: "chevron.forward")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(theme.textMuted)
                        .accessibilityHidden(true)
                }
                .padding(.horizontal, MeeshySpacing.mdPlus)
                .padding(.vertical, MeeshySpacing.md)
                .frame(minHeight: MeeshyControlSize.tapTarget)
            }
            .background(SettingsSectionBackground(tint: MeeshyColors.indigo400Hex))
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
    var onClose: (() -> Void)?
    @StateObject private var model = KernelVaultModel()
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if model.isAvailable { KernelRootView(model: model, onLeave: close) } else { KernelUnavailableView() }
            }
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(String(localized: "kernel.close", defaultValue: "Fermer"), action: close) } }
        }
        .onDisappear { model.leave() }
    }

    private func close() {
        guard let onClose else { return dismiss() }
        onClose()
    }
}

/// **G7 — « Ouvrir » du toast mène au Kernel, quel que soit l'hôte** (#22451).
/// Le toast est global et vit quelques secondes : l'hôte qui a gardé (panneau
/// replié, feuille Sources fermée, visionneuse quittée) peut ne plus être là.
/// Le Kernel se présente donc au-dessus de ce qui est présenté à cet instant —
/// une feuille posée à la racine y serait refusée sans bruit —, code demandé.
@MainActor
final class KernelOpenPresenter {
    nonisolated deinit {}
    static let shared = KernelOpenPresenter()
    private weak var host: UIViewController?

    func open() {
        guard host?.presentingViewController == nil, let top = Self.topViewController() else { return }
        let controller = UIHostingController(rootView: KernelHostedScenePhase {
            KernelSettingsSheet(onClose: { [weak self] in self?.close() })
        })
        host = controller
        top.present(controller, animated: true)
    }

    private func close() {
        host?.dismiss(animated: true)
        host = nil
    }

    private static func topViewController() -> UIViewController? {
        var top = DeviceLayout.activeWindow?.rootViewController
        while let presented = top?.presentedViewController, !presented.isBeingDismissed {
            top = presented
        }
        return top
    }
}

/// **La phase de la scène, pour une vue montée par UIKit** : hors d'une scène
/// SwiftUI, `scenePhase` n'est jamais `.active`, et le bouclier du Kernel
/// floutait tout (sa sortie à l'arrière-plan, elle, n'arrivait jamais). Elle se
/// lit donc de l'application et suit ses changements.
struct KernelHostedScenePhase<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @State private var phase = Self.phase(of: UIApplication.shared.applicationState)

    var body: some View {
        content()
            .environment(\.scenePhase, phase)
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in phase = .active }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.willResignActiveNotification)) { _ in phase = .inactive }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)) { _ in phase = .background }
    }

    nonisolated static func phase(of state: UIApplication.State) -> ScenePhase {
        switch state {
        case .active: return .active
        case .inactive: return .inactive
        case .background: return .background
        @unknown default: return .background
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

    /// Les onglets de la feuille Sources : celui du Kernel suit la MÊME loi que
    /// l'entrée des réglages (serveur ET client), jamais le seul client.
    static func sources(_ verdict: GatewayCapabilityVerdict, hasClient: Bool) -> [SourcesSheet.Source] {
        SourcesSheet.Source.allCases.filter { $0 != .kernel || isShown(verdict, hasClient: hasClient) }
    }
}
