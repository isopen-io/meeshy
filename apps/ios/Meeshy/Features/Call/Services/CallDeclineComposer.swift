import SwiftUI
import UIKit

/// Ouvre la feuille « Refuser avec un message » depuis la bannière d'appel (#23183).
///
/// La bannière vit dans une fenêtre passe-plat qui ne devient jamais fenêtre clé : un champ
/// de saisie n'y recevrait pas le clavier. La feuille existante (`CallDeclineSheet`) se présente
/// donc sur la fenêtre principale, par-dessus ce qu'elle montre ; la bannière s'efface le temps
/// de la saisie et revient si l'appel sonne encore.
@MainActor
protocol CallDeclineComposing: AnyObject {
    /// `false` quand aucune fenêtre ne peut présenter la feuille.
    func present(for call: CallManager, onClose: @escaping () -> Void) -> Bool
}

@MainActor
final class CallDeclineComposer: CallDeclineComposing {
    nonisolated deinit {}
    static let shared = CallDeclineComposer()

    func present(for call: CallManager, onClose: @escaping () -> Void) -> Bool {
        guard let presenter = Self.topPresenter(from: DeviceLayout.measurementWindow?.rootViewController) else { return false }
        let handle = CallDeclineComposerHandle()
        let controller = UIHostingController(rootView: CallDeclineComposerRoot(call: call, handle: handle, onClose: onClose))
        handle.controller = controller
        controller.modalPresentationStyle = .pageSheet
        controller.sheetPresentationController?.detents = [.medium(), .large()]
        controller.sheetPresentationController?.prefersGrabberVisible = true
        presenter.present(controller, animated: true)
        return true
    }

    /// La présentation la plus haute de la fenêtre principale : une feuille déjà ouverte reste
    /// sous la nôtre, comme l'utilisateur l'a laissée.
    static func topPresenter(from root: UIViewController?) -> UIViewController? {
        guard var top = root else { return nil }
        while let presented = top.presentedViewController, !presented.isBeingDismissed {
            top = presented
        }
        return top
    }
}

@MainActor
final class CallDeclineComposerHandle {
    nonisolated deinit {}
    weak var controller: UIViewController?

    func dismiss() {
        controller?.dismiss(animated: true)
    }
}

/// La feuille du refus avec message ; sa disparition, quelle qu'en soit la cause (Annuler,
/// envoi, glissé), rend la bannière.
struct CallDeclineComposerRoot: View {
    @ObservedObject var call: CallManager
    let handle: CallDeclineComposerHandle
    let onClose: () -> Void

    var body: some View {
        CallDeclineSheet(callManager: call, onClose: handle.dismiss)
            .onDisappear(perform: onClose)
    }
}
