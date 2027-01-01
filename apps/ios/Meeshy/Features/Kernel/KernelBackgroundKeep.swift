import Combine
import MeeshySDK
import MeeshyUI
import SwiftUI
import UIKit

/// Ce que la garde en arrière-plan dit à sa fin : le toast vert d'un média gardé, ou l'échec et de quoi reprendre.
@MainActor
protocol KernelKeepAnnouncing: AnyObject {
    /// Un ajout sans code vient de partir, ou part déjà.
    func adding()
    func kept(_ toast: FeedbackToast)
    /// `chip` : ce que « Ouvrir » montre, le dossier de ce qui vient d'être gardé (#22948).
    func kept(_ toast: FeedbackToast, opening chip: KernelHomeChip)
    /// Gardé, et venu de la photothèque : le toast propose d'y supprimer les originaux, sans jamais le faire seul (#22776).
    func kept(_ toast: FeedbackToast, originals: [String])
    func stopped(_ message: String, retry: @escaping () -> Void)
    /// Ce qui restait à garder est oublié : le toast qui proposait de réessayer s'en va.
    func retryWithdrawn()
    /// Rien n'est gardé, et réessayer n'y changerait rien.
    func refused(_ message: String)
}

extension KernelKeepAnnouncing {
    func kept(_ toast: FeedbackToast, opening chip: KernelHomeChip) { kept(toast) }
}

/// G7 (#23671) — « Ajouter au Kernel » garde EN ARRIÈRE-PLAN. La feuille G6 se ferme dès que le Kernel est
/// ouvert et remet ici le modèle qui tient ses clés : la garde ne garde que les clés des dossiers qu'elle remplit
/// (`narrowKeys`), continue sans écran, puis le modèle SORT du Kernel (clés effacées, session révoquée).
/// Les clés ne survivent à rien de ce qui ferme le Kernel ailleurs : l'app passée en arrière-plan, un
/// `kernel:state` venu d'un autre appareil, la déconnexion (avant que le jeton du compte ne s'efface, pour que la
/// révocation parte) et le changement de compte. La fin se dit par un toast : vert « Gardé dans … » avec
/// « Ouvrir », ou l'échec, dont le toucher rouvre la feuille sur ce qui reste à garder. Une garde coupée par la
/// sortie du compte ne dit rien et ne propose rien : ses médias n'appartiennent pas au compte suivant.
///
/// Des médias coupés ne sont pas perdus (#22949) : scellés dans `queue` avant de partir, ils reprennent à la prochaine ouverture.
@MainActor
final class KernelBackgroundKeep {
    nonisolated deinit {}
    static let shared = KernelBackgroundKeep(queue: .shared, parts: .shared)

    private struct Run {
        let model: KernelVaultModel
        let owner: String?
        var items: [KernelIncoming] = []
        var task: Task<Void, Never>?
        var silenced = false
        var parcel: KernelKeptParcel?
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
        func takeItems() -> [KernelIncoming] {
            defer { items = [] }
            return items
        }
        func forget() {
            parcel?.draft.discard()
            parcel = nil
            items = []
        }
    }

