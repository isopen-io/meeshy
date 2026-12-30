import CryptoKit
import Foundation
import MeeshySDK

/// Un élément scellé qui attend de partir (#22949) : ce que la passerelle recevra, et rien d'autre. Sa DEK est enveloppée par la clé de
/// son dossier, que seul le code rend : sans lui, ce fichier ne dit ni son nom ni son contenu.
nonisolated struct KernelQueuedItem: Codable, Equatable, Identifiable, Sendable {
    let clientItemId: String
    let category: KernelCategory
    let encryptedManifest: String
    let wrappedDek: String
    let cipherSize: Int
    let partCount: Int
    let queuedAt: Date

    var id: String { clientItemId }
}

/// Les parts que la passerelle tient déjà, retenues d'un essai à l'autre : une grande vidéo coupée repart de là où elle en était.
nonisolated struct KernelSentParts: Sendable {
    let already: @MainActor @Sendable (_ itemId: String) async -> Int
    let note: @MainActor @Sendable (_ itemId: String, _ sent: Int) async -> Void

    static let forgotten = KernelSentParts(already: { _ in 0 }, note: { _, _ in })
}

/// **La file des ajouts au Kernel** (#22949). Un ajout se scelle ici AVANT de partir : l'app quittée ou tuée, il reprend à la prochaine
/// ouverture du Kernel (`KernelQueueRunner`). Rien n'y est en clair, et aucune clé n'y est lisible.
///
/// Un dossier par compte, un par élément. Il paraît d'un coup : une écriture coupée ne laisse pas de moitié d'élément.
actor KernelKeepQueue {
    static let shared = KernelKeepQueue(root: URL.applicationSupportDirectory.appending(path: "KernelQueue", directoryHint: .isDirectory))
    /// Ce qu'on laisse toujours de libre sur le téléphone.
    static let sparedBytes = 500_000_000

    private struct Progress: Codable {
        let itemId: String
        let sent: Int
    }

    enum Failure: Error { case noRoom }

    private let root: URL
    private let room: @Sendable (URL) -> Int
    private let files = FileManager.default
    /// Une déconnexion pendant qu'un lot se scelle : le reste du lot ne s'écrit plus.
    private var erasures = 0

    init(root: URL, room: @escaping @Sendable (URL) -> Int = KernelKeepQueue.roomLeft) {
        self.root = root
        self.room = room
    }

    // MARK: - Ranger

    /// Scelle ce lot. Un élément qui n'y tient pas (plus de place, téléphone verrouillé) se garde quand même, depuis la mémoire.
    /// `wrapped` : la DEK de chacun, déjà enveloppée ; la clé du dossier n'entre pas ici. L'app quittée n'arrête pas ce geste, qui est ce
    /// qui sauve le lot.
    func hold(_ items: [KernelIncoming], wrapped: [String: String], for account: String) async {
        let startedAt = erasures
        for incoming in items {
            guard let wrappedDek = wrapped[incoming.clientItemId], !files.fileExists(atPath: place(incoming.clientItemId, account).path),
                  let identified = try? await incoming.identified() else { continue }
            let manifest = await identified.manifest()
            guard let sealed = try? KernelCrypto.sealManifest(manifest, dek: incoming.itemKey) else { continue }
            guard erasures == startedAt else { return }
            let size = incoming.data.count
            let item = KernelQueuedItem(clientItemId: incoming.clientItemId, category: incoming.category, encryptedManifest: sealed, wrappedDek: wrappedDek,
                                        cipherSize: KernelCrypto.cipherSize(plainSize: size), partCount: KernelCrypto.partCount(plainSize: size), queuedAt: Date())
            try? store(item, data: incoming.data, dek: incoming.itemKey, for: account)
        }
    }

    func store(_ item: KernelQueuedItem, data: Data, dek: SymmetricKey, for account: String) throws {
        let draft = folder(of: account).appending(path: ".\(item.id)", directoryHint: .isDirectory)
        try? files.removeItem(at: draft)
        do {
            try files.createDirectory(at: draft, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.complete])
            try leaveOutOfBackups()
            guard room(root) > item.cipherSize + Self.sparedBytes else { throw Failure.noRoom }
            for part in 0..<item.partCount {
                try autoreleasepool { try write(try KernelCrypto.sealPart(data, part: part, dek: dek), to: Self.part(part, in: draft)) }
            }
            try write(try JSONEncoder().encode(item), to: Self.journal(in: draft))
            try files.moveItem(at: draft, to: place(item.id, account))
        } catch {
            try? files.removeItem(at: draft)
            throw error
        }
    }

    // MARK: - Lire

    /// Dans l'ordre où ils sont arrivés. Un reste d'écriture coupée s'efface au passage.
    func items(for account: String) -> [KernelQueuedItem] {
        let held = (try? files.contentsOfDirectory(at: folder(of: account), includingPropertiesForKeys: nil)) ?? []
        for draft in held where draft.lastPathComponent.hasPrefix(".") { try? files.removeItem(at: draft) }
        return held.compactMap { try? JSONDecoder().decode(KernelQueuedItem.self, from: Data(contentsOf: Self.journal(in: $0))) }
            .sorted { $0.queuedAt < $1.queuedAt }
    }

    func part(_ index: Int, of clientItemId: String, for account: String) throws -> Data {
        try Data(contentsOf: Self.part(index, in: place(clientItemId, account)), options: .uncached)
    }

    // MARK: - Où en est l'envoi

    nonisolated func sentParts(of clientItemId: String, for account: String) -> KernelSentParts {
        KernelSentParts(already: { await self.sent(of: clientItemId, as: $0, for: account) },
                        note: { await self.note($1, of: clientItemId, as: $0, for: account) })
    }

    /// Zéro quand la passerelle a oublié l'élément commencé et en a fait un autre.
    private func sent(of clientItemId: String, as itemId: String, for account: String) -> Int {
        guard let json = try? Data(contentsOf: Self.progress(in: place(clientItemId, account))),
              let progress = try? JSONDecoder().decode(Progress.self, from: json), progress.itemId == itemId else { return 0 }
        return progress.sent
    }

    private func note(_ sent: Int, of clientItemId: String, as itemId: String, for account: String) {
        guard let json = try? JSONEncoder().encode(Progress(itemId: itemId, sent: sent)) else { return }
        try? write(json, to: Self.progress(in: place(clientItemId, account)))
    }

    // MARK: - Oublier

    func forget(_ clientItemId: String, for account: String) { try? files.removeItem(at: place(clientItemId, account)) }

    /// Le compte se déconnecte, ou son Kernel est détruit.
    func erase(_ account: String) {
        erasures += 1
        try? files.removeItem(at: folder(of: account))
    }

    // MARK: - Les fichiers

    private func folder(of account: String) -> URL {
        let name = SHA256.hash(data: Data(account.utf8)).map { String(format: "%02x", $0) }.joined()
        return root.appending(path: name, directoryHint: .isDirectory)
    }

    private func place(_ clientItemId: String, _ account: String) -> URL {
        folder(of: account).appending(path: clientItemId, directoryHint: .isDirectory)
    }

    private static func part(_ index: Int, in folder: URL) -> URL { folder.appending(path: "\(index).part") }
    private static func journal(in folder: URL) -> URL { folder.appending(path: "item.json") }
    private static func progress(in folder: URL) -> URL { folder.appending(path: "sent.json") }

    private func write(_ bytes: Data, to file: URL) throws { try bytes.write(to: file, options: [.atomic, .completeFileProtection]) }

    private func leaveOutOfBackups() throws {
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var root = root
        try root.setResourceValues(values)
    }

    static let roomLeft: @Sendable (URL) -> Int = { url in
        let values = try? url.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        return Int(clamping: values?.volumeAvailableCapacityForImportantUsage ?? .max)
    }
}
