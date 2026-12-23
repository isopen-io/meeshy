import Combine
import MeeshySDK
import MeeshyUI
import SwiftUI
import UIKit

/// Ce que la garde en arrière-plan dit à sa fin : le toast vert d'un média gardé, ou l'échec et de quoi reprendre.
@MainActor
protocol KernelKeepAnnouncing: AnyObject {
    func kept(_ toast: FeedbackToast)
    func stopped(_ message: String, retry: @escaping () -> Void)
    /// Ce qui restait à garder est oublié : le toast qui proposait de réessayer s'en va.
    func retryWithdrawn()
    /// Rien n'est gardé, et réessayer n'y changerait rien.
    func refused(_ message: String)
}

/// G7 (#23671) — « Ajouter au Kernel » garde EN ARRIÈRE-PLAN. La feuille G6 se ferme dès que le Kernel est
/// ouvert et remet ici le modèle qui tient ses clés : la garde ne garde que les clés des dossiers qu'elle remplit
/// (`narrowKeys`), continue sans écran, puis le modèle SORT du Kernel (clés effacées, session révoquée).
/// Les clés ne survivent à rien de ce qui ferme le Kernel ailleurs : l'app passée en arrière-plan, un
/// `kernel:state` venu d'un autre appareil, la déconnexion (avant que le jeton du compte ne s'efface, pour que la
/// révocation parte) et le changement de compte. La fin se dit par un toast : vert « Gardé dans … » avec
/// « Ouvrir », ou l'échec, dont le toucher rouvre la feuille sur ce qui reste à garder. Une garde coupée par la
/// sortie du compte ne dit rien et ne propose rien : ses médias n'appartiennent pas au compte suivant.
@MainActor
final class KernelBackgroundKeep {
    nonisolated deinit {}
    static let shared = KernelBackgroundKeep()

    private struct Run {
        let model: KernelVaultModel
        let owner: String?
        var task: Task<Void, Never>?
        var silenced = false
        var draft: KernelKeptDraft?
    }

    /// Ce qui attend un nouvel essai, message ou médias : tenu par le toast seul, vidé dès que le Kernel ou le compte se ferme.
    private final class Waiting {
        nonisolated deinit {}
        var parcel: KernelKeptParcel?
        var items: [KernelIncoming]
        init(_ parcel: KernelKeptParcel? = nil, items: [KernelIncoming] = []) {
            self.parcel = parcel
            self.items = items
        }
        func forget() {
            parcel?.draft.discard()
            parcel = nil
            items = []
        }
    }

    private let announcer: any KernelKeepAnnouncing
    private let retry: @MainActor ([KernelIncoming]) -> Void
    private let retryMessage: @MainActor (KernelKeptParcel) -> Void
    private let owner: @MainActor () -> String?
    private var runs: [ObjectIdentifier: Run] = [:]
    private weak var waiting: Waiting?
    private var observers: [NSObjectProtocol] = []
    private var accountWatch: AnyCancellable?