    let announcer: any KernelKeepAnnouncing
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
    /// Les « Réessayer » touchés, encore en chemin vers la porte ou vers leur feuille.
    let onTheirWay: @MainActor () -> [KernelKeepBatch]
    let revocations: KernelRevocations
    private let queue: KernelKeepQueue?
    private let parts: KernelSealedParts?
    private var runs: [ObjectIdentifier: Run] = [:]
    private weak var waiting: Waiting?
    /// Les messages, et les lots où une pièce au moins, dont la validation est partie sans réponse. Le toast disparu, ils
    /// restent tenus jusqu'à la sortie : l'issue ne s'oublie pas en silence, et rien ne se garde deux fois.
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
         released: @escaping @MainActor (KernelIncoming) -> Void = { ShareRelayConsumer.shared.released($0) },
         onTheirWay: @escaping @MainActor () -> [KernelKeepBatch] = { KernelKeepRetryPresenter.shared.onTheirWay },
         queue: KernelKeepQueue? = nil, parts: KernelSealedParts? = nil) {
        self.queue = queue
        self.parts = parts
        self.released = { item in
            released(item)
            guard let queue, let account = owner() else { return }
            Task { await queue.forget(item.clientItemId, for: account) }
        }
        self.onTheirWay = onTheirWay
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
        sessionEnding?.add { [weak self] in await self?.endBeforeSignOut(erasingQueue: true) }
        sessionSuspending?.add { [weak self] in await self?.endBeforeSignOut() }
    }

    /// Le compte de la session, à chaque changement : `nil` à la déconnexion, un autre identifiant à la bascule. Lu là où
    /// l'ajout lit le sien (`activeAccountId`) : au lancement, le compte est actif avant que son profil soit lu (#26517).
    static func activeAccounts() -> AnyPublisher<String?, Never> {
        let auth = AuthManager.shared
        return Publishers.Merge(auth.$currentUser.map { _ in auth.activeAccountId }, auth.$isAuthenticated.map { _ in auth.activeAccountId })
            .removeDuplicates().eraseToAnyPublisher()
    }

    /// Des gardes en vol : leur modèle tient encore des clés.
    var isKeeping: Bool { !runs.isEmpty }

    /// La garde tient-elle CE modèle ? Seulement alors la feuille lui laisse ses clés en se fermant.
    func holds(_ model: KernelVaultModel) -> Bool { runs[ObjectIdentifier(model)] != nil }

    /// Une garde tient-elle ce partage, en vol ou prête à être reprise ? Sa fiche ne se sert alors pas une seconde fois.
    func holds(share shareId: String) -> Bool {
        let resumable = [waiting].compactMap { $0 } + Array(doubts.values)
        return runs.values.contains { $0.items.shares.contains(shareId) }
            || depositRuns.values.contains { $0.batch.shares.contains(shareId) }
            || resumable.contains { $0.items.shares.contains(shareId) }
    }

    /// Les pièces que ce compte garde encore, sous le code qu'il a donné.
    func piecesUnderCode(for account: String) -> Set<String> {
        Set(runs.values.filter { $0.owner == account && !$0.silenced }.flatMap { $0.items.compactMap(\.piece) })
    }

    /// Garde `items` à partir de `kept` sous `model`, déjà ouvert. Rend la tâche, que les témoins attendent.
    /// Un modèle déjà en garde n'en reçoit pas une seconde : on rend celle qui tourne.
    @discardableResult
    func keep(_ items: [KernelIncoming], from kept: Int, with model: KernelVaultModel) -> Task<Void, Never> {
        let key = ObjectIdentifier(model)
        if let running = runs[key]?.task { return running }
        let items = takeUp(items)
        model.narrowKeys(to: Set(items.map(\.category)))
        model.lastError = nil
        let account = owner()
        runs[key] = Run(model: model, owner: account, items: items)
        let wrapped = wrappedKeys(of: items, under: model), underWay = KernelAddsUnderWay.shared
        underWay.begin(Array(items.dropFirst(kept)), for: account)
        let lease = queue.map { _ in BackgroundTaskLease(scheduler: backgroundTasks, name: "kernel.queue") }
        let task = Task { [weak self, queue] in
            let holding = await Self.holding(Array(items.dropFirst(kept)), wrapped: wrapped, in: queue, for: account) { lease?.end() }
            let lookup = KernelMediaLookup(model)
            var already: Set<UUID> = []
            let done = await KernelKeepRun.resume(items, from: kept) { item in
                await holding[item.id]?.value
                guard !Task.isCancelled else { return false }
                guard let item = try? await item.identified() else { return false }
                if await lookup.holds(item) {
                    already.insert(item.id)
                    underWay.withdraw([item.clientItemId])
                } else {
                    guard !Task.isCancelled, await underWay.following(item.clientItemId, plainSize: item.data.count, { meter in
                        await model.add(item, relists: false,
                                        remembering: Self.sentParts(of: item, in: queue, for: account).followed { meter.received($0) })
                    }) else { return false }
                    lookup.learn(item)
                    underWay.settle(item.clientItemId)
                }
                self?.released(item)
                return true
            }
            underWay.stop(items.map(\.clientItemId))
            for hold in holding.values { await hold.value }
            var rest = Array(items.dropFirst(done))
            if let cut = rest.first, model.commits.uncertain.contains(cut.id) { rest[0].mayBeKept = true }
            let reason = KernelKeepCopy.reason(lastError: model.lastError)
            await model.relist(Set(items[kept..<done].map(\.category)), except: lookup.read)
            await model.deposits.settle()
            model.leave(.keepOver)
            self?.finish(key) { $0.announce(items, rest: rest, already: already, reason: reason) }
        }
        runs[key]?.task = task
        return task
    }

    /// Chaque élément se scelle dans la file à son tour, et part dès que LUI y est (#26933) : le premier n'attend plus le lot. Un lot
    /// coupé continue de se sceller, c'est ce qui le sauve ; `isOver` quand tout y est. Un effacement arrête la suite.
    private static func holding(_ items: [KernelIncoming], wrapped: [String: String], in queue: KernelKeepQueue?, for account: String?,
                                isOver: @escaping @MainActor () -> Void) async -> [UUID: Task<Void, Never>] {
        guard let queue, let account else {
            isOver()
            return [:]
        }
        let erasure = await queue.erasure(of: account)
        var tasks: [UUID: Task<Void, Never>] = [:]
        var previous: Task<Void, Never>?
        for item in items {
            let before = previous
            let task = Task {
                await before?.value
                let id = item.clientItemId, underWay = KernelAddsUnderWay.shared
                underWay.move(id, to: .sealing(0))
                await queue.hold([item], wrapped: wrapped, for: account, since: erasure) { underWay.move(id, to: .sealing($0)) }
                underWay.move(id, to: .waiting)
            }
            tasks[item.id] = task
            previous = task
        }
        Task {
            await previous?.value
            isOver()
        }
        return tasks
    }

    /// La file ne reçoit que des clés déjà enveloppées : celles des dossiers s'effacent avec le Kernel, sans l'attendre.
    private func wrappedKeys(of items: [KernelIncoming], under model: KernelVaultModel) -> [String: String] {
        guard queue != nil else { return [:] }
        return items.reduce(into: [:]) { wrapped, item in
            guard let key = try? model.key(for: item.category) else { return }
            wrapped[item.clientItemId] = try? KernelCrypto.wrapItemKey(item.itemKey, categoryKey: key, clientItemId: item.clientItemId)
        }
    }

    private static func sentParts(of item: KernelIncoming, in queue: KernelKeepQueue?, for account: String?) -> KernelSentParts {
        guard let queue, let account else { return .forgotten }
        return queue.sentParts(of: item.clientItemId, for: account)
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

    /// Le serveur a clos la session (code du compte changé, appareils déconnectés) : aucun crochet de sortie ne passe. Lu avant que
    /// le compte s'efface. La file d'ajout, elle, attend qu'il se reconnecte.
    @discardableResult
    func sessionInvalidated() -> Task<Void, Never>? {
        guard let parts, let account = owner() else { return nil }
        return Task { await parts.erase(account) }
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
        KernelAddsUnderWay.shared.keepOnly(account)
    }

    /// Le compte sort : ce qui attendait un nouvel essai s'oublie sans un mot, et son toast ne se touche plus.
    func forgetRetries() { forgetWaiting(saysDoubts: false) }

    /// La déconnexion, comme le changement de compte (#23677), attend ce crochet AVANT d'effacer le jeton : la révocation part sous le compte qui sort.
    /// `erasingQueue` : la session finit, ce qui attendait dans la file s'efface avec elle (#25159) ; un compte qu'on retrouvera la garde.
    func endBeforeSignOut(erasingQueue: Bool = false) async {
        forgetRetries()
        for key in Array(runs.keys) { stopSilently(key) }
        if erasingQueue, let account = owner() {
            await queue?.erase(account)
            await parts?.erase(account)
        }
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
        let lost = Set(doubted.map { $0.parcel.map { KernelKeptCopy.unconfirmed($0.subject) } ?? KernelKeepCopy.unconfirmed })
        doubts = [:]
        doubted.forEach { $0.forget() }
        if let held = waiting {
            held.forget()
            waiting = nil
            announcer.retryWithdrawn()
        }
        if saysDoubts, !lost.isEmpty { announcer.refused(lost.sorted().joined(separator: "\n")) }
    }

    /// Un ajout est en route, ou l'on ignore son sort. Celui que la sortie du compte a coupé finit de s'arrêter : il ne compte plus.
    var isAtWork: Bool { runs.values.contains { !$0.silenced } || !depositRuns.isEmpty || !doubts.isEmpty }

    /// Un « Réessayer » est à l'écran, ou va y paraître.
    var offersRetry: Bool { waiting != nil }

    /// Cet élément part déjà, sous une garde.
    func isKeeping(_ clientItemId: String) -> Bool { runs.values.contains { $0.items.contains { $0.clientItemId == clientItemId } } }

    /// La file vient de garder cet élément : « Réessayer » ne le propose plus, et son doute est levé.
    func settled(_ clientItemId: String) {
        let held = Array(doubts.values) + [waiting].compactMap { $0 }
        guard let item = held.flatMap(\.items).first(where: { $0.clientItemId == clientItemId }) else { return }
        _ = takeUp([item])
        released(item)
    }

    // MARK: - Une pièce redemandée

    /// Les mêmes pièces ; celle qui est peut-être déjà gardée revient telle quelle, et repartira sous le même élément (#26581).
    func resuming(_ items: [KernelIncoming]) -> [KernelIncoming] {
        let doubtful = doubts.values.flatMap(\.items).filter { $0.mayBeKept && $0.piece != nil }
        return items.map { item in doubtful.first { $0.piece == item.piece } ?? item }
    }

    /// Un nouveau geste garde ces pièces : « Réessayer » ne propose plus que les autres, ou s'en va.
    func takeUp(_ items: [KernelIncoming]) -> [KernelIncoming] {
        let taken = resuming(items)
        let ids = Set(items.map(\.id)), pieces = Set(items.compactMap(\.piece))
        let isTaken: (KernelIncoming) -> Bool = { ids.contains($0.id) || ($0.piece.map(pieces.contains) ?? false) }
        // Ce que « Réessayer » propose se lit avant : le même lot peut être tenu aussi par un doute.
        let offered = waiting.flatMap { $0.items.isEmpty ? nil : $0 }
        for held in Array(doubts.values) + [offered].compactMap({ $0 }) { held.items.removeAll(where: isTaken) }
        doubts = doubts.filter { $0.value.parcel != nil || $0.value.items.areInDoubt }
        if let offered, offered.items.isEmpty {
            waiting = nil
            announcer.retryWithdrawn()
        }
        return taken
    }

    // MARK: - Un message dont on ignore le sort

    enum Pending {
        case none
        case inProgress
        case doubtful(KernelKeptParcel)
    }

    /// Le geste refait sur ce message : le brouillon tenu repart, remis à la feuille qui s'ouvre.
    func pending(messageId: String) -> Pending {
        let isOnItsWay = onTheirWay().contains { $0.message?.messageId == messageId && $0.owner == owner() }
        if isOnItsWay || isDepositing(messageId: messageId) || runs.values.contains(where: { $0.parcel?.messageId == messageId && $0.owner == owner() }) { return .inProgress }
        guard let parcel = doubts.removeValue(forKey: messageId)?.take() else { return .none }
        return .doubtful(parcel)
    }

    /// Un message qui n'avait pas pu se lire, lu au nouvel essai : il prend le chemin d'un nouvel essai, sa conversation quittée ou non.
    func resume(_ parcel: KernelKeptParcel) { retryMessage(parcel) }

    /// La feuille d'un nouvel essai s'est fermée sans avoir gardé : le doute reste entier, et se redit.
    func giveBack(_ parcel: KernelKeptParcel, to account: String?) {
        guard parcel.draft.mayBeKept else { return }
        guard let account, owner() == account else {
            parcel.draft.discard()
            return
        }
        offerAgain(parcel, saying: KernelKeptCopy.maybeKept(parcel.subject))
    }

    func giveBack(_ items: [KernelIncoming], to account: String?) {
        guard items.areInDoubt, let account, owner() == account else { return }
        offerAgain(items, saying: KernelKeepCopy.maybeKept)
    }

    /// La feuille d'un nouvel essai n'a pas pu paraître : personne n'a renoncé à ce lot. Il attend de nouveau et se réannonce,
    /// au même compte seulement (#26521).
    func offerAgain(_ batch: KernelKeepBatch) {
        guard let account = batch.owner, owner() == account else {
            batch.message?.draft.discard()
            return
        }
        if let parcel = batch.message {
            offerAgain(parcel, saying: parcel.draft.mayBeKept ? KernelKeptCopy.maybeKept(parcel.subject) : KernelErrorWords.generic)
        } else if !batch.items.isEmpty {
            offerAgain(batch.items, saying: batch.items.areInDoubt ? KernelKeepCopy.maybeKept : KernelErrorWords.generic)
        }
    }

    /// La feuille d'un nouvel essai est cachée sans être fermée : le doute se tient ici, sans un mot, jusqu'à son retour.
    func hold(_ parcel: KernelKeptParcel?, _ items: [KernelIncoming]) {
        if let parcel, parcel.draft.mayBeKept {
            doubts[parcel.messageId] = Waiting(parcel)
        } else if let first = items.first, items.areInDoubt {
            doubts[first.id.uuidString] = Waiting(items: items)
        }
    }

    /// Elle est revenue : le doute est de nouveau à elle.
    func takeBack(_ parcel: KernelKeptParcel?, _ items: [KernelIncoming]) {
        doubts[parcel?.messageId ?? items.first?.id.uuidString ?? ""] = nil
    }

    func gaveUp(_ items: [KernelIncoming]) {
        if items.areInDoubt { announcer.refused(KernelKeepCopy.unconfirmed) }
    }

    /// L'issue d'un brouillon jeté : seul le doute se dit.
    func gaveUp(_ outcome: KernelKeptOutcome, on parcel: KernelKeptParcel) {
        if outcome == .unconfirmed { announcer.refused(KernelKeptCopy.unconfirmed(parcel.subject)) }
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
        case .kept: announcer.kept(FeedbackToast(message: KernelKeptCopy.kept(parcel.subject), type: .success, actionLabel: KernelKeepCopy.open,
                                                    placement: .aboveBar), opening: .holding(parcel.subject))
        case .alreadyKept: announcer.kept(FeedbackToast(message: KernelKeptCopy.alreadyKept, type: .success, actionLabel: KernelKeepCopy.open,
                                                        placement: .aboveBar), opening: .holding(parcel.subject))
        case .refused(let refusal): announcer.refused(KernelKeptCopy.refusal(refusal))
        case .abandoned: announcer.refused(KernelKeptCopy.notKept(parcel.subject))
        case .unconfirmed: announcer.refused(KernelKeptCopy.unconfirmed(parcel.subject))
        case nil: offerAgain(parcel, saying: parcel.draft.mayBeKept ? KernelKeptCopy.maybeKept(parcel.subject) : reason)
        }
    }

    /// `already` : ceux que le Kernel tenait déjà. Leur original dans Photos n'est jamais proposé à la suppression.
    func announce(_ items: [KernelIncoming], rest: [KernelIncoming], already: Set<UUID> = [], reason: String, withoutCode: Bool = false) {
        guard let cut = rest.first else {
            let kept = items.filter { !already.contains($0.id) }
            var toast = KernelKeepCopy.keptToast(kept.map(\.category), already: items.count - kept.count)
            if withoutCode, kept.contains(where: \.isPieceOnly) { toast = KernelKeepCopy.sayingPieceOnly(after: toast) }
            let originals = kept.compactMap(\.photoAssetId)
            guard !originals.isEmpty, originals.count == kept.count else {
                return announcer.kept(toast, opening: .holding((kept.isEmpty ? items : kept).map(\.category)))
            }
            announcer.kept(KernelKeepCopy.offeringToDelete(originals.count, after: toast), originals: originals)
            return
        }
        offerAgain(rest, saying: KernelKeepCopy.failure(cut.mayBeKept ? KernelKeepCopy.maybeKept : reason,
                                                        kept: items.count - rest.count, of: items.count))
    }

    private func offerAgain(_ rest: [KernelIncoming], saying message: String) {
        let retry = retry, owner = owner, keeper = owner()
        let held = Waiting(items: rest)
        waiting = held
        if let first = rest.first, rest.areInDoubt { doubts[first.id.uuidString] = held }
        announcer.stopped(message, retry: { [weak self] in
            // Ces médias sont à un compte : un autre ne les reçoit pas. Deux touchers n'en font qu'un essai.
            guard owner() == keeper else { return }
            let rest = held.takeItems()
            guard !rest.isEmpty else { return }
            if let self { doubts = doubts.filter { $0.value !== held } }
            retry(rest)
        })
    }
}

