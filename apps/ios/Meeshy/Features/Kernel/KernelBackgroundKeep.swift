import Combine
import MeeshySDK
import MeeshyUI
import SwiftUI
import UIKit

/// Ce que la garde en arrière-plan dit à sa fin : le toast vert d'un média gardé, ou l'échec et de quoi reprendre.
@MainActor
protocol KernelKeepAnnouncing: AnyObject {
    func kept(_ toast: FeedbackToast)
    /// Gardé, et venu de la photothèque : le toast propose d'y supprimer les originaux, sans jamais le faire seul (#22776).
    func kept(_ toast: FeedbackToast, originals: [String])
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
        var parcel: KernelKeptParcel?
        var shares: Set<String> = []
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
        func take() -> KernelKeptParcel? {
            defer { parcel = nil }
            return parcel
        }
        func forget() {
            parcel?.draft.discard()
            parcel = nil
            items = []
        }
    }

    private let announcer: any KernelKeepAnnouncing
    /// Lus par l'ajout sans code (`KernelBackgroundKeep+Deposit`), qui se dit et se reprend comme une garde.
    let depositor: KernelDepositor
    let askCode: @MainActor (KernelKeepBatch) -> Bool
    let backgroundTasks: any BackgroundTaskScheduling
    let isAway: @MainActor () -> Bool
    let center: NotificationCenter
    var depositRuns: [UUID: DepositRun] = [:]
    private let retry: @MainActor ([KernelIncoming]) -> Void
    private let retryMessage: @MainActor (KernelKeptParcel) -> Void
    let owner: @MainActor () -> String?
    /// Une pièce gardée, ou à laquelle on renonce : le partage qui la tenait sur le disque l'oublie (#26230).
    let released: @MainActor (KernelIncoming) -> Void
    private let revocations: KernelRevocations
    private var runs: [ObjectIdentifier: Run] = [:]
    private weak var waiting: Waiting?
    /// Les messages dont la validation est partie sans réponse. Le toast disparu, ils restent tenus jusqu'à la sortie :
    /// l'issue ne s'oublie pas en silence, et le même message ne se garde pas deux fois.
    private var doubts: [String: Waiting] = [:]
    private var observers: [NSObjectProtocol] = []
    private var accountWatch: AnyCancellable?

    init(announcer: any KernelKeepAnnouncing = KernelKeepToasts(),
         retry: @escaping @MainActor ([KernelIncoming]) -> Void = { KernelKeepRetryPresenter.shared.present($0) },
         center: NotificationCenter = .default,
         owner: @escaping @MainActor () -> String? = { AuthManager.shared.activeAccountId },
         accounts: AnyPublisher<String?, Never>? = nil,
         sessionEnding: SessionEndingHooks? = .shared,
         sessionSuspending: SessionEndingHooks? = .suspending,
         revocations: KernelRevocations = .shared,
         retryMessage: @escaping @MainActor (KernelKeptParcel) -> Void = { KernelKeepRetryPresenter.shared.present($0) },
         depositor: KernelDepositor = .shared,
         askCode: @escaping @MainActor (KernelKeepBatch) -> Bool = { KernelKeepRetryPresenter.shared.askCode($0) },
         backgroundTasks: any BackgroundTaskScheduling = UIApplicationBackgroundTaskScheduler(),
         isAway: @escaping @MainActor () -> Bool = { UIApplication.shared.applicationState == .background },
         released: @escaping @MainActor (KernelIncoming) -> Void = { ShareRelayConsumer.shared.released($0) }) {
        self.released = released
        self.depositor = depositor
        self.askCode = askCode
        self.backgroundTasks = backgroundTasks
        self.isAway = isAway
        self.center = center
        self.announcer = announcer
        self.retry = retry
        self.retryMessage = retryMessage
        self.owner = owner
        self.revocations = revocations
        observers = [
            center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.leaveAll() }
            },
            center.addObserver(forName: .kernelStateChanged, object: nil, queue: .main) { [weak self] notification in
                let event = notification.object as? KernelStateEvent
                MainActor.assumeIsolated { self?.stateChanged(event) }
            },
            center.addObserver(forName: .kernelLockedHere, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.forgetWaiting(saysDoubts: true) }
            },
        ]
        accountWatch = (accounts ?? Self.activeAccounts()).sink { [weak self] account in self?.accountChanged(to: account) }
        for exits in [sessionEnding, sessionSuspending] { exits?.add { [weak self] in await self?.endBeforeSignOut() } }
    }

    /// Le compte de la session, à chaque changement : `nil` à la déconnexion, un autre identifiant à la bascule.
    static func activeAccounts() -> AnyPublisher<String?, Never> {
        AuthManager.shared.$currentUser.map { $0?.id }.removeDuplicates().eraseToAnyPublisher()
    }

    /// Des gardes en vol : leur modèle tient encore des clés.
    var isKeeping: Bool { !runs.isEmpty }

    /// La garde tient-elle CE modèle ? Seulement alors la feuille lui laisse ses clés en se fermant.
    func holds(_ model: KernelVaultModel) -> Bool { runs[ObjectIdentifier(model)] != nil }

    /// Une garde tient-elle ce partage, en vol ou prête à être reprise ? Sa fiche ne se sert alors pas une seconde fois.
    func holds(share shareId: String) -> Bool {
        let resumable = [waiting].compactMap { $0 } + Array(doubts.values)
        return runs.values.contains { $0.shares.contains(shareId) }
            || depositRuns.values.contains { $0.batch.shares.contains(shareId) }
            || resumable.contains { $0.items.shares.contains(shareId) }
    }

    /// Garde `items` à partir de `kept` sous `model`, déjà ouvert. Rend la tâche, que les témoins attendent.
    /// Un modèle déjà en garde n'en reçoit pas une seconde : on rend celle qui tourne.
    @discardableResult
    func keep(_ items: [KernelIncoming], from kept: Int, with model: KernelVaultModel) -> Task<Void, Never> {
        let key = ObjectIdentifier(model)
        if let running = runs[key]?.task { return running }
        items.forEach { doubts[$0.id.uuidString] = nil }
        model.narrowKeys(to: Set(items.map(\.category)))
        model.lastError = nil
        runs[key] = Run(model: model, owner: owner(), shares: items.shares)
        let task = Task { [weak self] in
            var refused: [KernelIncoming] = []
            var isUnread = false
            let done = await KernelKeepRun.resume(items, from: kept) { item in
                guard !Task.isCancelled else { return false }
                let permit = await item.permit()
                guard !Task.isCancelled else { return false }
                switch permit {
                case .granted: break
                case .unread:
                    isUnread = true
                    return false
                case .withdrawn:
                    refused.append(item)
                    return true
                }
                guard await model.add(item, relists: false) else { return false }
                self?.released(item)
                return true
            }
            var rest = Array(items.dropFirst(done))
            if let cut = rest.first, model.uncertain.contains(cut.id) { rest[0].mayBeKept = true }
            let reason = isUnread ? KernelVaultModel.message(for: URLError(.networkConnectionLost)) : KernelKeepCopy.reason(lastError: model.lastError)
            await model.relist(Set(items[kept..<done].map(\.category)))
            await model.deposits.settle()
            model.leave(.keepOver)
            if !refused.isEmpty { refused = await self?.withdraw(refused, of: key) ?? refused }
            self?.finish(key) { $0.announce(items, refused: refused, rest: rest, reason: reason) }
        }
        runs[key]?.task = task
        return task
    }

    private func withdraw(_ refused: [KernelIncoming], of key: ObjectIdentifier) async -> [KernelIncoming] {
        await depositor.withdraw(refused, for: runs[key]?.owner)
    }

    /// Garde un MESSAGE (#26055). Le modèle pose la clé du dossier s'il n'en a pas, puis ne tient plus qu'elle.
    @discardableResult
    func keep(_ parcel: KernelKeptParcel, with model: KernelVaultModel) -> Task<Void, Never> {
        let key = ObjectIdentifier(model)
        if let running = runs[key]?.task { return running }
        model.lastError = nil
        runs[key] = Run(model: model, owner: owner(), parcel: parcel)
        doubts[parcel.messageId] = nil
        let task = Task { [weak self] in
            let outcome = await model.keep(parcel)
            let reason = KernelKeepCopy.reason(lastError: model.lastError)
            await model.deposits.settle()
            model.leave(.keepOver)
            self?.finish(key) { $0.announce(parcel, outcome: outcome, reason: reason) }
        }
        runs[key]?.task = task
        return task
    }

    /// L'arrière-plan sort de chaque Kernel encore ouvert pour une garde : ses envois s'arrêtent et le disent.
    func leaveAll() {
        forgetWaiting(saysDoubts: true)
        for run in runs.values {
            run.parcel?.draft.discard()
            run.task?.cancel()
            run.model.scenePhaseChanged(.background)
        }
    }

    /// Un autre appareil a verrouillé, détruit ou changé le code : la garde perd ses clés comme l'écran du Kernel.
    /// L'écho d'une action d'ici ne fait rien oublier.
    func stateChanged(_ event: KernelStateEvent?) {
        if !KernelSentOrigins.shared.contains(event?.origin) { forgetWaiting(saysDoubts: true) }
        for run in runs.values { run.model.stateChanged(event) }
    }

    /// Le compte a changé (ou s'est déconnecté) : les gardes d'un autre compte sortent du Kernel sans un mot.
    func accountChanged(to account: String?) {
        forgetWaiting(saysDoubts: false)
        for (key, run) in runs where run.owner != account { stopSilently(key) }
        stopDeposits { $0.owner != account }
    }

    /// La déconnexion, comme le changement de compte (#23677), attend ce crochet AVANT d'effacer le jeton : la révocation part sous le compte qui sort.
    func endBeforeSignOut() async {
        forgetWaiting(saysDoubts: false)
        for key in Array(runs.keys) { stopSilently(key) }
        // Ce qu'un ajout coupé laisse à effacer part sous le compte qui sort, sans le retenir longtemps.
        let stopped = stopDeposits()
        if !stopped.isEmpty {
            await KernelPatience().wait(for: Task { for task in stopped { await task.value } }, atMost: .seconds(2))
        }
        // Celles des gardes, et celles des Kernels déjà quittés dont un essai retenait encore la session.
        let revocations = revocations.hurry()
        // Le délai de `SessionEndingHooks` annule ce crochet : l'annulation coupe aussi les révocations en vol,
        // sans quoi un réseau bloqué retiendrait la sortie jusqu'au délai de la requête.
        await withTaskCancellationHandler {
            for revocation in revocations { await revocation.value }
        } onCancel: {
            revocations.forEach { $0.cancel() }
        }
    }

    /// `saysDoubts` : ce qui était peut-être gardé se dit avant de s'oublier, sauf à un autre compte.
    private func forgetWaiting(saysDoubts: Bool) {
        let doubted = Array(doubts.values)
        let lost = Set(doubted.map { $0.parcel == nil ? KernelKeepCopy.unconfirmed : KernelKeptCopy.unconfirmed })
        doubts = [:]
        doubted.forEach { $0.forget() }
        if let held = waiting {
            held.forget()
            waiting = nil
            announcer.retryWithdrawn()
        }
        if saysDoubts, !lost.isEmpty { announcer.refused(lost.sorted().joined(separator: "\n")) }
    }

    // MARK: - Un message dont on ignore le sort

    enum Pending {
        case none
        case inProgress
        case doubtful(KernelKeptParcel)
    }

    /// Le geste refait sur ce message : le brouillon tenu repart, remis à la feuille qui s'ouvre.
    func pending(messageId: String) -> Pending {
        if isDepositing(messageId: messageId) || runs.values.contains(where: { $0.parcel?.messageId == messageId && $0.owner == owner() }) { return .inProgress }
        guard let parcel = doubts.removeValue(forKey: messageId)?.take() else { return .none }
        return .doubtful(parcel)
    }

    /// La feuille d'un nouvel essai s'est fermée sans avoir gardé : le doute reste entier, et se redit.
    func giveBack(_ parcel: KernelKeptParcel, to account: String?) {
        guard parcel.draft.mayBeKept else { return }
        guard let account, owner() == account else {
            parcel.draft.discard()
            return
        }
        offerAgain(parcel, saying: KernelKeptCopy.maybeKept)
    }

    func giveBack(_ items: [KernelIncoming], to account: String?) {
        guard items.first?.mayBeKept == true, let account, owner() == account else { return }
        offerAgain(items, saying: KernelKeepCopy.maybeKept)
    }

    /// La feuille d'un nouvel essai est cachée sans être fermée : le doute se tient ici, sans un mot, jusqu'à son retour.
    func hold(_ parcel: KernelKeptParcel?, _ items: [KernelIncoming]) {
        if let parcel, parcel.draft.mayBeKept {
            doubts[parcel.messageId] = Waiting(parcel)
        } else if let cut = items.first, cut.mayBeKept {
            doubts[cut.id.uuidString] = Waiting(items: items)
        }
    }

    /// Elle est revenue : le doute est de nouveau à elle.
    func takeBack(_ parcel: KernelKeptParcel?, _ items: [KernelIncoming]) {
        doubts[parcel?.messageId ?? items.first?.id.uuidString ?? ""] = nil
    }

    func gaveUp(_ items: [KernelIncoming]) {
        if items.first?.mayBeKept == true { announcer.refused(KernelKeepCopy.unconfirmed) }
    }

    /// L'issue d'un brouillon jeté : seul le doute se dit.
    func gaveUp(_ outcome: KernelKeptOutcome) {
        if outcome == .unconfirmed { announcer.refused(KernelKeptCopy.unconfirmed) }
    }

    private func offerAgain(_ parcel: KernelKeptParcel, saying message: String) {
        let retryMessage = retryMessage, owner = owner, keeper = owner()
        let held = Waiting(parcel)
        waiting = held
        if parcel.draft.mayBeKept { doubts[parcel.messageId] = held }
        announcer.stopped(message, retry: { [weak self] in
            // Ce message est à un compte : un autre ne le reçoit pas.
            guard owner() == keeper, let parcel = held.take() else { return }
            self?.doubts[parcel.messageId] = nil
            retryMessage(parcel)
        })
    }

    @discardableResult
    private func stopSilently(_ key: ObjectIdentifier) -> Task<Void, Never>? {
        guard let run = runs[key] else { return nil }
        runs[key]?.silenced = true
        run.parcel?.draft.discard()
        run.task?.cancel()
        return run.model.leave(.accountEnded)
    }

    private func finish(_ key: ObjectIdentifier, announce: (KernelBackgroundKeep) -> Void) {
        guard let run = runs.removeValue(forKey: key), !run.silenced, !revocations.isLeavingAll, owner() == run.owner else { return }
        announce(self)
    }

    func announce(_ parcel: KernelKeptParcel, outcome: KernelKeptOutcome?, reason: String) {
        switch outcome {
        case .kept: announcer.kept(FeedbackToast(message: KernelKeptCopy.kept, type: .success, actionLabel: KernelKeepCopy.open,
                                                    placement: .aboveBar))
        case .refused(let refusal): announcer.refused(KernelKeptCopy.refusal(refusal))
        case .abandoned: announcer.refused(KernelKeptCopy.notKept)
        case .unconfirmed: announcer.refused(KernelKeptCopy.unconfirmed)
        case nil: offerAgain(parcel, saying: parcel.draft.mayBeKept ? KernelKeptCopy.maybeKept : reason)
        }
    }

    /// L'auteur a retiré sa permission au moment de garder : ces rendus ne sont pas gardés. `nil` : aucun.
    private func refusal(of refused: [KernelIncoming]) -> String? {
        guard !refused.isEmpty else { return nil }
        return refused.contains(where: \.mayBeKept) ? KernelKeepCopy.unconfirmed : MediaSaveError.sourceUnavailable.errorDescription ?? ""
    }

    /// Un refus seul, quand le reste du lot n'a rien à dire.
    func say(refused: [KernelIncoming]) {
        refused.forEach(released)
        if let refusal = refusal(of: refused) { announcer.refused(refusal) }
    }

    /// `all` : le lot entier, dont `refused` et `rest`. Un seul message pour les trois : le second effacerait le premier.
    func announce(_ all: [KernelIncoming], refused: [KernelIncoming] = [], rest: [KernelIncoming], reason: String) {
        let gone = Set(refused.map(\.id)), items = all.filter { !gone.contains($0.id) }
        guard !items.isEmpty else { return say(refused: refused) }
        refused.forEach(released)
        let refusal = refusal(of: refused)
        guard let cut = rest.first else {
            var toast = items.count == 1 ? KernelKeepCopy.keptToast(in: items[0].category) : KernelKeepCopy.keptToast(count: items.count)
            if let refusal {
                toast = FeedbackToast(message: KernelKeepCopy.saying(refusal, before: toast.message), type: toast.type,
                                      actionLabel: toast.actionLabel, placement: toast.placement)
            }
            let originals = items.compactMap(\.photoAssetId)
            guard !originals.isEmpty, originals.count == items.count else { return announcer.kept(toast) }
            announcer.kept(KernelKeepCopy.offeringToDelete(originals.count, after: toast), originals: originals)
            return
        }
        let failure = KernelKeepCopy.failure(cut.mayBeKept ? KernelKeepCopy.maybeKept : reason, kept: items.count - rest.count, of: items.count)
        offerAgain(rest, saying: KernelKeepCopy.saying(refusal, before: failure))
    }

    private func offerAgain(_ rest: [KernelIncoming], saying message: String) {
        let retry = retry, owner = owner, keeper = owner()
        let held = Waiting(items: rest)
        waiting = held
        if let cut = rest.first, cut.mayBeKept { doubts[cut.id.uuidString] = held }
        announcer.stopped(message, retry: { [weak self] in
            // Ces médias sont à un compte : un autre ne les reçoit pas.
            guard owner() == keeper, let cut = held.items.first else { return }
            self?.doubts[cut.id.uuidString] = nil
            retry(held.items)
        })
    }
}

