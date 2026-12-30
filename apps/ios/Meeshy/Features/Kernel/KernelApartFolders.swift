import CryptoKit
import Foundation
import MeeshySDK
import os

/// Ce qu'un code ouvre par-dessus le Kernel : un dossier de médias à code propre, ou un genre gardé à part (#26896).
nonisolated enum KernelFolderDoor: Hashable, Sendable, Identifiable {
    case media(KernelCategory)
    case kept(KernelSeparateFolder)

    init?(category: KernelCategory?, kept: KernelSeparateFolder?) {
        if let category { self = .media(category) } else if let kept { self = .kept(kept) } else { return nil }
    }

    /// Le nom que la passerelle lui donne.
    var target: String {
        switch self {
        case .media(let category): category.rawValue
        case .kept(let folder): folder.rawValue
        }
    }

    var id: String { target }

    var category: KernelCategory? { if case .media(let category) = self { category } else { nil } }
    var kept: KernelSeparateFolder? { if case .kept(let folder) = self { folder } else { nil } }

    @MainActor var title: String {
        switch self {
        case .media(let category): KernelCategoryLabel.title(category)
        case .kept(let folder): KernelKeptLabel.title(folder.chip)
        }
    }
}

extension KernelSeparateFolder {
    /// La puce qui le montre.
    var chip: KernelKeptShelf.Folder {
        switch self {
        case .messages: .conversations
        case .publications: .publications
        case .communities: .communities
        }
    }
}

extension KernelKeptShelf.Folder {
    /// Le dossier à part de cette puce, quand elle a son propre code.
    var separate: KernelSeparateFolder {
        switch self {
        case .conversations: .messages
        case .publications: .publications
        case .communities: .communities
        }
    }
}

/// **Les genres gardés à part, OUVERTS avec leur code** (#26896) : leur clé, leurs lignes, et le rangement entre eux et le dossier
/// commun. Sans leur code, rien n'est ici.
///
/// Un ajout va toujours au dossier commun : garder ne demande pas ce code. Il rejoint son dossier quand on ouvre celui-ci.
@MainActor
final class KernelApartFolders {
    nonisolated deinit {}

    private struct Room: Equatable {
        let key: SymmetricKey
        var shelf = KernelKeptShelf()
        /// Restés au dossier commun : illisibles, plus récents que cette version, ou pas encore prêts. Ils se montrent ici.
        var strays: [KernelKeptEntry] = []
    }

    /// Des éléments de ce dossier n'ont pas pu en sortir : son code reste.
    struct NotEmptied: Error, Equatable {}

    private var rooms: [KernelSeparateFolder: Room] = [:] { willSet { willChange() } }
    private var closing: [KernelSeparateFolder: Task<Void, Never>] = [:]
    private var willChange: @MainActor () -> Void = {}
    private weak var model: KernelVaultModel?

    func attach(to model: KernelVaultModel) {
        self.model = model
        willChange = { [weak model] in model?.objectWillChange.send() }
    }

    // MARK: - Ouvrir, fermer

    func isOpen(_ folder: KernelSeparateFolder) -> Bool { rooms[folder] != nil }

    func open(_ folder: KernelSeparateFolder, key: SymmetricKey) {
        guard rooms[folder]?.key != key else { return }
        rooms[folder] = Room(key: key)
    }

    func close(_ folder: KernelSeparateFolder) {
        closing.removeValue(forKey: folder)?.cancel()
        rooms[folder] = nil
    }

    /// Le Kernel se ferme, se réduit ou ne garde que ce qu'il faut à un ajout : tout s'efface.
    func forget() {
        closing.values.forEach { $0.cancel() }
        closing = [:]
        if !rooms.isEmpty { rooms = [:] }
    }

    func entered(_ folder: KernelSeparateFolder) { closing.removeValue(forKey: folder)?.cancel() }

    /// La même minute que les dossiers de médias à code propre (K3).
    func left(_ folder: KernelSeparateFolder, for duration: Duration = KernelCategoryGrace.duration) {
        guard isOpen(folder) else { return }
        closing.removeValue(forKey: folder)?.cancel()
        closing[folder] = Task { [weak self] in
            guard await cancellableSleep(for: duration) else { return }
            self?.close(folder)
        }
    }

    // MARK: - Lire

    /// Ce que montre la puce de ce genre ; `nil` : il est fermé.
    func shelf(of folder: KernelSeparateFolder) -> KernelKeptShelf? {
        guard let room = rooms[folder] else { return nil }
        var shelf = room.shelf
        shelf.entries = shelf.entries.map { $0 + room.strays }
        return shelf
    }

