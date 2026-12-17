import ReplayKit
import SwiftUI
import UIKit
import MeeshyUI

// #8063 — ce que l'écran d'appel montre du partage d'écran : le lanceur du
// sélecteur système de diffusion, la bannière « Écran partagé / Écran de X »,
// et leurs libellés. Hors de `CallView.swift`, qui est hors budget de taille.

enum CallScreenShareCopy {
    /// Identifiant de l'extension Broadcast Upload (`project.yml`) : le
    /// sélecteur système ne propose QU'ELLE, jamais une app tierce.
    static let extensionBundleId = "me.meeshy.app.broadcast"

    static var caption: String {
        String(localized: "call.screenShare.caption", defaultValue: "Écran", bundle: .main)
    }

    static func label(isSharing: Bool) -> String {
        isSharing
            ? String(localized: "call.screenShare.stop", defaultValue: "Arrêter le partage d'écran", bundle: .main)
            : String(localized: "call.screenShare.start", defaultValue: "Partager l'écran", bundle: .main)
    }

    static var hint: String {
        String(localized: "call.screenShare.hint", defaultValue: "Montre votre écran au correspondant pendant l'appel", bundle: .main)
    }

    /// #24123 — moins de mots : « Écran partagé », le bouton Arrêter dit le reste.
    static var localBanner: String {
        String(localized: "call.screenShare.local.banner", defaultValue: "Écran partagé", bundle: .main)
    }

    /// #24123 — « Écran de Karim », la même étiquette que l'écran mis à la une.
    static func remoteBanner(name: String) -> String {
        guard !name.isEmpty else {
            return String(localized: "call.screenShare.remote.banner.generic", defaultValue: "Écran partagé", bundle: .main)
        }
        return screenOf(name: name)
    }

    /// #8395 — l'étiquette d'un écran partagé mis à la une.
    static func screenOf(name: String) -> String {
        guard !name.isEmpty else { return caption }
        return String(format: String(localized: "call.screenShare.of", defaultValue: "Écran de %@", bundle: .main), name)
    }

    static var stopCaption: String {
        String(localized: "call.screenShare.stop.caption", defaultValue: "Arrêter", bundle: .main)
    }
}

/// #24193 — le partage d'écran se demande, se règle et dit son échec dans LA PLAQUE de la barre du bas.
extension CallPlaque {
    static func screenShareConfirm() -> CallPlaque {
        CallPlaque(
            id: "screenShare.confirm",
            text: String(localized: "call.screenShare.confirm", defaultValue: "Valider ici partage votre écran", bundle: .main),
            symbol: "rectangle.on.rectangle",
            kind: .request(
                accept: String(localized: "call.screenShare.confirm.accept", defaultValue: "Partager", bundle: .main),
                decline: String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main)
            )
        )
    }

    static func screenShareRunning() -> CallPlaque {
        CallPlaque(
            id: "screenShare.running",
            text: String(localized: "call.screenShare.running", defaultValue: "Votre écran est partagé", bundle: .main),
            symbol: "rectangle.on.rectangle",
            kind: .request(
                accept: String(localized: "call.screenShare.running.continue", defaultValue: "Continuer", bundle: .main),
                decline: CallScreenShareCopy.stopCaption
            )
        )
    }

    static func screenShareFailure() -> CallPlaque {
        CallPlaque(
            id: "screenShare.failure",
            text: String(localized: "call.screenShare.error", defaultValue: "Impossible de partager l'écran", bundle: .main),
            symbol: "exclamationmark.triangle",
            kind: .announcement
        )
    }
}

/// Ouvre la feuille système de diffusion, préréglée sur l'extension Meeshy.
/// `RPSystemBroadcastPickerView` n'a pas d'API d'ouverture : on actionne le
/// bouton qu'elle porte. La vue vit dans la hiérarchie (`host`) — hors
/// hiérarchie, le bouton ne présente rien sur certaines versions d'iOS.
final class ScreenSharePickerLauncher {
    private(set) lazy var picker: RPSystemBroadcastPickerView = {
        let view = RPSystemBroadcastPickerView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
        view.preferredExtension = CallScreenShareCopy.extensionBundleId
        view.showsMicrophoneButton = false
        view.isAccessibilityElement = false
        view.accessibilityElementsHidden = true
        return view
    }()

    nonisolated deinit {}

    /// Arrête le partage en cours, sinon ouvre la feuille — après avoir mis
    /// l'app en écoute : l'extension lancée sans app pour la recevoir
    /// s'arrêterait aussitôt.
    /// Rend `false` quand la diffusion ne peut pas démarrer (#24187) : l'appelant le dit dans la plaque.
    @discardableResult
    func toggle(controller: CallScreenShareController) -> Bool {
        guard !controller.isSharing else {
            controller.stopSharing()
            return true
        }
        guard controller.prepareBroadcast(),
              let button = picker.subviews.compactMap({ $0 as? UIButton }).first else { return false }
        HapticFeedback.light()
        button.sendActions(for: .touchUpInside)
        return true
    }

    /// #24193 — « Écran » ne lance plus la feuille système d'un toucher : la plaque demande d'abord, et
    /// seule la réponse « Partager » ouvre la diffusion. Pendant un partage, le même bouton l'arrête.
    func ask(controller: CallScreenShareController, controls: CallControlsController) {
        guard !controller.isSharing else {
            HapticFeedback.light()
            controller.stopSharing()
            return
        }
        controls.post(.screenShareConfirm()) { [weak self, weak controller, weak controls] accepted in
            guard accepted, let self, let controller else { return }
            guard !self.toggle(controller: controller) else { return }
            controls?.post(.screenShareFailure())
        }
    }

    var host: some View { ScreenSharePickerHost(picker: picker) }
}

private struct ScreenSharePickerHost: UIViewRepresentable {
    let picker: RPSystemBroadcastPickerView

    func makeUIView(context: Context) -> RPSystemBroadcastPickerView { picker }
    func updateUIView(_ uiView: RPSystemBroadcastPickerView, context: Context) {}
}

/// Bannière d'état du partage. Paramètres primitifs : elle ne se réévalue que
/// si l'un d'eux change. Le bouton Arrêter n'existe que côté partageur.
struct CallScreenShareBanner: View, Equatable {
    let isSharing: Bool
    let remoteSharerName: String?
    let onStop: () -> Void

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.isSharing == rhs.isSharing && lhs.remoteSharerName == rhs.remoteSharerName
    }

    var body: some View {
        if isSharing {
            banner(text: CallScreenShareCopy.localBanner, showsStop: true)
        } else if let remoteSharerName {
            banner(text: CallScreenShareCopy.remoteBanner(name: remoteSharerName), showsStop: false)
        }
    }

    private func banner(text: String, showsStop: Bool) -> some View {
        HStack(spacing: MeeshySpacing.smPlus) {
            Image(systemName: "rectangle.on.rectangle")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(MeeshyColors.error)
                .accessibilityHidden(true)
            Text(text)
                .font(.footnote.weight(.medium))
                .foregroundStyle(Color.white)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
            Spacer(minLength: 0)
            if showsStop {
                CallShareStopButton(stop: onStop)
            }
        }
        .padding(.leading, MeeshySpacing.mdPlus)
        .padding(.trailing, showsStop ? MeeshySpacing.xs : 14)
        .frame(maxWidth: .infinity, minHeight: 44)
        .adaptiveLiquidGlass(in: Capsule(), tint: MeeshyColors.error.opacity(MeeshyOpacity.medium), interactive: showsStop)
        .modifier(CallTopBannerHeightReporter(banner: .screenShare))
        .accessibilityElement(children: .contain)
    }
}
