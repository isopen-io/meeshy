import Foundation
import MeeshySDK

/// Ce qui a été ajouté sans code (#25158), vu du coffre ouvert.
extension KernelVaultModel {

    /// Une passe par ouverture. Le code exigé à chaque ajout, une garde n'envoie rien de plus : la passe attend qu'on ouvre le Kernel.
    func convertDeposits(forKeeping: Bool) {
        guard (status?.deposit?.unconverted ?? 0) > 0, !(forKeeping && asksCodeOnAdd) else { return }
        deposits.convert()
    }

    /// Ce code ouvre l'ajout sans code pour ces dossiers : il ne sera plus demandé pour y ajouter.
    func codeServesOnce(for folders: Set<String>) -> Bool {
        guard let deposit = status?.deposit, deposit.available, !deposit.requiresCode else { return false }
        return deposits.lacksAKey(for: folders, account: account())
    }

    /// Les ajouts illisibles qu'on peut retirer : ceux dont cet appareil, ou un autre, a pu juger.
    func removableDeposits(in category: KernelCategory) -> [KernelItemRow] {
        (unreadableDeposits[category] ?? []).filter {
            $0.wrappedDek != nil || $0.unreadable == true || deposits.canJudge(category.rawValue)
        }
    }

    /// Retire d'un geste les ajouts illisibles d'un dossier. Il se relit d'abord : une conversion a pu les changer de forme.
    func removeUnreadableDeposits(in category: KernelCategory) async {
        isWorking = true
        defer { isWorking = false }
        let startedAt = epoch
        await loadEntries(category)
        do {
            guard epoch == startedAt else { return }
            let token = try session()
            let rows = removableDeposits(in: category)
            for row in rows where row.wrappedDek != nil {
                try await service.deleteItem(itemId: row.id, session: token)
                guard epoch == startedAt else { return }
                withdraw([row.id], from: category)
            }
            let sealed = rows.filter { $0.wrappedDek == nil }
            try await deposits.discard(sealed, session: token)
            guard epoch == startedAt else { return }
            withdraw(Set(sealed.map(\.id)), from: category)
        } catch {
            if epoch == startedAt { handle(error) }
        }
        guard epoch == startedAt else { return }
        await loadEntries(category)
        await refresh()
    }
}
