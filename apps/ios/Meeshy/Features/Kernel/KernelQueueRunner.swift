import Combine
import CryptoKit
import Foundation
import MeeshySDK
import MeeshyUI
import UIKit

/// Ce que l'accueil du Kernel dit de la file (`KernelQueueStrip`).
nonisolated struct KernelQueueReport: Equatable, Sendable {
    /// De 0 à 1, part après part ; `nil` : rien ne part.
    var progress: Double?
    /// Ce qui reste à envoyer, l'élément en route compris.
    var count = 0
    /// Une panne a tout arrêté, et laquelle.
    var stopped: String?
    /// Les dossiers à code propre, encore fermés, qui attendent le leur.
    var closed: [KernelCategory] = []
    /// Ceux que le Kernel refuse, et pourquoi.
    var refused: [String: String] = [:]

    /// Ce qui change la forme de la bande ; l'avancée, elle, ne la fait pas bouger.
    var outline: [String] { [progress == nil ? "" : "…", stopped ?? ""] + closed.map(\.rawValue) + refused.keys.sorted() }
}

/// **Ce qui attendait dans la file repart dès que le Kernel s'ouvre** (#22949). Rien ne se demande : le code vient d'être donné. L'écran du
/// Kernel fermé, l'envoi finit seul avec les seules clés de ses dossiers, comme une garde (G7) ; l'app quittée, le Kernel se referme et le
/// reste attend l'ouverture suivante.
@MainActor
final class KernelQueueRunner: ObservableObject {
    nonisolated deinit {}
    static let shared = KernelQueueRunner(queue: .shared, parts: .shared)

    private struct Run {
        let id = UUID()
        let model: KernelVaultModel
        let startedAt: Int
        /// L'écran du Kernel est fermé : ce modèle n'est plus qu'à l'envoi.
        var isAlone = false
        /// Les dossiers de ce qui reste : seul, le modèle ne garde que leurs clés.
        var folders: Set<KernelCategory> = []

        /// Le Kernel quitté, l'envoi ne fait plus que s'arrêter : une part en vol peut mettre longtemps à rendre la main.
        @MainActor var isCurrent: Bool { model.isOpen && model.epoch == startedAt }
    }

    private let queue: KernelKeepQueue
    private let parts: KernelSealedParts?
    private let keeper: @MainActor () -> KernelBackgroundKeep
    private let say: @MainActor (FeedbackToast, KernelHomeChip?) -> Void
    private let isAway: @MainActor () -> Bool
    private var run: Run?
    /// Dits depuis l'arrivée sur ce compte : un rappel ne revient pas à chaque retour dans l'app, un refus à chaque ouverture.
    private var recalled: Set<String> = []
    private var toldRefusals: Set<String> = []
    private var observers: [NSObjectProtocol] = []
    private var accountWatch: AnyCancellable?
    @Published private(set) var report = KernelQueueReport()
    /// L'envoi en cours, et le rappel fait en arrivant sur un compte, que les témoins attendent.
    private(set) var sending: Task<Void, Never>?
    private(set) var telling: Task<Void, Never>?