    /// Tout ce qui est lu à cet instant, tous genres ouverts confondus.
    var entries: [KernelKeptEntry] { KernelSeparateFolder.allCases.flatMap { shelf(of: $0)?.entries ?? [] } }

    /// À l'arrivée sur la puce : rien ne se relit tant que le compte servi n'a pas bougé.
    func arrive(at folder: KernelSeparateFolder) async {
        guard let room = rooms[folder], room.shelf.entries == nil || room.shelf.servedAtRead != served(folder) else { return }
        await read(folder, fromStart: true)
    }

    func read(_ folder: KernelSeparateFolder, fromStart: Bool) async {
        guard let model, let room = rooms[folder], !room.shelf.isReading, fromStart || room.shelf.cursor != nil else { return }
        let startedAt = model.epoch
        rooms[folder]?.shelf.isReading = true
        rooms[folder]?.shelf.hasFailed = false
        // Hors d'atteinte de l'annulation : la puce qui demande cette page peut disparaître.
        await Task {
            do {
                // Ce qui s'est ajouté depuis se range d'abord ; un échec se dit, sinon ces éléments ne se verraient nulle part.
                if room.shelf.entries == nil { try await tidy(into: folder) }
                let page = try await opened(folder).page(after: fromStart ? nil : room.shelf.cursor, preferredLanguages: KernelVaultModel.readerLanguages)
                guard model.epoch == startedAt, rooms[folder]?.key == room.key else { return }
                if fromStart {
                    rooms[folder]?.shelf.entries = nil
                    rooms[folder]?.shelf.servedAtRead = served(folder)
                }
                rooms[folder]?.shelf.append(page)
            } catch {
                guard model.epoch == startedAt else { return }
                rooms[folder]?.shelf.hasFailed = true
                if case KernelServiceError.sessionRequired = error { model.handle(error) }
            }
            rooms[folder]?.shelf.isReading = false
        }.value
    }

    /// Avant de conclure une recherche, les genres ouverts se lisent jusqu'au bout.
    func readToEnd() async {
        for folder in KernelSeparateFolder.allCases {
            while let shelf = rooms[folder]?.shelf, shelf.cursor != nil, !shelf.hasFailed, !shelf.isReading { await read(folder, fromStart: false) }
        }
    }

    private func served(_ folder: KernelSeparateFolder) -> Int? { model?.status?.separate(folder)?.itemCount }

    // MARK: - Un élément

    /// Le genre à part qui tient cette ligne ; `nil` : le dossier commun.
    func holder(of id: String) -> KernelSeparateFolder? {
        rooms.first { $0.value.shelf.entries?.contains { $0.id == id } ?? false }?.key
    }

    func opened(_ folder: KernelSeparateFolder) throws -> KernelKeptFolder {
        guard let model, let room = rooms[folder] else { throw KernelServiceError.sessionRequired }
        return try model.keptFolder(named: folder.rawValue, key: room.key)
    }

    /// La ligne part tout de suite et revient si la passerelle refuse.
    func delete(_ entry: KernelKeptEntry, from folder: KernelSeparateFolder) async {
        guard let model else { return }
        let startedAt = model.epoch
        let place = rooms[folder]?.shelf.remove(entry) ?? nil
        do {
            try await opened(folder).delete(entry)
            guard model.epoch == startedAt else { return }
            await model.refresh()
            rooms[folder]?.shelf.servedAtRead = served(folder)
        } catch {
            guard model.epoch == startedAt else { return }
            rooms[folder]?.shelf.putBack(entry, at: place)
            model.handle(error)
        }
    }

    func forgetStray(_ id: String) {
        for folder in rooms.keys where rooms[folder]?.strays.contains(where: { $0.id == id }) == true { rooms[folder]?.strays.removeAll { $0.id == id } }
    }

    // MARK: - Ranger

    /// Le dossier existe et sa clé est là, avant que son code se pose. `nil` : il a déjà son code, posé ailleurs.
    func key(toSeparate folder: KernelSeparateFolder) async throws -> SymmetricKey? {
        if let room = rooms[folder] { return room.key }
        guard let model, let master = model.masterKeyIfOpen else { throw KernelServiceError.sessionRequired }
        let startedAt = model.epoch
        let key = try await KernelKeptFolder.separateKey(of: folder, masterKey: master, session: try model.session(), service: model.keptService)
        guard model.epoch == startedAt else { throw KernelLeftDuringOperation() }
        return key
    }

