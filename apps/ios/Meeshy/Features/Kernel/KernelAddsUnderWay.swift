import CryptoKit
import Foundation
import MeeshySDK
import os

/// Où lire, sur l'iPhone, un élément que la passerelle n'a pas encore : la mémoire, ou la file scellée.
nonisolated struct KernelAddSource: Sendable {
    let whole: @Sendable @concurrent () async throws -> Data
    let part: @Sendable @concurrent (Int) async throws -> Data

    static func memory(_ data: Data) -> KernelAddSource {
        KernelAddSource(whole: { data }, part: { index in
            Data(data.dropFirst(index * KernelCrypto.partPlainSize).prefix(KernelCrypto.partPlainSize))
        })
    }

    static func parts(_ count: Int, _ part: @escaping @Sendable @concurrent (Int) async throws -> Data) -> KernelAddSource {
        KernelAddSource(whole: {
            var content = Data()
            for index in 0..<count { content += try await part(index) }
            return content
        }, part: part)
    }
}

/// Un ajout en route : ce qu'on en montre, où le lire, et l'étape où il en est.
@MainActor
final class KernelAdd: ObservableObject, Identifiable {
    nonisolated deinit {}

    nonisolated enum Stage: Equatable, Sendable {
        case waiting
        case sealing(Double)
        case sending(Double)
        case kept
    }

    nonisolated let id: String
    let account: String
    let source: KernelAddSource
    fileprivate(set) var entry: KernelEntry
    /// Ce que son contenu dit de lui, quand personne ne l'a encore lu.
    fileprivate var manifest: (@MainActor () async -> KernelManifest)?
    @Published private(set) var stage = Stage.waiting

    init(entry: KernelEntry, account: String, source: KernelAddSource, manifest: (@MainActor () async -> KernelManifest)? = nil) {
        id = entry.id
        self.entry = entry
        self.account = account
        self.source = source
        self.manifest = manifest
    }

    var isKept: Bool { stage == .kept }

    /// Dans une même étape on n'avance que d'un centième au moins, et jamais en arrière ; gardé, on le reste.
    func move(to next: Stage) {
        switch (stage, next) {
        case (.kept, _): return
        case (.sending(let now), .sending(let then)), (.sealing(let now), .sealing(let then)):
            guard then >= 1 && now < 1 || then - now >= 0.01 else { return }
        case (.sending, .sealing): return
        default: if stage == next { return }
        }
        stage = next
    }
}

/// Les octets partis d'UN ajout, toutes parts confondues.
nonisolated final class KernelAddMeter: Sendable {
    private struct Count {
        var bytes: [String: Int64] = [:]
        var received = 0
        var told = -1
    }
    private let count = OSAllocatedUnfairLock(initialState: Count())
    private let total: Int
    private let tell: @Sendable (Double) -> Void

    init(total: Int, tell: @escaping @Sendable (Double) -> Void) {
        self.total = max(total, 1)
        self.tell = tell
    }

    /// Une part renvoyée reprend son compte à zéro.
    func sent(_ part: String, _ bytes: Int64) { change { $0.bytes[part] = bytes } }

    /// Les parts que la passerelle dit tenir, d'un essai précédent compris.
    func received(_ parts: Int) { change { $0.received = parts * KernelCrypto.partPlainSize } }

    private func change(_ act: @Sendable (inout Count) -> Void) {
        let percent = count.withLock { count -> Int? in
            act(&count)
            let bytes = max(Int(count.bytes.values.reduce(0, +)), count.received)
            let percent = min(100, bytes * 100 / total)
            guard percent > count.told else { return nil }
            count.told = percent
            return percent
        }
        if let percent { tell(Double(percent) / 100) }
    }
}

/// **Ce qui entre au Kernel s'y voit et s'y ouvre tout de suite** (#26945) : pendant qu'il se chiffre, puis pendant qu'il part. En mémoire
/// seulement. Un ajout s'en va d'ici dès que sa ligne de la passerelle le remplace, ou quand il s'arrête.
@MainActor
final class KernelAddsUnderWay: ObservableObject {
    nonisolated deinit {}
    static let shared = KernelAddsUnderWay()

    @Published private(set) var adds: [KernelAdd] = []
    /// Gardés, et encore montrés d'ici : l'écran du Kernel doit relire leurs dossiers.
    @Published private(set) var kept: Set<String> = []
    /// Les écrans du Kernel ouverts ; sans eux, ce qui est gardé n'a personne à qui se montrer.
    private var screens = 0

