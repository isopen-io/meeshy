import Foundation
import MeeshySDK

/// Ce qui a été ajouté sans code (#25158), vu du coffre ouvert.
extension KernelVaultModel {

    /// Une passe par ouverture. Le code exigé à chaque ajout, une garde n'envoie rien de plus : la passe attend qu'on ouvre le Kernel.
    func convertDeposits(forKeeping: Bool) {
        guard (status?.deposit?.unconverted ?? 0) > 0, !(forKeeping && asksCodeOnAdd) else { return }
        deposits.convert()
    }

    /// Les ajouts illisibles qu'on peut retirer : ceux dont cet appareil, ou un autre, a pu juger.
    func removableDeposits(in category: KernelCategory) -> [KernelItemRow] {
        (unreadableDeposits[category] ?? []).filter {
            $0.wrappedDek != nil || $0.unreadable == true || deposits.canJudge(category.rawValue)
        }
    }

    /// La clé d'ajout d'un dossier vient d'être prouvée : ce qu'elle ouvre n'est plus illisible.
    func depositKeyProved(for folder: String) {
        if folder == KernelKept.folder, shelfMissesItsKey { Task { await readShelf(fromStart: true) } }
        guard let category = KernelCategory(rawValue: folder), unreadableDeposits[category]?.isEmpty == false else { return }
        Task { await loadEntries(category) }
    }

    /// Ce que les clés tenues À CET INSTANT n'ouvrent toujours pas.
    private func stillUnreadable(_ rows: [KernelItemRow], in category: KernelCategory,
                                 since startedAt: Int) async throws -> [KernelItemRow] {
        let page = try await KernelOpenedPage.opening(rows, categoryKey: key(for: category), depositKey: deposits.keys[category.rawValue])
        try stillInside(since: startedAt)
        return page.unreadable
    }

    /// Retire d'un geste les ajouts illisibles d'un dossier. Il se relit d'abord : une conversion a pu les changer de forme. Sans
    /// cette relecture rien ne s'efface, et chaque ligne est rejugée juste avant de partir.
    func removeUnreadableDeposits(in category: KernelCategory) async {
        isWorking = true
        defer { isWorking = false }
        let startedAt = epoch
        guard await loadEntries(category), epoch == startedAt else { return }
        do {
            let token = try session()
            let rows = removableDeposits(in: category)
            for row in rows where row.wrappedDek != nil {
                guard try await !stillUnreadable([row], in: category, since: startedAt).isEmpty else { continue }
                await KernelPartsUpkeep(model: self).forget([row.id])
                try await service.deleteItem(itemId: row.id, session: token)
                guard epoch == startedAt else { return }
                withdraw([row.id], from: category)
            }
            for batch in KernelDepositRing.batches(rows.filter { $0.wrappedDek == nil }) {
                let unreadable = try await stillUnreadable(batch, in: category, since: startedAt)
                await KernelPartsUpkeep(model: self).forget(unreadable.map(\.id))
                try await deposits.discard(unreadable, session: token)
                guard epoch == startedAt else { return }
                withdraw(Set(unreadable.map(\.id)), from: category)
            }
        } catch {
            if epoch == startedAt { handle(error) }
        }
        guard epoch == startedAt else { return }
        await loadEntries(category)
        await refresh()
    }
}