/// Les toasts de la garde : le succès est VERT et ouvre le Kernel, l'échec propose de réessayer.
@MainActor
final class KernelKeepToasts: KernelKeepAnnouncing {
    nonisolated deinit {}
    private var offered: UUID?
    /// L'échec à reprendre arrivé en absence : le montrer alors l'userait avant qu'on revienne (#22949).
    private var unseenOffer: (message: String, retry: () -> Void, account: String?)?
    /// Dit pendant que l'app n'est pas à l'écran : montré au retour, au même compte.
    private var unseen: (messages: [String], account: String?)?
    private var returning: AnyCancellable?
    private let isAway: @MainActor () -> Bool
    private let account: @MainActor () -> String?
    private let center: NotificationCenter
    private let show: @MainActor (String) -> Void
    private let offer: @MainActor (FeedbackToast, @escaping () -> Void) -> Void

    init(isAway: @escaping @MainActor () -> Bool = { UIApplication.shared.applicationState == .background },
         account: @escaping @MainActor () -> String? = { AuthManager.shared.activeAccountId },
         center: NotificationCenter = .default,
         show: @escaping @MainActor (String) -> Void = { FeedbackToastManager.shared.showError($0) },
         offer: @escaping @MainActor (FeedbackToast, @escaping () -> Void) -> Void = { FeedbackToastManager.shared.showError($0, tapAction: $1) }) {
        self.offer = offer
        self.isAway = isAway
        self.account = account
        self.center = center
        self.show = show
    }