    /// `say` : la puce du Kernel où mène « Ouvrir » ; `nil`, on y est déjà.
    init(queue: KernelKeepQueue, parts: KernelSealedParts? = nil, keeper: @escaping @MainActor () -> KernelBackgroundKeep = { .shared }, center: NotificationCenter = .default,
         accounts: AnyPublisher<String?, Never>? = nil,
         isAway: @escaping @MainActor () -> Bool = { UIApplication.shared.applicationState == .background },
         say: @escaping @MainActor (FeedbackToast, KernelHomeChip?) -> Void = KernelQueueRunner.toast) {
        self.queue = queue
        self.parts = parts
        self.keeper = keeper
        self.say = say
        self.isAway = isAway
        observers = [
            center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.appLeft() }
            },
            center.addObserver(forName: .kernelLockedHere, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.sending?.cancel() }
            },
            center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { _ = self?.recall() }
            },
            center.addObserver(forName: .kernelStateChanged, object: nil, queue: .main) { [weak self] notification in
                let event = notification.object as? KernelStateEvent
                MainActor.assumeIsolated { self?.stateChanged(event) }
            },
        ]
        accountWatch = (accounts ?? KernelBackgroundKeep.activeAccounts()).sink { [weak self] _ in self?.accountChanged() }
    }

    var isSending: Bool { run?.isCurrent == true }

    // MARK: - Reprendre

    /// Le Kernel est ouvert, ses dossiers lus. Un envoi coupé qui finit de s'arrêter laisse la place.
    func resume(with model: KernelVaultModel) {
        guard !isSending, model.isOpen, let account = model.sessionAccount, account == keeper().owner() else { return }
        let started = Run(model: model, startedAt: model.epoch), previous = sending
        previous?.cancel()
        run = started
        sending = Task {
            await previous?.value
            let end = await send(started, for: account)
            let isMine = run?.id == started.id, isAlone = isMine && run?.isAlone == true, isWhole = started.isCurrent
            if isMine {
                run = nil
                report = isWhole ? end.report : KernelQueueReport()
            }
            if isAlone { model.leave(.keepOver) }
            // Coupé, il se redira : au retour dans l'app, ou sur ce compte s'il vient de changer.
            if end.isCut { recalled.subtract(end.left) }
            guard keeper().owner() == account, !keeper().revocations.isLeavingAll else { return }
            tell(end, isAlone: isAlone)
            // Un dossier ouvert pendant l'envoi, après le tour des siens.
            if isMine, !isAlone, isWhole, end.reason == nil, end.closed.contains(where: model.isReadable) { resume(with: model) }
        }
    }

    /// L'écran du Kernel se ferme pendant un envoi, dont il montrait l'avancée : `true`, le modèle reste ouvert le temps de finir, avec
    /// les clés qui servent encore, et l'envoi se dit.
    func takesOver(_ model: KernelVaultModel) -> Bool {
        guard let run, run.model === model, run.isCurrent else { return false }
        self.run?.isAlone = true
        model.narrowKeys(to: run.folders)
        keeper().announcer.adding()
        return true
    }

    private struct End {
        var kept: [KernelCategory] = []
        var left: Set<String> = []
        /// L'envoi s'est arrêté avant d'avoir tout essayé.
        var isCut = false
        /// La panne, ou la fin de session, qui a tout arrêté ; `nil`, on en est simplement sorti.
        var reason: String?
        var closed: [KernelCategory] = []
        var refused: [String: String] = [:]

        var report: KernelQueueReport {
            KernelQueueReport(count: reason == nil ? 0 : left.count, stopped: reason, closed: closed, refused: refused)
        }
    }

    private func send(_ started: Run, for account: String) async -> End {
        let model = started.model, startedAt = started.startedAt
        let lookup = KernelMediaLookup(model)
        var end = End()
        var waiting = await queue.items(for: account).filter { !keeper().isKeeping($0.id) }
        let shown = await showing(waiting, of: started, for: account)
        defer { KernelAddsUnderWay.shared.stop(shown) }
        let total = waiting.filter { model.isReadable($0.category) }.reduce(0) { $0 + $1.partCount }
        var done = 0
        while let item = waiting.first {
            guard model.epoch == startedAt, !Task.isCancelled else { break }
            run?.folders = Set(waiting.map(\.category))
            let left = waiting.filter { model.isReadable($0.category) }.count, before = done
            let follow: @MainActor (Int) -> Void = { [weak self] in self?.show(before + $0, of: total, left: left, during: started) }
            follow(0)
            do {
                switch try await sendOne(item, with: model, since: startedAt, finding: lookup, for: account, following: follow) {
                case .closed:
                    end.left.insert(item.id)
                    if !end.closed.contains(item.category) { end.closed.append(item.category) }
                case .foreign: await queue.forget(item.id, for: account)
                case let outcome:
                    if outcome == .already { KernelAddsUnderWay.shared.withdraw([item.id]) }
                    KernelAddsUnderWay.shared.settle(item.id)
                    await queue.forget(item.id, for: account)
                    keeper().settled(item.id)
                    end.kept.append(item.category)
                }
            } catch {
                guard model.epoch == startedAt, !Task.isCancelled else { break }
                let reason = KernelVaultModel.message(for: error)
                guard Self.isAboutTheItem(error) else {
                    end.reason = reason
                    break
                }
                end.refused[item.id] = reason
                KernelAddsUnderWay.shared.withdraw([item.id])
            }
            if model.isReadable(item.category) { done += item.partCount }
            waiting.removeFirst()
        }
        if !end.refused.isEmpty {
            // On a pu y renoncer pendant ce nouvel essai.
            let held = Set(await queue.items(for: account).map(\.id))
            end.refused = end.refused.filter { held.contains($0.key) }
        }
        end.isCut = !waiting.isEmpty
        end.left.formUnion(waiting.map(\.id) + end.refused.keys)
        if !end.kept.isEmpty, model.epoch == startedAt { await model.relist(Set(end.kept)) }
        return end
    }

    /// Ce qui attend dans les dossiers ouverts se montre et se lit déjà (#26945) : ses parts scellées sont ici, et sa clé se redemande au
    /// Kernel à chaque part.
    private func showing(_ waiting: [KernelQueuedItem], of started: Run, for account: String) async -> [String] {
        let model = started.model, startedAt = started.startedAt
        var shown: [String] = []
        for item in waiting where started.isCurrent {
            let dek: @MainActor @Sendable () throws -> SymmetricKey = { [weak model] in
                guard let model, model.epoch == startedAt else { throw KernelLeftDuringOperation() }
                return try KernelCrypto.unwrapItemKey(item.wrappedDek, categoryKey: try model.key(for: item.category), clientItemId: item.clientItemId)
            }
            guard let key = try? dek(), let manifest = try? KernelCrypto.openManifest(item.encryptedManifest, dek: key) else { continue }
            KernelAddsUnderWay.shared.begin(item, manifest: manifest, for: account, source: .parts(item.partCount) { [queue] index in
                let key = try await dek(), sealed = try await queue.part(index, of: item.id, for: account)
                return try KernelCrypto.openPart(sealed, part: index, partCount: item.partCount, dek: key)
            })
            shown.append(item.id)
            await Task.yield()
        }
        return shown
    }

    /// Un fichier de la file illisible ne le sera pas plus au prochain essai : il ne retient pas les autres non plus.
    private static func isAboutTheItem(_ error: Error) -> Bool { (error as? KernelServiceError)?.isAboutTheItem ?? (error is CocoaError) }

    private func show(_ parts: Int, of total: Int, left: Int, during started: Run) {
        guard run?.id == started.id, started.isCurrent, total > 0, left > 0 else { return }
        var next = report
        next.progress = min(1, Double(parts) / Double(total))
        next.count = left
        next.stopped = nil
        next.closed.removeAll(where: started.model.isReadable)
        if next != report { report = next }
    }

    private enum Outcome {
        case kept, already
        /// Son dossier a un code propre, pas encore donné.
        case closed
        /// Scellé pour un Kernel qui n'existe plus : personne ne pourra l'ouvrir.
        case foreign
    }

    private func sendOne(_ item: KernelQueuedItem, with model: KernelVaultModel, since startedAt: Int, finding lookup: KernelMediaLookup,
                         for account: String, following follow: @escaping @MainActor (Int) -> Void) async throws -> Outcome {
        guard let folderKey = try? model.key(for: item.category) else { return .closed }
        guard let dek = try? KernelCrypto.unwrapItemKey(item.wrappedDek, categoryKey: folderKey, clientItemId: item.clientItemId),
              let opened = try? KernelCrypto.openManifest(item.encryptedManifest, dek: dek, folder: item.category, partCount: item.partCount) else { return .foreign }
        let object = opened.object?.object
        if let object, await lookup.holds(object, in: item.category, size: opened.manifest.plainSize, mimeType: opened.manifest.mimeType) { return .already }
        try model.stillInside(since: startedAt)
        let token = try model.session()
        let created = try await model.service.createItem(clientItemId: item.clientItemId, category: item.category, encryptedManifest: item.encryptedManifest,
                                                         wrappedDek: item.wrappedDek, cipherSize: item.cipherSize, partCount: item.partCount, session: token)
        if !created.isCommitted {
            let transfer = KernelItemTransfer(itemId: created.id, partCount: item.partCount, dek: dek, service: model.service, session: token,
                                              shelf: await model.shelf())
            let sent = queue.sentParts(of: item.id, for: account)
            try await KernelAddsUnderWay.shared.following(item.id, plainSize: opened.manifest.plainSize) { meter in
                try await transfer.send(remembering: sent.followed { follow($0); meter.received($0) },
                                        part: { [queue] in try await queue.part($0, of: item.id, for: account) },
                                        goOn: { try model.stillInside(since: startedAt) })
            }
            try await sent.validating(created.id) { try await model.service.commitItem(itemId: created.id, session: token) }
        }
        if let object { lookup.learn(object, in: item.category) }
        return .kept
    }

    // MARK: - Dire

    private func tell(_ end: End, isAlone: Bool) {
        if let reason = end.reason {
            return trouble(reason, end, isAlone: isAlone)
        }
        if end.isCut { return _ = recall() }
        let news = end.refused.filter { !toldRefusals.contains($0.key) }
        if !news.isEmpty {
            toldRefusals.formUnion(news.keys)
            return trouble(Set(news.values).sorted().joined(separator: "\n"), end, isAlone: isAlone)
        }
        guard !end.kept.isEmpty else { return }
        let toast = KernelKeepCopy.keptToast(end.kept, already: 0)
        say(isAlone ? toast : FeedbackToast(message: toast.message, type: .success), isAlone ? .holding(end.kept) : nil)
    }

    /// L'écran du Kernel le montre et y remédie : seul, l'envoi y mène.
    private func trouble(_ reason: String, _ end: End, isAlone: Bool) {
        recalled.formUnion(end.left)
        say(FeedbackToast(message: "\(reason)\n\(KernelKeepCopy.waiting(end.left.count))", type: .error, actionLabel: isAlone ? KernelKeepCopy.open : nil),
            isAlone ? .home : nil)
    }

    /// Ce qui attend encore se rappelle une fois par arrivée sur le compte, et de nouveau après un envoi coupé. Un « Réessayer » à
    /// l'écran, ou un ajout en route, le dit déjà.
    @discardableResult
    func recall() -> Task<Void, Never> {
        Task {
            guard let account = keeper().owner(), !isSending, !keeper().isAtWork, !keeper().offersRetry else { return }
            let waiting = Set(await queue.items(for: account).map(\.id))
            guard !waiting.subtracting(recalled).isEmpty, keeper().owner() == account, !isAway(), !isSending, !keeper().offersRetry else { return }
            recalled.formUnion(waiting)
            say(FeedbackToast(message: KernelKeepCopy.waiting(waiting.count), type: .info, actionLabel: KernelKeepCopy.open, placement: .aboveBar), .home)
        }
    }

    static let toast: @MainActor (FeedbackToast, KernelHomeChip?) -> Void = { toast, chip in
        FeedbackToastManager.shared.show(toast, tapAction: chip.map { chip in { KernelOpenPresenter.shared.open(on: chip) } })
    }

    // MARK: - Renoncer

    /// Ce que le Kernel refuse n'attend plus.
    func giveUp() async {
        guard let account = keeper().owner() else { return }
        let refused = report.refused.keys
        report.refused = [:]
        for id in refused {
            await queue.forget(id, for: account)
            keeper().settled(id)
        }
    }

    // MARK: - S'arrêter

    /// Un compte arrive, ou s'en va : ce qui a été dit à l'autre ne compte plus, et ce qui attend celui-ci se dit.
    private func accountChanged() {
        (recalled, toldRefusals, report) = ([], [], KernelQueueReport())
        telling = recall()
    }

    /// L'écran du Kernel se referme de lui-même ; seul, ce modèle n'a que nous.
    private func appLeft() {
        sending?.cancel()
        if let run, run.isAlone { run.model.scenePhaseChanged(.background) }
    }

    private func stateChanged(_ event: KernelStateEvent?) {
        if let run, run.isAlone { run.model.stateChanged(event) }
        guard event?.reason == "destroyed", let account = keeper().owner() else { return }
        report = KernelQueueReport()
        Task {
            await queue.erase(account)
            await parts?.erase(account)
        }
    }
}

extension KernelKeepCopy {
    static func waiting(_ count: Int) -> String {
        String(localized: "kernel.queue.waiting", defaultValue: "Ajouts au Kernel en attente : \(count)")
    }
}