    // MARK: - Entrer, sortir

    func begin(_ items: [KernelIncoming], for account: String?) {
        guard let account else { return }
        put(items.map { item in
            let shown = KernelManifest(name: item.name, mimeType: item.mimeType, plainSize: item.data.count, width: item.width, height: item.height,
                                       durationMs: item.durationMs, thumbnail: item.thumbnail, source: item.source)
            return KernelAdd(entry: Self.entry(item.clientItemId, item.category, shown), account: account, source: .memory(item.data),
                             manifest: { await item.manifest() })
        })
    }

    /// Ce que la file garde scellé, ouvert avec le Kernel.
    func begin(_ item: KernelQueuedItem, manifest: KernelManifest, for account: String, source: KernelAddSource) {
        put([KernelAdd(entry: Self.entry(item.clientItemId, item.category, manifest), account: account, source: source)])
    }

    /// Gardé : il reste montré, sans plus rien dire de son chemin, jusqu'à ce que sa ligne le remplace.
    func settle(_ id: String) {
        guard let add = add(id) else { return }
        guard screens > 0 else { return withdraw([id]) }
        add.move(to: .kept)
        kept.insert(id)
    }

    func withdraw(_ ids: some Collection<String>) {
        guard adds.contains(where: { ids.contains($0.id) }) else { return }
        adds.removeAll { ids.contains($0.id) }
        kept.subtract(ids)
        ids.forEach(KernelThumbnailCache.shared.remove)
    }

    /// Leurs lignes sont là : elles seules les montrent désormais.
    func areListed(_ ids: [String]) {
        guard !kept.isEmpty else { return }
        withdraw(kept.intersection(ids))
    }

    /// Un dossier se referme : ni le clair de ce qu'il garde, ni une vignette, ne lui survivent.
    func close(_ category: KernelCategory) {
        let mine = adds.filter { $0.entry.row.category == category }.map(\.id)
        withdraw(kept.intersection(mine))
        mine.forEach(KernelThumbnailCache.shared.remove)
    }

    /// Ce lot ne part plus ; ce qui en est gardé reste.
    func stop(_ ids: some Collection<String>) { withdraw(ids.filter { !kept.contains($0) }) }

    /// L'écran du Kernel s'est refermé sur ses clés : le clair de ce qui est déjà gardé ne reste pas en mémoire.
    func lock() { withdraw(kept) }

    /// Un autre compte est là : ceux d'avant n'ont plus rien à faire ici.
    func keepOnly(_ account: String?) { withdraw(adds.filter { $0.account != account }.map(\.id)) }

    private func put(_ fresh: [KernelAdd]) {
        let ids = Set(fresh.map(\.id))
        kept.subtract(ids)
        adds = adds.filter { !ids.contains($0.id) } + fresh
    }

    // MARK: - L'écran

    func screenCame() { screens += 1 }

    func screenLeft() {
        screens = max(0, screens - 1)
        if screens == 0 { withdraw(kept) }
    }

    func add(_ id: String) -> KernelAdd? { adds.first { $0.id == id } }

    /// Ce qu'un dossier ouvert montre en plus de ses lignes. Déjà servi par la passerelle, un ajout ne se montre pas deux fois.
    func entries(in category: KernelCategory, of model: KernelVaultModel) -> [KernelEntry] {
        guard !adds.isEmpty, model.isReadable(category), let account = model.sessionAccount else { return [] }
        let mine = adds.filter { $0.account == account && $0.entry.row.category == category }
        guard !mine.isEmpty else { return [] }
        let listed = Set((model.entries[category] ?? []).map(\.row.clientItemId))
        return mine.filter { !listed.contains($0.id) }.map(\.entry)
    }

    /// Une tuile paraît sans vignette : son contenu la donne, hors du fil principal.
    func complete(_ id: String) async {
        guard let add = add(id), add.entry.manifest.thumbnail == nil, let read = add.manifest else { return }
        add.manifest = nil
        let manifest = await read()
        guard adds.contains(where: { $0 === add }) else { return }
        objectWillChange.send()
        add.entry = Self.entry(id, add.entry.row.category, manifest, at: add.entry.row.createdAt)
    }