    func adding() {
        FeedbackToastManager.shared.show(KernelKeepCopy.adding, type: .info)
    }

    func kept(_ toast: FeedbackToast) { kept(toast, opening: .home) }

    func kept(_ toast: FeedbackToast, opening chip: KernelHomeChip) {
        FeedbackToastManager.shared.showSuccess(toast, tapAction: { KernelOpenPresenter.shared.open(on: chip) })
    }

    func stopped(_ message: String, retry: @escaping () -> Void) {
        guard !isAway() else {
            unseenOffer = (message, retry, account())
            return showOnReturn()
        }
        let toast = KernelKeepCopy.stoppedToast(message)
        offered = toast.id
        offer(toast, retry)
    }

    /// Seulement le sien : un autre toast affiché depuis reste.
    func retryWithdrawn() {
        unseenOffer = nil
        guard let offered, FeedbackToastManager.shared.currentToast?.id == offered else { return }
        FeedbackToastManager.shared.dismiss()
    }

    func refused(_ message: String) {
        guard isAway() else { return show(message) }
        let waiting = unseen.flatMap { $0.account == account() ? $0.messages : nil } ?? []
        unseen = (waiting.contains(message) ? waiting : waiting + [message], account())
        showOnReturn()
    }

    private func showOnReturn() {
        returning = center.publisher(for: UIApplication.didBecomeActiveNotification).first()
            .sink { [weak self] _ in self?.showUnseen() }
    }