/// Les toasts de la garde : le succès est VERT et ouvre le Kernel, l'échec propose de réessayer.
@MainActor
final class KernelKeepToasts: KernelKeepAnnouncing {
    nonisolated deinit {}
    private var offered: UUID?
    /// Dit pendant que l'app n'est pas à l'écran : montré au retour, au même compte.
    private var unseen: (messages: [String], account: String?)?
    private var returning: AnyCancellable?
    private let isAway: @MainActor () -> Bool
    private let account: @MainActor () -> String?
    private let center: NotificationCenter
    private let show: @MainActor (String) -> Void

    init(isAway: @escaping @MainActor () -> Bool = { UIApplication.shared.applicationState == .background },
         account: @escaping @MainActor () -> String? = { AuthManager.shared.activeAccountId },
         center: NotificationCenter = .default,
         show: @escaping @MainActor (String) -> Void = { FeedbackToastManager.shared.showError($0) }) {
        self.isAway = isAway
        self.account = account
        self.center = center
        self.show = show
    }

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
        guard isAway() else { return show(message) }
        let waiting = unseen.flatMap { $0.account == account() ? $0.messages : nil } ?? []
        unseen = (waiting.contains(message) ? waiting : waiting + [message], account())
        returning = center.publisher(for: UIApplication.didBecomeActiveNotification).first()
            .sink { [weak self] _ in self?.showUnseen() }
    }

    private func showUnseen() {
        defer { unseen = nil }
        guard let unseen, unseen.account == account() else { return }
        show(unseen.messages.joined(separator: "\n"))
    }
}

