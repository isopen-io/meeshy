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

    /// `true` : rien à montrer, le lot part sans code. `false` : le pavé doit s'ouvrir.
    func takes(_ batch: KernelKeepBatch) async -> Bool {
        guard owner() == batch.owner else { return refuse(batch) }
        let decision = await depositor.decide(batch)
        guard owner() == batch.owner else { return refuse(batch) }
        guard case .deposit(let pin) = decision, let asking = batch.owner else { return false }
        deposit(batch, under: pin, for: asking)
        return true
    }

    /// Le compte a changé depuis le geste : ce lot n'est à personne ici, et rien ne s'en dit.
    private func refuse(_ batch: KernelKeepBatch) -> Bool {
        batch.message?.draft.discard()
        return true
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
                    ending = { $0.stopped(batch, refused: [], rest: [], by: error) }
                }
            } else {
                let end = await depositor.deposit(batch.items, under: pin, for: account) { self?.released($0) }
                var rest = Array(batch.items.dropFirst(end.kept + end.refused.count))
                if !rest.isEmpty { rest[0].mayBeKept = end.isUnsure }
                let left = rest, refused = await depositor.withdraw(end.refused, for: account)
                ending = { keeper in
                    guard let error = end.error else { return keeper.announce(batch.items, refused: refused, rest: [], reason: "") }
                    keeper.stopped(batch, refused: refused, rest: left, by: error)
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
    private func stopped(_ batch: KernelKeepBatch, refused: [KernelIncoming], rest: [KernelIncoming], by error: any Error) {
        switch KernelDepositObstacle(error) {
        case .needsCode, .codeRequired:
            if askCode(KernelKeepBatch(items: rest, message: batch.message, isRetry: batch.isRetry, owner: batch.owner)) { return say(refused: refused) }
        case .vaultFull, .accountSessionExpired, .unanswered:
            break
        }
        let reason = KernelVaultModel.message(for: error)
        if let parcel = batch.message {
            announce(parcel, outcome: nil, reason: reason)
        } else {
            announce(batch.items, refused: refused, rest: rest, reason: reason)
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