    private func showUnseen() {
        let missed = unseen.flatMap { $0.account == account() ? $0.messages : nil } ?? []
        let missedOffer = unseenOffer.flatMap { $0.account == account() ? $0 : nil }
        (unseen, unseenOffer) = (nil, nil)
        guard let missedOffer else { return missed.isEmpty ? () : show(missed.joined(separator: "\n")) }
        stopped((missed + [missedOffer.message]).joined(separator: "\n"), retry: missedOffer.retry)
    }
}

/// « Réessayer » d'une garde arrêtée : la feuille G6 revient sur ce qui reste, par-dessus l'écran en cours.
/// Les éléments gardent leur identifiant client : la passerelle reprend celui qui était en vol sans le doubler.
@MainActor
final class KernelKeepRetryPresenter {
    nonisolated deinit {}
    static let shared = KernelKeepRetryPresenter()

    private var closer: KernelScreenCloser?
    private var shares: Set<String> = []
    /// Les lots en chemin vers la porte ou vers leur feuille : personne d'autre ne les tient à cet instant.
    private var underWay: [UUID: (batch: KernelKeepBatch, task: Task<Void, Never>)] = [:]
    private let top: @MainActor () -> UIViewController?
    private let keeper: @MainActor () -> KernelBackgroundKeep
    private let model: @MainActor () -> KernelVaultModel

