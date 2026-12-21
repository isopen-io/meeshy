import Foundation
import Combine
import MeeshySDK

/// **Le registre UNIQUE de ce que l'utilisateur vient d'employer** (#23181) :
/// images et vidéos envoyées, stickers, émojis, sons, conversations ouvertes,
/// posts et réels vus, likés, publiés — pour qu'un écran les resserve sans
/// réseau. Rien ne l'affiche encore : il retient, il borne, il rend.
@MainActor
protocol RecentUsageLedgerProviding: AnyObject {
    func record(_ entry: RecentUsageEntry)
    func forget(_ kind: RecentUsageKind, id: String)
    func latest(_ kind: RecentUsageKind, limit: Int) -> [RecentUsageEntry]
}

extension RecentUsageLedgerProviding {
    func record(_ entries: [RecentUsageEntry]) {
        entries.forEach { record($0) }
    }

    func record(_ kind: RecentUsageKind, id: String, thumbnailURL: String? = nil, title: String? = nil) {
        record(RecentUsageEntry(kind: kind, id: id, thumbnailURL: thumbnailURL, title: title))
    }

    /// Un like pose le post en tête ; le retirer le sort des récents likés.
    func noteLike(postId: String, liked: Bool) {
        liked ? record(.liked, id: postId) : forget(.liked, id: postId)
    }
}

/// Un fichier JSON par compte sous Application Support, relu à l'adoption du
/// compte (quelques dizaines de Ko au plus) et réécrit HORS du MainActor sur
/// une file série : l'ordre des écritures est celui des appels. La déconnexion
/// efface le dossier entier, tous comptes confondus, comme `ComposerRecentsUsage`.
@MainActor
final class RecentUsageLedger: RecentUsageLedgerProviding {

    static let shared = RecentUsageLedger()

    /// Sous le harnais de test, un dossier JETABLE : une suite qui construit un
    /// écrivain sans registre injecté n'écrit pas dans les récents de l'app hôte.
    nonisolated static var defaultDirectory: URL {
        let underTest = AppDatabase.runsUnderTestHarness(environment: ProcessInfo.processInfo.environment)
        let base = underTest ? nil : FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        return (base ?? FileManager.default.temporaryDirectory).appendingPathComponent("RecentUsage", isDirectory: true)
    }

    // Même patron que `StickerUsageStore` : une `deinit` isolée plante au démontage hors tâche.
    nonisolated deinit {}

    private let directory: URL
    private let writes = DispatchQueue(label: "me.meeshy.recent-usage", qos: .utility)
    private var account: String?
    private var ledger: RecentUsageLaw.Ledger = [:]
    private var accountSubscription: AnyCancellable?

    init(directory: URL = RecentUsageLedger.defaultDirectory, accountChanges: AnyPublisher<String?, Never>? = nil) {
        self.directory = directory
        let changes = accountChanges
            ?? AuthManager.shared.$currentUser.map { $0?.id }.removeDuplicates().eraseToAnyPublisher()
        accountSubscription = changes.receive(on: DispatchQueue.main).sink { [weak self] id in
            MainActor.assumeIsolated { self?.adopt(account: id) }
        }
    }

    func record(_ entry: RecentUsageEntry) {
        guard account != nil else { return }
        commit(RecentUsageLaw.recording(entry, into: ledger))
    }

    func forget(_ kind: RecentUsageKind, id: String) {
        guard account != nil else { return }
        commit(RecentUsageLaw.forgetting(kind, id: id, in: ledger))
    }

    func latest(_ kind: RecentUsageKind, limit: Int) -> [RecentUsageEntry] {
        RecentUsageLaw.latest(kind, limit: limit, in: ledger)
    }

    func purgeAll() {
        ledger = [:]
        let directory = directory
        writes.async { try? FileManager.default.removeItem(at: directory) }
    }

    /// Rend la main quand les écritures déjà demandées sont sur disque (témoins).
    func settle() {
        writes.sync {}
    }

    private func adopt(account id: String?) {
        let owner = id.flatMap { $0.isEmpty ? nil : $0 }
        guard owner != account else { return }
        account = owner
        settle()
        ledger = owner.map { Self.read(fileURL(for: $0)) } ?? [:]
    }

    private func commit(_ next: RecentUsageLaw.Ledger) {
        guard let account, next != ledger else { return }
        ledger = next
        let (directory, file) = (directory, fileURL(for: account))
        writes.async { Self.write(next, to: file, in: directory) }
    }

    private func fileURL(for account: String) -> URL {
        let safe = account.filter { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
        return directory.appendingPathComponent("\(safe).json")
    }

    private nonisolated static func read(_ file: URL) -> RecentUsageLaw.Ledger {
        guard let data = try? Data(contentsOf: file),
              let stored = try? JSONDecoder().decode([RecentUsageEntry].self, from: data)
        else { return [:] }
        return Dictionary(grouping: stored, by: \.kind)
    }

    private nonisolated static func write(_ ledger: RecentUsageLaw.Ledger, to file: URL, in directory: URL) {
        let flat = RecentUsageKind.allCases.flatMap { ledger[$0] ?? [] }
        guard let data = try? JSONEncoder().encode(flat) else { return }
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try? data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}