    init(announcer: any KernelKeepAnnouncing = KernelKeepToasts(),
         retry: @escaping @MainActor ([KernelIncoming]) -> Void = { KernelKeepRetryPresenter.shared.present($0) },
         center: NotificationCenter = .default,
         owner: @escaping @MainActor () -> String? = { AuthManager.shared.activeAccountId },
         accounts: AnyPublisher<String?, Never>? = nil,
         sessionEnding: SessionEndingHooks? = .shared,
         retryMessage: @escaping @MainActor (KernelKeptParcel) -> Void = { KernelKeepRetryPresenter.shared.present($0) }) {
        self.announcer = announcer
        self.retry = retry
        self.retryMessage = retryMessage
        self.owner = owner
        observers = [
            center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.leaveAll() }
            },
            center.addObserver(forName: .kernelStateChanged, object: nil, queue: .main) { [weak self] notification in
                let event = notification.object as? KernelStateEvent
                MainActor.assumeIsolated { self?.stateChanged(event) }
            },
            center.addObserver(forName: .kernelLockedHere, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.forgetWaiting() }
            },
        ]
        accountWatch = (accounts ?? Self.activeAccounts()).sink { [weak self] account in self?.accountChanged(to: account) }
        sessionEnding?.add { [weak self] in await self?.endBeforeSignOut() }
    }

    /// Le compte de la session, à chaque changement : `nil` à la déconnexion, un autre identifiant à la bascule.
    static func activeAccounts() -> AnyPublisher<String?, Never> {
        AuthManager.shared.$currentUser.map { $0?.id }.removeDuplicates().eraseToAnyPublisher()
    }

    /// Des gardes en vol : leur modèle tient encore des clés.
    var isKeeping: Bool { !runs.isEmpty }

    /// La garde tient-elle CE modèle ? Seulement alors la feuille lui laisse ses clés en se fermant.
    func holds(_ model: KernelVaultModel) -> Bool { runs[ObjectIdentifier(model)] != nil }

    /// Garde `items` à partir de `kept` sous `model`, déjà ouvert. Rend la tâche, que les témoins attendent.
    /// Un modèle déjà en garde n'en reçoit pas une seconde : on rend celle qui tourne.
    @discardableResult
    func keep(_ items: [KernelIncoming], from kept: Int, with model: KernelVaultModel) -> Task<Void, Never> {
        let key = ObjectIdentifier(model)
        if let running = runs[key]?.task { return running }
        model.narrowKeys(to: Set(items.map(\.category)))
        model.lastError = nil
        runs[key] = Run(model: model, owner: owner())
        let task = Task { [weak self] in
            let done = await KernelKeepRun.resume(items, from: kept) { item in
                guard !Task.isCancelled else { return false }
                return await model.add(item)
            }
            let reason = KernelKeepCopy.reason(lastError: model.lastError)
            model.leave()
            self?.finish(key) { $0.announce(items, kept: done, reason: reason) }
        }
        runs[key]?.task = task
        return task
    }

    /// Garde un MESSAGE (#26055). Le modèle pose la clé du dossier s'il n'en a pas, puis ne tient plus qu'elle.
    @discardableResult
    func keep(_ parcel: KernelKeptParcel, with model: KernelVaultModel) -> Task<Void, Never> {
        let key = ObjectIdentifier(model)
        if let running = runs[key]?.task { return running }
        model.lastError = nil
        runs[key] = Run(model: model, owner: owner(), draft: parcel.draft)
        let task = Task { [weak self] in
            let outcome = await model.keep(parcel)
            let reason = KernelKeepCopy.reason(lastError: model.lastError)
            model.leave()
            self?.finish(key) { $0.announce(parcel, outcome: outcome, reason: reason) }
        }
        runs[key]?.task = task
        return task
    }

    /// L'arrière-plan sort de chaque Kernel encore ouvert pour une garde : ses envois s'arrêtent et le disent.
    func leaveAll() {
        forgetWaiting()
        for run in runs.values {
            run.draft?.discard()
            run.task?.cancel()
            run.model.scenePhaseChanged(.background)
        }
    }

    /// Un autre appareil a verrouillé, détruit ou changé le code : la garde perd ses clés comme l'écran du Kernel.
    func stateChanged(_ event: KernelStateEvent?) {
        forgetWaiting()
        for run in runs.values { run.model.stateChanged(event) }
    }

    /// Le compte a changé (ou s'est déconnecté) : les gardes d'un autre compte sortent du Kernel sans un mot.
    func accountChanged(to account: String?) {
        forgetWaiting()
        for (key, run) in runs where run.owner != account { stopSilently(key) }
    }

    /// La déconnexion attend ce crochet AVANT d'effacer le jeton : la révocation part sous le compte qui sort.
    func endBeforeSignOut() async {
        forgetWaiting()
        let revocations = Array(runs.keys).compactMap { stopSilently($0) }
        // Le délai de `SessionEndingHooks` annule ce crochet : l'annulation coupe aussi les révocations en vol,
        // sans quoi un réseau bloqué retiendrait la sortie jusqu'au délai de la requête.
        await withTaskCancellationHandler {
            for revocation in revocations { await revocation.value }
        } onCancel: {
            revocations.forEach { $0.cancel() }
        }
    }

    private func forgetWaiting() {
        guard let held = waiting else { return }
        held.forget()
        waiting = nil
        announcer.retryWithdrawn()
    }

    @discardableResult
    private func stopSilently(_ key: ObjectIdentifier) -> Task<Void, Never>? {
        guard let run = runs[key] else { return nil }
        runs[key]?.silenced = true
        run.draft?.discard()
        run.task?.cancel()
        return run.model.leave()
    }

    private func finish(_ key: ObjectIdentifier, announce: (KernelBackgroundKeep) -> Void) {
        guard let run = runs.removeValue(forKey: key), !run.silenced, owner() == run.owner else { return }
        announce(self)
    }

    private func announce(_ parcel: KernelKeptParcel, outcome: KernelKeptOutcome?, reason: String) {
        switch outcome {
        case .kept: announcer.kept(FeedbackToast(message: KernelKeptCopy.kept, type: .success, actionLabel: KernelKeepCopy.open))
        case .refused(let refusal): announcer.refused(KernelKeptCopy.refusal(refusal))
        case .abandoned: announcer.refused(KernelKeptCopy.notKept)
        case .unconfirmed: announcer.refused(KernelKeptCopy.unconfirmed)
        case nil:
            let retryMessage = retryMessage
            let held = Waiting(parcel)
            waiting = held
            announcer.stopped(reason, retry: { held.parcel.map(retryMessage) })
        }
    }

    private func announce(_ items: [KernelIncoming], kept: Int, reason: String) {
        guard kept < items.count else {
            announcer.kept(items.count == 1 ? KernelKeepCopy.keptToast(in: items[0].category) : KernelKeepCopy.keptToast(count: items.count))
            return
        }
        let rest = Array(items.dropFirst(kept))
        let retry = retry, owner = owner, keeper = owner()
        let held = Waiting(items: rest)
        waiting = held
        announcer.stopped(KernelKeepCopy.failure(reason, kept: kept, of: items.count), retry: {
            // Ces médias sont à un compte : un autre ne les reçoit pas.
            guard owner() == keeper, !held.items.isEmpty else { return }
            retry(held.items)
        })
    }
}