    /// Ce que le dossier commun tient de ce genre vient ici.
    private func tidy(into folder: KernelSeparateFolder) async throws {
        guard let model, (model.status?.keptFolder?.itemCount ?? 0) > 0 else { return }
        let startedAt = model.epoch
        guard try await model.findKeptFolder() else { return }
        // Un ajout sans code ne change de dossier qu'une fois remis sous la clé du dossier commun.
        await model.deposits.convert()?.value
        guard model.epoch == startedAt else { throw KernelLeftDuringOperation() }
        let common = try model.heldKeptFolder()
        // Un message supprimé dont le retrait est dû ne se range pas : il s'efface, d'ici seulement.
        await model.deposits.withdraw(from: common, account: model.sessionAccount)
        let owed = model.deposits.owedWithdrawals(account: model.sessionAccount)
        let moved = try await common.move(to: opened(folder)) { folder.holds($0.summary) && !owed.contains($0.id) }
        guard model.epoch == startedAt else { throw KernelLeftDuringOperation() }
        rooms[folder]?.strays = moved.left.filter { $0.folder == folder.chip && !owed.contains($0.id) }
        guard !moved.ids.isEmpty else { return }
        moved.ids.forEach { model.keptShelf.forget($0) }
        await model.refresh()
    }

    /// Tout revient au dossier commun, avant que le code se retire.
    func empty(_ folder: KernelSeparateFolder) async throws {
        guard let model, (served(folder) ?? 0) > 0 else { return }
        let startedAt = model.epoch
        let moved = try await opened(folder).move(to: model.openKeptFolder()) { _ in true }
        guard model.epoch == startedAt else { throw KernelLeftDuringOperation() }
        if let key = rooms[folder]?.key { rooms[folder] = Room(key: key) }
        model.keptShelf = KernelKeptShelf()
        guard moved.left.isEmpty else { throw NotEmptied() }
    }

    /// Un genre sans code propre n'a rien à garder à part : ce qu'un autre appareil y a laissé revient au dossier commun.
    func bringBack() async {
        guard let model, let status = model.status else { return }
        for folder in KernelSeparateFolder.allCases where !status.hasOwnCode(folder) && (served(folder) ?? 0) > 0 {
            do {
                guard let key = try await key(toSeparate: folder) else { continue }
                let common = try await model.openKeptFolder()
                let moved = try await model.keptFolder(named: folder.rawValue, key: key).move(to: common) { _ in true }
                guard !moved.ids.isEmpty else { continue }
                // Partis d'ici plus tôt, ils y sont de retour : la liste se relit sans rien écarter.
                model.keptShelf = KernelKeptShelf(isReading: model.keptShelf.isReading)
                await model.refresh()
            } catch {
                Logger.e2ee.error("kernel: \(folder.rawValue, privacy: .public) not brought back: \(String(describing: type(of: error)), privacy: .public)")
            }
        }
    }

    // MARK: - Son code

    /// Met ce genre à part, ou change son code. Le code se pose sur un dossier encore vide ; ce qui est déjà gardé s'y range ensuite.
    func setCode(_ code: String, for folder: KernelSeparateFolder) async -> Bool {
        guard let model else { return false }
        let held: SymmetricKey
        do {
            guard let key = try await key(toSeparate: folder) else {
                await model.refresh()
                return false
            }
            held = key
        } catch {
            model.handle(error)
            return false
        }
        guard await model.setCode(code, reason: "category-code-changed", door: { .separate(folder, key: held, masterKey: $0) }) else { return false }
        open(folder, key: held)
        await arrive(at: folder)
        left(folder)
        return true
    }

    /// Ce genre revient au code du Kernel. Ce qu'il tient rejoint le dossier commun d'abord : rien ne reste derrière.
    func removeCode(of folder: KernelSeparateFolder) async -> KernelOwnCodeRemoval {
        guard let model, let held = rooms[folder]?.key else { return .needsItsCode }
        entered(folder)
        do {
            try await empty(folder)
            if await model.removeOwnCode(of: .kept(folder), key: { held }) {
                close(folder)
                return .removed
            }
        } catch is NotEmptied {
            model.lastError = KernelKeptCopy.apartNotEmptied
        } catch {
            model.handle(error)
        }
        left(folder)
        return .refused(model.lastError ?? KernelVaultModel.message(for: KernelServiceError.unavailable))
    }
}
