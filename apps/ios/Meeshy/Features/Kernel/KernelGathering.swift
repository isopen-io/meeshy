import Foundation
import MeeshySDK

/// **Tout le Kernel est sur l'iPhone** (#26945). Une fois ses dossiers lus, ce qui manque ici s'y range SCELLÉ, en arrière-plan et sans un
/// mot, du plus récent au plus ancien : après une réinstallation, un élément s'ouvre sans attendre. Aucun clair n'est gardé.
///
/// Une part à la fois, à une cadence que la passerelle accepte, et jamais pendant qu'on lit : le réseau est d'abord à qui regarde. Sans
/// place libre, il s'arrête ; il ne chasse rien de ce qui est déjà là.
@MainActor
final class KernelGathering {
    nonisolated deinit {}

    /// Le passage en cours, que les témoins attendent.
    private(set) var pass: Task<Void, Never>?
    /// Les lectures demandées par quelqu'un, en cours.
    private var readings = 0
    private let meter: Meter
    private let pace: Duration
    private let meteredLimit: @Sendable () -> Int?

    init(pace: Duration = .milliseconds(500), meter: Meter = .shared, meteredLimit: @escaping @Sendable () -> Int? = KernelReuniting.networkLimit) {
        self.pace = pace
        self.meter = meter
        self.meteredLimit = meteredLimit
    }

    func start(with model: KernelVaultModel) {
        guard pass == nil, model.isOpen else { return }
        let startedAt = model.epoch
        pass = Task(priority: .utility) { [weak self, weak model] in
            await self?.run(Held(model: model), since: startedAt)
            if !Task.isCancelled { self?.pass = nil }
        }
    }

    func stop() {
        pass?.cancel()
        pass = nil
    }

    /// Quelqu'un attend ce contenu : le passage lui laisse le réseau.
    func yielding<T>(to reading: () async throws -> T) async rethrows -> T {
        readings += 1
        defer { readings -= 1 }
        return try await reading()
    }

    /// Ce que les réseaux comptés ont ramené en vingt-quatre heures : refermer et rouvrir le Kernel ne rend pas cette part.
    @MainActor
    final class Meter {
        nonisolated deinit {}
        static let shared = Meter(defaults: .standard)
        private static let spentKey = "kernel.gathering.metered.spent", sinceKey = "kernel.gathering.metered.since"
        private let defaults: UserDefaults

        /// Relancer l'app ne rend pas la part non plus : le compte tient dans `defaults`.
        init(defaults: UserDefaults) { self.defaults = defaults }

        private var spent: Int {
            let since = Date(timeIntervalSince1970: defaults.double(forKey: Self.sinceKey))
            return (0...86_400).contains(Date().timeIntervalSince(since)) ? defaults.integer(forKey: Self.spentKey) : 0
        }

        func allows(_ bytes: Int, within limit: Int?) -> Bool { limit.map { spent + bytes <= $0 } ?? true }

        func spend(_ bytes: Int) {
            let before = spent
            if before == 0 { defaults.set(Date().timeIntervalSince1970, forKey: Self.sinceKey) }
            defaults.set(before + bytes, forKey: Self.spentKey)
        }
    }

    private struct NoMoreNetwork: Error {}

    // MARK: - Le passage

    /// Le Kernel n'est pas retenu par ce qui lui manque.
    private struct Held { weak var model: KernelVaultModel? }

    /// La liste se relit à chaque pas : ce qui vient d'entrer passe devant. Un élément illisible n'arrête pas les autres ; une panne, si.
    private func run(_ held: Held, since startedAt: Int) async {
        guard let shelf = await held.model?.shelf() else { return }
        var seen: Set<String> = []
        while !Task.isCancelled, let inside = held.model, inside.epoch == startedAt, inside.isSessionFresh,
              let entry = Self.next(in: inside, except: seen) {
            seen.insert(entry.id)
            let folder = entry.row.category, part = min(entry.row.cipherSize, KernelCrypto.partPlainSize)
            guard let transfer = Self.transfer(of: entry, in: inside, on: shelf), await !transfer.isHere(),
                  meter.allows(entry.row.cipherSize, within: meteredLimit()) else { continue }
            guard await shelf.hasRoom(for: entry.row.cipherSize) else { return }
            do {
                let entered = try await transfer.gather(
                    goOn: { [weak self] in try await self?.mayFetch(part, of: folder, held, since: startedAt) },
                    isOpen: { try Self.stands(held, folder, since: startedAt) })
                // L'iPhone n'en veut plus ; un élément supprimé entre-temps n'arrête pas les autres.
                if !entered, held.model?.entries[folder]?.contains(where: { $0.id == entry.id }) == true { return }
            } catch let refusal as KernelServiceError where refusal.isAboutTheItem {
                continue
            } catch is KernelCrypto.Failure {
                continue
            } catch is KernelCategoryClosed {
                continue
            } catch {
                return
            }
        }
    }

    private static func next(in model: KernelVaultModel, except seen: Set<String>) -> KernelEntry? {
        model.entries.values.joined().filter { !seen.contains($0.id) }.max { $0.row.createdAt < $1.row.createdAt }
    }

    private static func transfer(of entry: KernelEntry, in model: KernelVaultModel, on shelf: KernelSealedParts.Shelf) -> KernelItemTransfer? {
        guard let token = model.heldSession, let folderKey = try? model.key(for: entry.row.category),
              let dek = try? KernelCrypto.itemKey(of: entry.row, folderKey: folderKey, depositKey: model.deposits.keys[entry.row.category.rawValue]) else { return nil }
        return KernelItemTransfer(itemId: entry.id, partCount: entry.row.partCount, dek: dek, service: model.service, session: token, shelf: shelf)
    }

    /// Le Kernel et ce dossier sont encore ouverts, sous la session que le code a donnée.
    private static func stands(_ held: Held, _ folder: KernelCategory, since startedAt: Int) throws {
        guard let model = held.model, model.epoch == startedAt, model.isSessionFresh else { throw KernelLeftDuringOperation() }
        _ = try model.key(for: folder)
    }

    /// Avant chaque part : le réseau a pu changer, et quelqu'un a pu se mettre à lire.
    private func mayFetch(_ bytes: Int, of folder: KernelCategory, _ held: Held, since startedAt: Int) async throws {
        repeat {
            try await Task.sleep(for: pace)
            try Self.stands(held, folder, since: startedAt)
        } while readings > 0 || held.model?.streams.isBusy == true
        guard meter.allows(bytes, within: meteredLimit()) else { throw NoMoreNetwork() }
        if meteredLimit() != nil { meter.spend(bytes) }
    }
}