/// « Réessayer » d'une garde arrêtée : la feuille G6 revient sur ce qui reste, par-dessus l'écran en cours.
/// Les éléments gardent leur identifiant client : la passerelle reprend celui qui était en vol sans le doubler.
@MainActor
final class KernelKeepRetryPresenter {
    nonisolated deinit {}
    static let shared = KernelKeepRetryPresenter()

    private weak var host: UIViewController?
    private var shares: Set<String> = []

    /// La feuille d'un nouvel essai montre-t-elle ce partage ?
    func holds(share shareId: String) -> Bool { host != nil && shares.contains(shareId) }

    func present(_ items: [KernelIncoming]) {
        guard !items.isEmpty else { return }
        route(KernelKeepBatch(items: items, isRetry: true, owner: AuthManager.shared.activeAccountId)) { $0.giveBack(items, to: $1) }
    }

    /// Un message repart avec le MÊME brouillon : la passerelle reconnaît son dépôt et ne le double pas.
    func present(_ parcel: KernelKeptParcel) {
        route(KernelKeepBatch(items: [], message: parcel, isRetry: true, owner: AuthManager.shared.activeAccountId)) { $0.giveBack(parcel, to: $1) }
    }

    /// Un nouvel essai repasse par la porte : sans code s'il le peut, sinon le pavé.
    private func route(_ batch: KernelKeepBatch, orElse giveBack: @escaping @MainActor (KernelBackgroundKeep, String?) -> Void) {
        Task {
            if await !KernelBackgroundKeep.shared.takes(batch), !askCode(batch) { giveBack(.shared, batch.owner) }
        }
    }

    /// Le pavé, sur ce lot. `false` : l'écran ne peut pas le montrer.
    func askCode(_ batch: KernelKeepBatch) -> Bool {
        guard host?.presentingViewController == nil, let top = Self.topViewController() else { return false }
        let controller = UIHostingController(rootView: KernelHostedScenePhase {
            KernelKeepSheet(batch: batch, onClose: { [weak self] in self?.close() }, isStillAsked: { [weak self] in self?.isPresenting ?? false })
        })
        host = controller
        shares = batch.shares
        top.present(controller, animated: true)
        return true
    }

    /// La feuille est-elle encore à l'écran, même couverte ?
    private var isPresenting: Bool {
        guard let host else { return false }
        return host.presentingViewController != nil && !host.isBeingDismissed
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