    init(top: @escaping @MainActor () -> UIViewController? = { KernelKeepRetryPresenter.topViewController() },
         keeper: @escaping @MainActor () -> KernelBackgroundKeep = { KernelBackgroundKeep.shared },
         model: @escaping @MainActor () -> KernelVaultModel = { KernelVaultModel() }) {
        self.top = top
        self.keeper = keeper
        self.model = model
    }

    /// La feuille d'un nouvel essai montre-t-elle ce partage, ou va-t-elle le montrer ?
    func holds(share shareId: String) -> Bool {
        onTheirWay.contains { $0.shares.contains(shareId) } || (closer?.screen != nil && shares.contains(shareId))
    }

    var onTheirWay: [KernelKeepBatch] { underWay.values.map { $0.batch } }

    func present(_ items: [KernelIncoming]) {
        guard !items.isEmpty else { return }
        route(KernelKeepBatch(items: items, isRetry: true, owner: keeper().owner()))
    }

    /// Un message repart avec le MÊME brouillon : la passerelle reconnaît son dépôt et ne le double pas.
    func present(_ parcel: KernelKeptParcel) {
        route(KernelKeepBatch(items: [], message: parcel, isRetry: true, owner: keeper().owner()))
    }

    /// Un nouvel essai repasse par la porte : sans code s'il le peut, sinon le pavé. Ce que l'écran ne peut pas montrer attend de nouveau.
    private func route(_ batch: KernelKeepBatch) {
        let keeper = self.keeper()
        let task = Task {
            defer { underWay[batch.id] = nil }
            guard await !keeper.takes(batch), !Task.isCancelled else { return }
            await UIViewController.untilNoneMoves(above: top)
            guard !Task.isCancelled else { return }
            if keeper.owner() == batch.owner, askCode(batch) { return }
            keeper.offerAgain(batch)
        }
        underWay[batch.id] = (batch, task)
    }

