import Foundation
import MeeshySDK

extension KernelVaultModel {
    /// Où ce compte garde, scellées, les parts déjà lues ou envoyées d'ici.
    func shelf() async -> KernelSealedParts.Shelf? {
        guard let parts, let account = sessionAccount else { return nil }
        return await parts.shelf(for: account)
    }

    func stream(of entry: KernelEntry) async throws -> KernelStreamedContent {
        guard !entry.isUnderWay else { return try await KernelUnderWayReading(model: self, entry: entry).stream() }
        return try await KernelEntryStreaming(model: self, entry: entry).open()
    }
}

/// Ce que l'iPhone garde suit ce que le Kernel tient encore.
@MainActor
struct KernelPartsUpkeep {
    let model: KernelVaultModel

    /// Avant même que la suppression parte : une réponse perdue ou une app quittée ne laisse rien ici.
    func forget(_ ids: some Collection<String> & Sendable) async {
        guard !ids.isEmpty, let parts = model.parts, let account = model.sessionAccount else { return }
        await parts.forget(ids, for: account)
    }

    /// Un dossier lu en entier : ce qui n'y est plus s'oublie, ce qui y est encore se garde, même après une suppression refusée.
    func follow(_ listed: Set<String>, before: Set<String>) async {
        await forget(before.subtracting(listed))
        guard let parts = model.parts, let account = model.sessionAccount else { return }
        await parts.recall(listed, for: account)
    }
}

/// Les vidéos lues à mesure en ce moment : leur clair s'efface avec les clés de leur dossier, sans attendre que l'écran s'en aille.
@MainActor
final class KernelOpenStreams {
    nonisolated deinit {}
    private struct Open {
        let category: KernelCategory
        weak var content: KernelStreamedContent?
    }
    private var open: [Open] = []
    /// Une vidéo se regarde : le réseau est à elle.
    var isBusy: Bool { open.contains { $0.content != nil } }

    func add(_ content: KernelStreamedContent, in category: KernelCategory) {
        open = open.filter { $0.content != nil } + [Open(category: category, content: content)]
    }

    /// `nil` : toutes.
    func close(_ category: KernelCategory? = nil) {
        for case let content? in open.filter({ category == nil || $0.category == category }).map(\.content) { Task { await content.close() } }
        open.removeAll { category == nil || $0.category == category }
    }
}

/// Une vidéo lue à mesure (#26933). Les clés se relisent à chaque part : le Kernel quitté, plus aucune ne s'ouvre.
@MainActor
struct KernelEntryStreaming {
    let model: KernelVaultModel
    let entry: KernelEntry

    func open() async throws -> KernelStreamedContent {
        let startedAt = model.epoch, entry = entry
        model.reunion?.spare([entry.id])
        guard KernelCrypto.partCount(plainSize: entry.manifest.plainSize) == entry.row.partCount else { throw KernelCrypto.Failure.malformed }
        let shelf = await model.shelf()
        try model.stillInside(since: startedAt)
        let content = KernelStreamedContent(plainSize: entry.manifest.plainSize, mimeType: entry.manifest.mimeType,
                                     isKept: { await shelf?.holds($0, of: entry.id) ?? false }, open: { [weak model] index in
            guard let model else { throw KernelLeftDuringOperation() }
            return try await KernelEntryStreaming(model: model, entry: entry).part(index, since: startedAt, on: shelf)
        })
        model.streams.add(content, in: entry.row.category)
        return content
    }

    func part(_ index: Int, since startedAt: Int, on shelf: KernelSealedParts.Shelf?) async throws -> Data {
        let plain = try await transfer(since: startedAt, on: shelf).openedPart(index, tries: 3)
        try model.stillInside(since: startedAt)
        return plain
    }

    private func transfer(since startedAt: Int, on shelf: KernelSealedParts.Shelf?) throws -> KernelItemTransfer {
        try model.stillInside(since: startedAt)
        // Une part déjà ici se lit sans la passerelle : une longue vidéo ne s'arrête pas parce que la session a vieilli.
        guard let token = model.heldSession else { throw KernelLeftDuringOperation() }
        let dek = try KernelCrypto.itemKey(of: entry.row, folderKey: try model.key(for: entry.row.category),
                                           depositKey: model.deposits.keys[entry.row.category.rawValue])
        return KernelItemTransfer(itemId: entry.id, partCount: entry.row.partCount, dek: dek, service: model.service, session: token, shelf: shelf)
    }
}
