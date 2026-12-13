import MeeshySDK
import MeeshyUI
import SwiftUI
import UIKit

/// Ce que la garde en arrière-plan dit à sa fin : le toast vert d'un média gardé, ou l'échec et de quoi reprendre.
@MainActor
protocol KernelKeepAnnouncing: AnyObject {
    func kept(_ toast: FeedbackToast)
    func stopped(_ message: String, retry: @escaping () -> Void)
}

/// G7 (#23671) — « Ajouter au Kernel » garde EN ARRIÈRE-PLAN. La feuille G6 se ferme dès que le Kernel est
/// ouvert et remet ici le modèle qui tient ses clés : la garde continue sans écran, puis le modèle SORT du
/// Kernel (clés effacées, session révoquée). Passer l'app en arrière-plan sort du Kernel sur-le-champ, comme
/// partout ailleurs, et la garde s'arrête en le disant. La fin se dit par un toast : vert « Gardé dans … »
/// avec « Ouvrir », ou l'échec, dont le toucher rouvre la feuille sur ce qui reste à garder.
@MainActor
final class KernelBackgroundKeep {
    nonisolated deinit {}
    static let shared = KernelBackgroundKeep()

    private let announcer: any KernelKeepAnnouncing
    private let retry: ([KernelIncoming]) -> Void
    private var running: [ObjectIdentifier: KernelVaultModel] = [:]
    private var backgroundObserver: NSObjectProtocol?

    init(announcer: any KernelKeepAnnouncing = KernelKeepToasts(),
         retry: @escaping ([KernelIncoming]) -> Void = { KernelKeepRetryPresenter.shared.present($0) },
         center: NotificationCenter = .default) {
        self.announcer = announcer
        self.retry = retry
        backgroundObserver = center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil,
                                                queue: nil) { [weak self] _ in
            MainActor.assumeIsolated { self?.leaveAll() }
        }
    }

    /// Les gardes en vol : leur modèle tient encore des clés.
    var isKeeping: Bool { !running.isEmpty }

    /// Garde `items` à partir de `kept` sous `model`, déjà ouvert. Rend la tâche, que les témoins attendent.
    @discardableResult
    func keep(_ items: [KernelIncoming], from kept: Int, with model: KernelVaultModel) -> Task<Void, Never> {
        let key = ObjectIdentifier(model)
        running[key] = model
        model.lastError = nil
        return Task { [weak self] in
            let done = await KernelKeepRun.resume(items, from: kept) { await model.add($0) }
            let reason = KernelKeepCopy.reason(lastError: model.lastError)
            model.leave()
            self?.running[key] = nil
            self?.announce(items, kept: done, reason: reason)
        }
    }

    /// L'arrière-plan sort de chaque Kernel encore ouvert pour une garde : ses envois s'arrêtent et le disent.
    func leaveAll() {
        running.values.forEach { $0.scenePhaseChanged(.background) }
    }

    private func announce(_ items: [KernelIncoming], kept: Int, reason: String) {
        guard kept < items.count else {
            announcer.kept(items.count == 1 ? KernelKeepCopy.keptToast(in: items[0].category) : KernelKeepCopy.keptToast(count: items.count))
            return
        }
        let rest = Array(items.dropFirst(kept))
        let retry = retry
        announcer.stopped(KernelKeepCopy.failure(reason, kept: kept, of: items.count), retry: { retry(rest) })
    }
}

/// Les toasts de la garde : le succès est VERT et ouvre le Kernel, l'échec propose de réessayer.
@MainActor
final class KernelKeepToasts: KernelKeepAnnouncing {
    nonisolated deinit {}

    func kept(_ toast: FeedbackToast) {
        FeedbackToastManager.shared.showSuccess(toast, tapAction: { KernelOpenPresenter.shared.open() })
    }

    func stopped(_ message: String, retry: @escaping () -> Void) {
        FeedbackToastManager.shared.showError(KernelKeepCopy.stoppedToast(message), tapAction: retry)
    }
}

/// « Réessayer » d'une garde arrêtée : la feuille G6 revient sur ce qui reste, par-dessus l'écran en cours.
/// Les éléments gardent leur identifiant client : la passerelle reprend celui qui était en vol sans le doubler.
@MainActor
final class KernelKeepRetryPresenter {
    nonisolated deinit {}
    static let shared = KernelKeepRetryPresenter()

    func present(_ items: [KernelIncoming]) {
        guard !items.isEmpty, let top = Self.topViewController() else { return }
        let controller = UIHostingController(rootView: KernelHostedScenePhase {
            KernelKeepSheet(batch: KernelKeepBatch(items: items))
        })
        top.present(controller, animated: true)
    }

    private static func topViewController() -> UIViewController? {
        var top = DeviceLayout.activeWindow?.rootViewController
        while let presented = top?.presentedViewController, !presented.isBeingDismissed {
            top = presented
        }
        return top
    }
}

extension KernelKeepCopy {
    static func stoppedToast(_ message: String) -> FeedbackToast {
        FeedbackToast(message: message, type: .error, actionLabel: retry)
    }

    static var retry: String {
        String(localized: "common.retry", defaultValue: "Réessayer", bundle: .main)
    }
}