    /// Le pavé, sur ce lot. `false` : l'écran ne peut pas le montrer.
    func askCode(_ batch: KernelKeepBatch) -> Bool {
        guard closer?.isInPlace != true, let host = top(), !host.isCaughtInTransition else { return false }
        let exit = KernelScreenCloser()
        let controller = UIHostingController(rootView: Optional(sheet(batch, closedBy: exit)))
        exit.screen = controller
        // Tenue avant d'être présentée : une feuille qui se referme aussitôt (compte déjà parti) doit pouvoir partir.
        closer = exit
        shares = batch.shares
        host.present(controller, animated: true)
        guard controller.presentingViewController == nil else { return true }
        // Refusée, ou remise à plus tard : ce lot attend ailleurs, une feuille tardive ne le montrera pas et repartira.
        controller.rootView = nil
        exit.close()
        closer = nil
        shares = []
        return false
    }

    private func sheet(_ batch: KernelKeepBatch, closedBy exit: KernelScreenCloser) -> some View {
        KernelHostedScenePhase { [keeper, model] in
            KernelKeepSheet(batch: batch, model: model(), keeper: keeper(), onClose: { exit.close() }, isStillAsked: { exit.isStillAsked },
                            isSessionOver: { exit.isSessionOver })
        }
    }

    /// La session finit : la feuille part, et aucun lot en chemin ne paraît ni ne se réannonce après elle.
    func close() {
        closer?.closeForSessionEnd()
        for (batch, task) in underWay.values {
            task.cancel()
            batch.message?.draft.discard()
        }
        underWay = [:]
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
