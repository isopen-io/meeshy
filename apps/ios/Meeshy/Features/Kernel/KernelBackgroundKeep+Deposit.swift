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

    /// `true` : rien à montrer, le lot part sans code, ou n'est pas au compte de l'app. `false` : le pavé doit s'ouvrir.
    func takes(_ batch: KernelKeepBatch) async -> Bool {
        guard isOurs(batch) else { return true }
        let decision = await depositor.decide(batch)
        guard isOurs(batch) else { return true }
        guard case .deposit(let pin) = decision, let account = batch.owner else { return false }
        deposit(batch, under: pin, for: account)
        return true
    }

    /// Le compte a changé depuis le geste : ce lot n'est à personne ici, il s'oublie sans un mot.
    private func isOurs(_ batch: KernelKeepBatch) -> Bool {
        guard owner() != batch.owner else { return true }
        batch.message?.draft.discard()
        return false
    }

    @discardableResult
    func deposit(_ batch: KernelKeepBatch, under pin: KernelDepositPin, for account: String) -> Task<Void, Never> {
        depositRuns[batch.id] = DepositRun(batch: batch, owner: account)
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
                let end = await depositor.deposit(batch.items, under: pin, for: account)
                var rest = Array(batch.items.dropFirst(end.kept))
                if !rest.isEmpty { rest[0].mayBeKept = end.isUnsure }
                ending = { keeper in
                    guard let error = end.error else { return keeper.announce(batch.items, rest: [], reason: "") }
                    keeper.stopped(batch, rest: rest, by: error)
                }
            }
            lease.end()
            await self?.untilSeen()
            guard let self, let run = depositRuns.removeValue(forKey: batch.id), owner() == run.owner else { return }
            ending(self)
        }
        depositRuns[batch.id]?.task = task
        return task
    }

    /// Un refus mène au pavé, avec ce qui n'est pas gardé, sans message d'erreur. Le reste se dit, et se réessaie.
    private func stopped(_ batch: KernelKeepBatch, rest: [KernelIncoming], by error: any Error) {
        switch KernelDepositObstacle(error) {
        case .needsCode, .codeRequired:
            if askCode(KernelKeepBatch(items: rest, owner: batch.owner, message: batch.message, isRetry: batch.isRetry)) { return }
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
