import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// **L'atelier « Imagine », présenté par le contrôleur le plus haut** — le menu
/// du message vient de se refermer, et la conversation n'a ni état ni
/// modificateur à porter pour lui (son `body` est déjà au bord de sa
/// profondeur de type). Même motif que `EmailVerificationGateScreen`.
///
/// « Imager » s'ouvre aussi pendant qu'une feuille se ferme (« Plus… », #8692) :
/// présenter à cet instant échouerait en silence, ou la fermeture emporterait
/// l'atelier. La demande attend la FIN RÉELLE de la transition, et ne se perd
/// jamais (#25966).
enum MessageCardExportPresenter {

    /// Un contrôleur sans coordinateur de transition n'a pas encore commencé, ou
    /// vient de finir : l'image suivante le dira.
    private static let nextFrame: TimeInterval = 1.0 / 60

    @MainActor
    static func present(_ request: MessageCardExportRequest) {
        present(request, hush: ImagerHush())
    }

    @MainActor
    private static func present(_ request: MessageCardExportRequest, hush: ImagerHush) {
        switch topMostController() {
        case .busy(let moving):
            afterTransition(of: moving) { present(request, hush: hush) }
        case .none:
            hush.end()
        case .ready(let top):
            let presented = PresentedHost()
            let host = ExportHostingController(rootView: MessageCardExportSheet(request: request) {
                presented.controller?.presentingViewController?.dismiss(animated: true)
            })
            host.hush = hush
            presented.controller = host
            host.modalPresentationStyle = .pageSheet
            host.sheetPresentationController?.detents = [.large()]
            host.sheetPresentationController?.prefersGrabberVisible = true
            top.present(host, animated: true)
        }
    }

    enum Top {
        case ready(UIViewController)
        /// Une feuille arrive ou part : réessayer à la fin de SA transition.
        case busy(UIViewController)
        case none
    }

    @MainActor
    static func topMostController() -> Top {
        guard let root = DeviceLayout.activeWindow?.rootViewController else { return .none }
        return topMost(from: root)
    }

    @MainActor
    static func topMost(from root: UIViewController) -> Top {
        var top = root
        while let presented = top.presentedViewController {
            if presented.isBeingDismissed { return .busy(presented) }
            top = presented
        }
        return top.isBeingDismissed || top.isBeingPresented ? .busy(top) : .ready(top)
    }

    @MainActor
    private static func afterTransition(of controller: UIViewController, _ retry: @escaping @MainActor () -> Void) {
        let queued = controller.transitionCoordinator?.animate(alongsideTransition: nil) { _ in
            DispatchQueue.main.async { retry() }
        }
        guard queued != true else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + nextFrame) { retry() }
    }
}

/// **L'atelier fait taire ce qui joue sous lui** (#25966) : les sons s'arrêtent,
/// une vidéo ou un réel se met en pause à sa place, une story se gèle avec son
/// compte à rebours et reprend quand l'atelier est parti.
@MainActor
final class ImagerHush {
    private let holder: String
    private let interruption: PlaybackInterruption

    init(interruption: PlaybackInterruption = .shared,
         quiet: @MainActor () -> Void = { PlaybackCoordinator.shared.quietForCover() }) {
        self.holder = "imager.\(UUID().uuidString)"
        self.interruption = interruption
        interruption.begin(by: holder)
        quiet()
    }

    func end() {
        interruption.end(by: holder)
    }

    /// Un contrôleur emporté avec toute sa pile ne reçoit pas toujours sa
    /// disparition : le silence ne survit jamais à l'atelier.
    nonisolated deinit {
        Task { @MainActor [holder, interruption] in interruption.end(by: holder) }
    }
}

/// Le contrôleur présenté, tenu FAIBLEMENT : la feuille le ferme sans le retenir.
private final class PresentedHost {
    weak var controller: UIViewController?
    nonisolated deinit {}
}

private final class ExportHostingController: UIHostingController<MessageCardExportSheet> {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466) → double-free au démontage
    // hors d'une tâche. Garde : MainActorDeinitSourceGuardTests.
    nonisolated deinit {}

    var hush: ImagerHush?

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        guard isBeingDismissed || presentingViewController == nil else { return }
        hush?.end()
    }
}
