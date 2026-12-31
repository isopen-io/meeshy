import Combine
import MeeshySDK
import UIKit

/// L'ajout SANS CODE (#25158), le pavé jamais montré. Le lot part de la mémoire et se dit par les mêmes toasts. Il ne tient aucune
/// clé du coffre : l'app passée en arrière-plan ou le Kernel verrouillé ne l'arrêtent pas, seul le compte qui sort l'arrête.
extension KernelBackgroundKeep {

    struct DepositRun {
        let batch: KernelKeepBatch
        let owner: String
        var task: Task<Void, Never>?
    }

    /// `true` : rien à montrer, le lot part sans code, part déjà, ou n'est pas au compte de l'app. `false` : le pavé doit s'ouvrir.
    /// Une pièce que le code garde encore ne repart pas sans lui ; une pièce peut-être déjà gardée repart sous le même élément.
    func takes(_ batch: KernelKeepBatch) async -> Bool {
        guard isStaying(batch.owner) else { return refuse(batch) }
        guard !isUnderWay(batch) else { return true }
        var asked = batch
        asked.items = resuming(batch.items)
        let decision = await depositor.decide(asked)
        guard isStaying(batch.owner), !Task.isCancelled else { return refuse(batch) }
        guard !isUnderWay(batch) else { return true }
        guard case .deposit(let pin) = decision, let asking = batch.owner else { return false }
        let underWay = piecesUnderWay.union(piecesUnderCode(for: asking))
        var fresh = batch
        fresh.items.removeAll { $0.piece.map(underWay.contains) ?? false }
        fresh.items = takeUp(fresh.items)
        if fresh.message != nil || !fresh.items.isEmpty { deposit(fresh, under: pin, for: asking) }
        announcer.adding()
        return true
    }

    /// Tout ce lot part déjà, ou un « Réessayer » l'emmène : un second geste le redit, et n'ajoute rien.
    private func isUnderWay(_ batch: KernelKeepBatch) -> Bool {
        let retried = onTheirWay().filter { $0.id != batch.id && $0.owner == batch.owner }
        let underWay = piecesUnderWay.union(retried.flatMap { $0.items.compactMap(\.piece) })
        let isUnderWay = if let parcel = batch.message {
            isDepositing(messageId: parcel.messageId) || retried.contains { $0.message?.messageId == parcel.messageId }
        } else {
            !batch.items.isEmpty && batch.items.allSatisfy { $0.piece.map(underWay.contains) ?? false }
        }
        if isUnderWay { announcer.adding() }
        return isUnderWay
    }

    private var piecesUnderWay: Set<String> {
        let account = owner()
        return Set(depositRuns.values.filter { $0.owner == account }.flatMap { $0.batch.items.compactMap(\.piece) })
    }

    /// Ce compte est-il toujours celui de l'app, sans être en train de sortir ?
    private func isStaying(_ account: String?) -> Bool { owner() == account && !revocations.isLeavingAll }

    /// Le compte a changé depuis le geste, ou s'en va : ce lot n'est à personne ici, et rien ne s'en dit.
    private func refuse(_ batch: KernelKeepBatch) -> Bool {
        batch.message?.draft.discard()
        return true
    }

    @discardableResult
    func deposit(_ batch: KernelKeepBatch, under pin: KernelDepositPin, for account: String) -> Task<Void, Never> {
        depositRuns[batch.id] = DepositRun(batch: batch, owner: account)
        let underWay = KernelAddsUnderWay.shared
        underWay.begin(batch.items, for: account)
        let lease = BackgroundTaskLease(scheduler: backgroundTasks, name: "kernel.deposit")
        let task = Task { [weak self, depositor] in
            let ending: @MainActor (KernelBackgroundKeep) -> Void
            if let parcel = batch.message {
                do {
                    let outcome = try await depositor.deposit(parcel, under: pin, for: account)
                    ending = { $0.announce(parcel, outcome: outcome, reason: "") }
                } catch {
                    ending = { $0.stopped(batch, rest: [], by: error) }
                }
            } else {
                let end = await depositor.deposit(batch.items, under: pin, for: account) { item in
                    self?.released(item)
                    underWay.settle(item.clientItemId)
                }
                underWay.withdraw(batch.items.filter { end.twins.contains($0.id) }.map(\.clientItemId))
                underWay.stop(batch.items.map(\.clientItemId))
                var rest = Array(batch.items.dropFirst(end.kept))
                if !rest.isEmpty { rest[0].mayBeKept = end.isUnsure }
                ending = { keeper in
                    guard let error = end.error else {
                        return keeper.announce(batch.items.filter { !end.twins.contains($0.id) }, rest: [], reason: "", withoutCode: true)
                    }
                    keeper.stopped(batch, rest: rest, by: error)
                }
            }
            lease.end()
            await self?.untilSeen()
            guard let self, let run = depositRuns.removeValue(forKey: batch.id) else { return }
            // Coupé par la sortie du compte : ni pavé, ni bandeau (#26581).
            guard isStaying(run.owner) else { return _ = refuse(run.batch) }
            ending(self)
        }
        depositRuns[batch.id]?.task = task
        return task
    }

    /// Un refus mène au pavé, avec ce qui n'est pas gardé, sans message d'erreur. Le reste se dit, et se réessaie.
    private func stopped(_ batch: KernelKeepBatch, rest: [KernelIncoming], by error: any Error) {
        switch KernelDepositObstacle(error) {
        case .needsCode, .codeRequired:
            if askCode(KernelKeepBatch(items: rest, message: batch.message, isRetry: batch.isRetry, owner: batch.owner)) { return }
        case .vaultFull, .accountSessionExpired, .unanswered:
            break
        }
        let reason = KernelVaultModel.message(for: error)
        if let parcel = batch.message {
            announce(parcel, outcome: nil, reason: reason)
        } else {
            announce(batch.items, rest: rest, reason: reason)
        }
    }

    /// La fin d'un ajout attend qu'on puisse la lire.
    private func untilSeen() async {
        guard isAway() else { return }
        for await _ in center.publisher(for: UIApplication.didBecomeActiveNotification).map({ _ in () }).values { return }
    }

    func isDepositing(messageId: String) -> Bool {
        depositRuns.values.contains { $0.batch.message?.messageId == messageId && $0.owner == owner() }
    }

    /// Le compte sort, ou a changé : ses ajouts s'arrêtent sans un mot. Sous le compte encore là, la passerelle les oublie.
    @discardableResult
    func stopDeposits(where isConcerned: (DepositRun) -> Bool = { _ in true }) -> [Task<Void, Never>] {
        let stopping = depositRuns.filter { isConcerned($0.value) }
        return stopping.compactMap { id, run in
            depositRuns[id] = nil
            run.batch.message?.draft.discard()
            run.task?.cancel()
            return run.task
        }
    }
}
