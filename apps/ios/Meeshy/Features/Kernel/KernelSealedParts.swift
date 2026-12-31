import CryptoKit
import Foundation

/// **Ce que le Kernel a déjà lu ou envoyé d'ici reste sur l'iPhone, SCELLÉ** (#26933) : les octets mêmes que la passerelle tient,
/// jamais un clair ni une clé. Sans le code, que la passerelle vérifie, ces fichiers ne disent rien. Rouvrir une vidéo ne la
/// retélécharge plus.
///
/// Un dossier par compte, un par élément, sous des noms hachés, protégés dès que le téléphone se verrouille. Tout le Kernel y tient
/// (#26945) : iOS n'y touche pas, aucune sauvegarde ne l'emporte, et seule la place libre de l'iPhone le borne ; ce qui n'a pas servi
/// depuis le plus longtemps s'en va alors. Rien ici ne fait foi : une part absente ou abîmée se relit à la passerelle.
actor KernelSealedParts {
    static let shared = KernelSealedParts(root: URL.applicationSupportDirectory.appending(path: "KernelParts", directoryHint: .isDirectory),
                                          former: URL.cachesDirectory.appending(path: "KernelParts", directoryHint: .isDirectory))

    /// Le rayon d'un compte, pris à un instant : effacé depuis, il ne reçoit plus rien.
    nonisolated struct Shelf: Sendable {
        fileprivate let store: KernelSealedParts
        fileprivate let folder: String
        fileprivate let erasure: Int

        func part(_ index: Int, of itemId: String) async -> Data? { await store.part(index, of: itemId, on: self) }
        func holds(_ index: Int, of itemId: String) async -> Bool { await store.holds(index, of: itemId, on: self) }
        /// `whole` : ce que pèse l'élément entier. Plus lourd que tout le rayon, il n'y entre pas : il chasserait les autres pour rien.
        /// `evicting: false` : sans place libre, elle n'entre pas plutôt que d'en chasser une autre. `false` : elle n'est pas gardée.
        @discardableResult
        func keep(_ sealed: Data, as index: Int, of itemId: String, whole: Int = 0, evicting: Bool = true) async -> Bool {
            await store.keep(sealed, as: index, of: itemId, whole: whole, evicting: evicting, on: self)
        }
        /// De la place pour autant d'octets, sans rien chasser ?
        func hasRoom(for bytes: Int) async -> Bool { await store.hasRoom(for: bytes) }
        func discard(_ index: Int, of itemId: String) async { await store.discard(index, of: itemId, on: self) }
    }

    private let root: URL
    /// Où ces parts vivaient avant : iOS pouvait les y effacer. Elles déménagent au premier usage.
    private var former: URL?
    private var isOutOfBackups = false
    private let budget: Int
    private let room: @Sendable (URL) -> Int
    private let files = FileManager.default
    private var erasures: [String: Int] = [:]
    /// Supprimés du Kernel : une lecture encore en vol n'en ramène rien.
    private var forgotten: Set<String> = []
    /// Le poids de chaque élément, par `compte/élément` ; `nil` : le disque n'a pas encore été lu.
    private var weights: [String: Int]?

    init(root: URL, former: URL? = nil, budget: Int = .max, room: @escaping @Sendable (URL) -> Int = KernelKeepQueue.roomLeft) {
        self.root = root
        self.former = former
        self.budget = budget
        self.room = room
    }

    func shelf(for account: String) -> Shelf {
        moveIn()
        let folder = Self.name(of: account), erasure = erasures[folder, default: 0]
        // Compté dès maintenant : un compte retiré avant sa première part gardée est un effacement aussi.
        erasures[folder] = erasure
        return Shelf(store: self, folder: folder, erasure: erasure)
    }

    // MARK: - Oublier

    func forget(_ itemIds: some Sequence<String> & Sendable, for account: String) {
        moveIn()
        let folder = Self.name(of: account)
        for itemId in itemIds {
            let item = "\(folder)/\(Self.name(of: itemId))"
            forgotten.insert(item)
            remove(item)
        }
    }

    /// La passerelle les montre encore : leur suppression n'a pas abouti, ils se gardent de nouveau.
    func recall(_ itemIds: some Sequence<String> & Sendable, for account: String) {
        let folder = Self.name(of: account)
        forgotten.subtract(itemIds.map { "\(folder)/\(Self.name(of: $0))" })
    }

    /// Le compte se déconnecte, ou son Kernel est détruit.
    func erase(_ account: String) {
        moveIn()
        erase(folder: Self.name(of: account))
    }

    func keepOnly(_ accounts: Set<String>) {
        moveIn()
        let held = (try? files.contentsOfDirectory(atPath: root.path)) ?? []
        Set(held).union(erasures.keys).subtracting(accounts.map(Self.name(of:))).forEach(erase(folder:))
    }

    private func erase(folder: String) {
        erasures[folder, default: 0] += 1
        try? files.removeItem(at: root.appending(path: folder, directoryHint: .isDirectory))
        weights = weights?.filter { !$0.key.hasPrefix(folder + "/") }
    }

    // MARK: - Un rayon

    private func part(_ index: Int, of itemId: String, on shelf: Shelf) -> Data? {
        guard isCurrent(shelf), let sealed = try? Data(contentsOf: file(index, of: itemId, on: shelf), options: .uncached) else { return nil }
        try? files.setAttributes([.modificationDate: Date()], ofItemAtPath: place(Self.item(itemId, on: shelf)).path)
        return sealed
    }

    private func holds(_ index: Int, of itemId: String, on shelf: Shelf) -> Bool {
        isCurrent(shelf) && files.fileExists(atPath: file(index, of: itemId, on: shelf).path)
    }

    private func keep(_ sealed: Data, as index: Int, of itemId: String, whole: Int, evicting: Bool, on shelf: Shelf) -> Bool {
        let item = Self.item(itemId, on: shelf), file = file(index, of: itemId, on: shelf)
        guard isCurrent(shelf), whole <= budget, !forgotten.contains(item),
              evicting ? makeRoom(for: sealed.count, sparing: item) : hasRoom(for: sealed.count) else { return false }
        let before = Self.size(of: file)
        do {
            try files.createDirectory(at: place(item), withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.complete])
            try leaveOutOfBackups()
            try sealed.write(to: file, options: [.atomic, .completeFileProtection])
            weights?[item, default: 0] += sealed.count - before
            return true
        } catch {
            KernelSignpost.log.info("kernel part not kept: \(error.localizedDescription, privacy: .public)")
            return false
        }
    }

    private func discard(_ index: Int, of itemId: String, on shelf: Shelf) {
        guard isCurrent(shelf) else { return }
        let file = file(index, of: itemId, on: shelf), size = Self.size(of: file)
        guard (try? files.removeItem(at: file)) != nil else { return }
        weights?[Self.item(itemId, on: shelf), default: 0] -= size
    }

    private func isCurrent(_ shelf: Shelf) -> Bool { erasures[shelf.folder, default: 0] == shelf.erasure }

    // MARK: - L'endroit

    /// Un déménagement impossible n'emporte rien : ce qui restait à l'ancienne adresse s'efface, et se relira.
    private func moveIn() {
        guard let former else { return }
        self.former = nil
        guard files.fileExists(atPath: former.path) else { return }
        if !files.fileExists(atPath: root.path) {
            try? files.createDirectory(at: root.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? files.moveItem(at: former, to: root)
            // Plutôt les relire que les laisser partir dans une sauvegarde.
            if files.fileExists(atPath: root.path), (try? leaveOutOfBackups()) == nil { try? files.removeItem(at: root) }
        }
        try? files.removeItem(at: former)
    }

    private func leaveOutOfBackups() throws {
        guard !isOutOfBackups else { return }
        var values = URLResourceValues(), root = root
        values.isExcludedFromBackup = true
        try root.setResourceValues(values)
        isOutOfBackups = true
    }

    // MARK: - La place

    private func hasRoom(for bytes: Int) -> Bool {
        let known = weights ?? weighed()
        weights = known
        return known.values.reduce(0, +) <= budget - bytes && room(root) - bytes > KernelKeepQueue.sparedBytes
    }

    /// Les plus anciens s'en vont d'abord, jamais l'élément qu'on range. `false` : même seul il ne tient pas, et rien n'est parti.
    private func makeRoom(for bytes: Int, sparing item: String) -> Bool {
        let known = weights ?? weighed()
        weights = known
        let others = known.filter { $0.key != item }
        let used = known.values.reduce(0, +), free = room(root)
        var freed = 0
        func fits(freeing freed: Int) -> Bool {
            used - freed <= budget - bytes && free > KernelKeepQueue.sparedBytes + bytes - freed
        }
        guard !fits(freeing: 0) else { return true }
        guard fits(freeing: others.values.reduce(0, +)) else { return false }
        for (old, _) in others.keys.map({ ($0, lastUse(of: $0)) }).sorted(by: { $0.1 < $1.1 }) {
            freed += known[old] ?? 0
            remove(old)
            if fits(freeing: freed) { return true }
        }
        return false
    }

    private func weighed() -> [String: Int] {
        var weights: [String: Int] = [:]
        for folder in (try? files.contentsOfDirectory(atPath: root.path)) ?? [] {
            for name in (try? files.contentsOfDirectory(atPath: root.appending(path: folder).path)) ?? [] {
                let parts = (try? files.contentsOfDirectory(at: place("\(folder)/\(name)"), includingPropertiesForKeys: [.fileSizeKey])) ?? []
                weights["\(folder)/\(name)"] = parts.reduce(0) { $0 + Self.size(of: $1) }
            }
        }
        return weights
    }

    private func lastUse(of item: String) -> Date {
        (try? files.attributesOfItem(atPath: place(item).path)[.modificationDate] as? Date) ?? .distantPast
    }

    private func remove(_ item: String) {
        try? files.removeItem(at: place(item))
        weights?[item] = nil
    }

    // MARK: - Les fichiers

    private static func name(of id: String) -> String { SHA256.hash(data: Data(id.utf8)).map { String(format: "%02x", $0) }.joined() }
    private static func item(_ itemId: String, on shelf: Shelf) -> String { "\(shelf.folder)/\(name(of: itemId))" }
    private static func size(of file: URL) -> Int {
        ((try? FileManager.default.attributesOfItem(atPath: file.path))?[.size] as? NSNumber)?.intValue ?? 0
    }

    private func place(_ item: String) -> URL { root.appending(path: item, directoryHint: .isDirectory) }
    private func file(_ index: Int, of itemId: String, on shelf: Shelf) -> URL {
        place(Self.item(itemId, on: shelf)).appending(path: "\(index).part")
    }
}