/// Les toasts de la garde : le succès est VERT et ouvre le Kernel, l'échec propose de réessayer.
@MainActor
final class KernelKeepToasts: KernelKeepAnnouncing {
    nonisolated deinit {}
    private var offered: UUID?

    func kept(_ toast: FeedbackToast) {
        FeedbackToastManager.shared.showSuccess(toast, tapAction: { KernelOpenPresenter.shared.open() })
    }

    func stopped(_ message: String, retry: @escaping () -> Void) {
        let toast = KernelKeepCopy.stoppedToast(message)
        offered = toast.id
        FeedbackToastManager.shared.showError(toast, tapAction: retry)
    }

    /// Seulement le sien : un autre toast affiché depuis reste.
    func retryWithdrawn() {
        guard let offered, FeedbackToastManager.shared.currentToast?.id == offered else { return }
        FeedbackToastManager.shared.dismiss()
    }

    func refused(_ message: String) {
        FeedbackToastManager.shared.showError(message)
    }
}

/// « Réessayer » d'une garde arrêtée : la feuille G6 revient sur ce qui reste, par-dessus l'écran en cours.
/// Les éléments gardent leur identifiant client : la passerelle reprend celui qui était en vol sans le doubler.
@MainActor
final class KernelKeepRetryPresenter {
    nonisolated deinit {}
    static let shared = KernelKeepRetryPresenter()

    private weak var host: UIViewController?

    func present(_ items: [KernelIncoming]) {
        guard !items.isEmpty else { return }
        present(KernelKeepBatch(items: items, isRetry: true))
    }

    /// Un message repart avec le MÊME brouillon : la passerelle reconnaît son dépôt et ne le double pas.
    func present(_ parcel: KernelKeptParcel) { present(KernelKeepBatch(items: [], message: parcel, isRetry: true)) }

    private func present(_ batch: KernelKeepBatch) {
        guard host?.presentingViewController == nil, let top = Self.topViewController() else { return }
        let controller = UIHostingController(rootView: KernelHostedScenePhase {
            KernelKeepSheet(batch: batch, onClose: { [weak self] in self?.close() })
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

extension KernelKeepCopy {
    static func stoppedToast(_ message: String) -> FeedbackToast {
        FeedbackToast(message: message, type: .error, actionLabel: retry)
    }

    static var retry: String {
        String(localized: "common.retry", defaultValue: "Réessayer", bundle: .main)
    }
}