    /// Tout est arrivé : la liste de la passerelle prend le relais, en une lecture pour le lot.
    func handOver(to model: KernelVaultModel) async {
        // Gardé dans un dossier refermé entre-temps : aucune liste ne le remplacera, et son clair ne l'attend pas.
        withdraw(adds.filter { $0.isKept && !model.isReadable($0.entry.row.category) }.map(\.id))
        let mine = adds.filter { $0.account == model.sessionAccount }
        let done = mine.filter(\.isKept)
        guard !done.isEmpty, done.count == mine.count else { return }
        let missing = done.filter { add in !Self.lists(add, model) }
        let folders = Set(missing.map(\.entry.row.category))
        // La première page fait déjà partir l'ajout, donc annule la tâche de l'écran qui attend ici : la lecture ne la suit pas (#26552).
        if !folders.isEmpty { await Task { await model.relist(folders) }.value }
        withdraw(done.filter { Self.lists($0, model) }.map(\.id))
    }

    private static func lists(_ add: KernelAdd, _ model: KernelVaultModel) -> Bool {
        model.entries[add.entry.row.category]?.contains { $0.row.clientItemId == add.id } ?? false
    }

    private static func entry(_ id: String, _ category: KernelCategory, _ manifest: KernelManifest, at date: Date = Date()) -> KernelEntry {
        KernelEntry(id: id, row: KernelItemRow(id: id, clientItemId: id, category: category, cipherSize: KernelCrypto.cipherSize(plainSize: manifest.plainSize),
                                               partCount: KernelCrypto.partCount(plainSize: manifest.plainSize), encryptedManifest: "", wrappedDek: "",
                                               createdAt: date), manifest: manifest, isUnderWay: true)
    }

    // MARK: - Avancer

    func move(_ id: String, to stage: KernelAdd.Stage) { add(id)?.move(to: stage) }

    /// Suit chaque octet que `send` fait partir pour cet ajout.
    func following<T: Sendable>(_ id: String, plainSize: Int, _ send: (KernelAddMeter) async throws -> T) async rethrows -> T {
        move(id, to: .sending(0))
        let meter = KernelAddMeter(total: KernelCrypto.cipherSize(plainSize: plainSize)) { [weak self] fraction in
            Task { @MainActor in self?.move(id, to: .sending(fraction)) }
        }
        return try await KernelPartProgress.$report.withValue({ meter.sent($0, $1) }) { try await send(meter) }
    }
}

/// Ouvrir un ajout en route. Gardé entre-temps, il se lit sous la ligne qui l'a remplacé.
@MainActor
struct KernelUnderWayReading {
    let model: KernelVaultModel
    let entry: KernelEntry
    var adds = KernelAddsUnderWay.shared

    private var held: KernelAdd? { adds.add(entry.id).flatMap { $0.account == model.sessionAccount ? $0 : nil } }
    private var listed: KernelEntry? { model.entries[entry.row.category]?.first { $0.row.clientItemId == entry.id && !$0.isUnderWay } }

    /// La ligne qui l'a remplacé ; une copie locale peut s'effacer juste avant que la liste ne la montre.
    private func served() async throws -> KernelEntry {
        if let listed { return listed }
        await model.loadEntries(entry.row.category)
        guard let listed else { throw KernelServiceError.itemNotFound }
        return listed
    }

    private func servedPart(_ index: Int, since startedAt: Int) async throws -> Data {
        let row = try await served()
        return try await KernelEntryStreaming(model: model, entry: row).part(index, since: startedAt, on: await model.shelf())
    }

    func content(progress: @escaping @MainActor (Double) -> Void) async throws -> Data {
        let startedAt = model.epoch
        _ = try model.key(for: entry.row.category)
        let whole = try? await held?.source.whole()
        try model.stillInside(since: startedAt)
        if let whole {
            progress(1)
            return whole
        }
        return try await model.content(of: try await served(), progress: progress)
    }

    func stream() async throws -> KernelStreamedContent {
        _ = try model.key(for: entry.row.category)
        guard let held else { return try await model.stream(of: try await served()) }
        let source = held.source, startedAt = model.epoch, entry = entry
        let content = KernelStreamedContent(plainSize: entry.manifest.plainSize, mimeType: entry.manifest.mimeType, isKept: { _ in true }) { [weak model] index in
            guard let model, await model.epoch == startedAt else { throw KernelLeftDuringOperation() }
            if let part = try? await source.part(index) { return part }
            return try await KernelUnderWayReading(model: model, entry: entry).servedPart(index, since: startedAt)
        }
        model.streams.add(content, in: entry.row.category)
        return content
    }
}
