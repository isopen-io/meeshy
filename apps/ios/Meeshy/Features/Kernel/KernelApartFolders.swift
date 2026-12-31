import CryptoKit
import Foundation
import MeeshySDK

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

    @MainActor func isOpen(in model: KernelVaultModel) -> Bool {
        switch self {
        case .media(let category): model.openedCategories.contains(category)
        case .kept(let folder): model.apart.isOpen(folder)
        }
    }

    /// Sa clé, que son propre code vient d'ouvrir ; `nil` : cette ouverture n'est pas la sienne.
    func key(in grant: KernelSessionGrant, exportKey: Data, masterKey: SymmetricKey) throws -> SymmetricKey? {
        switch self {
        case .kept(let folder):
            return try KernelKeptFolder.separateKey(of: folder, in: grant, exportKey: exportKey, masterKey: masterKey)
        case .media(let category):
            guard let wrapped = grant.categories?.first(where: { $0.category == category })?.wrappedKey else { return nil }
            let wrapping = KernelCrypto.ownCategoryWrappingKey(masterKey: masterKey, categoryExportKey: exportKey, category: category.rawValue)
            return try KernelCrypto.unwrapCategoryKey(wrapped, with: wrapping, category: category.rawValue)
        }
    }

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
        /// Ce que comptait le dossier commun au dernier rangement : un ajout le change.
        var commonAtTidy: Int?
        /// Sans code propre, et pourtant pas vidé : ces lignes ne se déplacent pas d'ici. Elles se montrent avec le dossier commun.
        var isStuck = false
    }

    /// Des éléments de ce dossier n'ont pas pu en sortir : son code reste.
    struct NotEmptied: Error, Equatable {}

    private var rooms: [KernelSeparateFolder: Room] = [:] { willSet { willChange() } }
    private var closing: [KernelSeparateFolder: Task<Void, Never>] = [:]
    /// Les puces à l'écran : leur dossier ne se referme pas sous les yeux.
    private var shown: Set<KernelSeparateFolder> = []
    private var willChange: @MainActor () -> Void = {}
    private weak var model: KernelVaultModel?
    /// Le dossier au code oublié dont la clé attend un choix (#26902).
    weak var recovery: KernelFolderRecovery?
    /// Rouvert par le code du Kernel pour rendre le sien : rien ne s'en montre avant la fin.
    private var returning: KernelSeparateFolder?

    func attach(to model: KernelVaultModel) {
        self.model = model
        willChange = { [weak model] in model?.objectWillChange.send() }
    }

    // MARK: - Ouvrir, fermer

    func isOpen(_ folder: KernelSeparateFolder) -> Bool { rooms[folder]?.isStuck == false }

    func open(_ folder: KernelSeparateFolder, key: SymmetricKey) {
        guard rooms[folder]?.key != key || rooms[folder]?.isStuck == true else { return }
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
        recovery?.forget()
        if !rooms.isEmpty { rooms = [:] }
    }

    func entered(_ folder: KernelSeparateFolder) {
        shown.insert(folder)
        closing.removeValue(forKey: folder)?.cancel()
    }

    /// La même minute que les dossiers de médias à code propre (K3).
    func left(_ folder: KernelSeparateFolder, for duration: Duration = KernelCategoryGrace.duration) {
        shown.remove(folder)
        closeSoon(folder, after: duration)
    }

    private func closeSoon(_ folder: KernelSeparateFolder, after duration: Duration = KernelCategoryGrace.duration) {
        guard isOpen(folder), !shown.contains(folder) else { return }
        closing.removeValue(forKey: folder)?.cancel()
        closing[folder] = Task { [weak self] in
            guard await cancellableSleep(for: duration) else { return }
            self?.close(folder)
        }
    }

    // MARK: - Lire

    /// Ce que montre la puce de ce genre ; `nil` : il est fermé.
    func shelf(of folder: KernelSeparateFolder) -> KernelKeptShelf? {
        guard folder != returning, let room = rooms[folder] else { return nil }
        var shelf = room.shelf
        shelf.entries = shelf.entries.map { $0 + room.strays }
        shelf.holdsOneKind = true
        return shelf
    }

    /// Tout ce qui est lu à cet instant, tous genres ouverts confondus.
    var entries: [KernelKeptEntry] { KernelSeparateFolder.allCases.flatMap { shelf(of: $0)?.entries ?? [] } }

    /// Le dossier commun, avec ce qui n'a pas pu y revenir.
    func completing(_ common: KernelKeptShelf) -> KernelKeptShelf {
        let stuck = KernelSeparateFolder.allCases.compactMap { rooms[$0] }.filter(\.isStuck).flatMap { $0.shelf.entries ?? [] }
        var shelf = common
        shelf.entries = common.entries.map { $0 + stuck }
        return shelf
    }

    /// Un genre ouvert dont tout n'est pas lu : une recherche ne conclut pas encore.
    var isUnread: Bool { rooms.values.contains { !$0.shelf.hasFailed && ($0.shelf.entries == nil || $0.shelf.cursor != nil) } }
    var hasFailed: Bool { rooms.values.contains(where: \.shelf.hasFailed) }

    /// À l'arrivée sur la puce : rien ne se relit tant qu'aucun des deux comptes servis n'a bougé.
    func arrive(at folder: KernelSeparateFolder) async {
        guard let room = rooms[folder], room.shelf.entries == nil || room.shelf.servedAtRead != served(folder)
            || room.commonAtTidy != model?.status?.keptFolder?.itemCount else { return }
        await read(folder, fromStart: true)
    }

    func read(_ folder: KernelSeparateFolder, fromStart: Bool) async {
        guard let model, let room = rooms[folder], !room.shelf.isReading else { return }
        let startsOver = fromStart || room.shelf.entries == nil
        guard startsOver || room.shelf.cursor != nil else { return }
        let startedAt = model.epoch
        rooms[folder]?.shelf.isReading = true
        rooms[folder]?.shelf.hasFailed = false
        // Hors d'atteinte de l'annulation : la puce qui demande cette page peut disparaître.
        await Task {
            do {
                // Ce qui s'est ajouté depuis se range d'abord ; un échec se dit, sinon ces éléments ne se verraient nulle part.
                if startsOver { try await tidy(into: folder) }
                let page = try await opened(folder).page(after: startsOver ? nil : room.shelf.cursor, preferredLanguages: KernelVaultModel.readerLanguages)
                guard model.epoch == startedAt, rooms[folder]?.key == room.key else { return }
                if startsOver {
                    rooms[folder]?.shelf.entries = nil
                    rooms[folder]?.shelf.servedAtRead = served(folder)
                }
                rooms[folder]?.shelf.append(page)
            } catch {
                guard model.epoch == startedAt else { return }
                rooms[folder]?.shelf.hasFailed = true
                if case KernelServiceError.sessionRequired = error { model.handle(error, sentAt: startedAt) }
            }
            rooms[folder]?.shelf.isReading = false
        }.value
    }

    /// Avant de conclure une recherche, les genres ouverts se lisent jusqu'au bout.
    func readToEnd() async {
        for folder in KernelSeparateFolder.allCases {
            while let shelf = rooms[folder]?.shelf, shelf.entries == nil || shelf.cursor != nil, !shelf.hasFailed {
                guard !Task.isCancelled else { return }
                await quiet(folder)
                await read(folder, fromStart: false)
            }
        }
    }

    /// « Réessayer » après une lecture coupée.
    func readAgain() async {
        for folder in KernelSeparateFolder.allCases where rooms[folder]?.shelf.hasFailed == true { await read(folder, fromStart: false) }
        await readToEnd()
    }

    /// Attend qu'aucune page ne soit en chemin.
    private func quiet(_ folder: KernelSeparateFolder) async {
        while rooms[folder]?.shelf.isReading == true || model?.keptShelf.isReading == true {
            guard await cancellableSleep(for: .milliseconds(50)) else { return }
        }
    }

    private func served(_ folder: KernelSeparateFolder) -> Int? { model?.status?.separate(folder)?.itemCount }

    // MARK: - Un élément

    /// Le genre à part qui tient cette ligne ; `nil` : le dossier commun.
    func holder(of id: String) -> KernelSeparateFolder? {
        rooms.first { $0.value.shelf.entries?.contains { $0.id == id } ?? false }?.key
    }

    func opened(_ folder: KernelSeparateFolder) throws -> KernelKeptFolder {
        // Refermé pendant la lecture : lui seul, pas le Kernel.
        guard let model, let room = rooms[folder] else { throw KernelLeftDuringOperation() }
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
        guard let model else { return }
        let startedAt = model.epoch
        // Un message supprimé dont le retrait est dû ne se range pas : il s'efface, où qu'il soit.
        try await model.deposits.withdraw(from: opened(folder), account: model.sessionAccount)
        defer { if model.epoch == startedAt { rooms[folder]?.commonAtTidy = model.status?.keptFolder?.itemCount } }
        guard (model.status?.keptFolder?.itemCount ?? 0) > 0, try await model.findKeptFolder() else { return }
        // Un ajout sans code ne change de dossier qu'une fois remis sous la clé du dossier commun.
        await model.deposits.convert()?.value
        guard model.epoch == startedAt else { throw KernelLeftDuringOperation() }
        let common = try model.heldKeptFolder()
        let owed = model.deposits.owedWithdrawals(account: model.sessionAccount)
        let moved = try await common.move(to: opened(folder)) { folder.holds($0.summary) && !owed.contains($0.id) }
        guard model.epoch == startedAt else { throw KernelLeftDuringOperation() }
        rooms[folder]?.strays = moved.left.filter { $0.folder == folder.chip && !owed.contains($0.id) }
        guard !moved.ids.isEmpty else { return }
        moved.ids.forEach { model.keptShelf.forget($0) }
        await model.refresh()
    }

    /// Tout revient au dossier commun, avant que le code se retire. Le compte servi peut dater : le dossier se relit toujours.
    private func empty(_ folder: KernelSeparateFolder) async throws {
        guard let model else { return }
        let startedAt = model.epoch
        do {
            let moved = try await opened(folder).move(to: model.openKeptFolder()) { _ in true }
            await startOver(folder, since: startedAt)
            guard model.epoch == startedAt else { throw KernelLeftDuringOperation() }
            guard moved.left.isEmpty else { throw NotEmptied() }
        } catch let refusal as NotEmptied {
            throw refusal
        } catch {
            // Coupé à mi-chemin : une partie est déjà au dossier commun, sous sa clé. Les deux listes se relisent.
            await startOver(folder, since: startedAt)
            throw error
        }
    }

    private func startOver(_ folder: KernelSeparateFolder, since startedAt: Int) async {
        await quiet(folder)
        guard let model, model.epoch == startedAt else { return }
        if let key = rooms[folder]?.key { rooms[folder] = Room(key: key) }
        model.keptShelf = KernelKeptShelf()
        await model.refresh()
    }

    /// Un genre sans code propre n'a rien à garder à part : ce qu'un autre appareil y a laissé revient au dossier commun. Ce qui ne se
    /// déplace pas se montre avec lui ; une coupure se dit, comme celle de la liste.
    func bringBack() async throws {
        guard let model, let status = model.status else { return }
        for folder in KernelSeparateFolder.allCases where !status.hasOwnCode(folder) && (served(folder) ?? 0) > 0 {
            if let room = rooms[folder], room.isStuck, room.shelf.entries?.count == served(folder) { continue }
            guard let key = try await key(toSeparate: folder) else { continue }
            let common = try await model.openKeptFolder()
            let startedAt = model.epoch
            let moved = try await model.keptFolder(named: folder.rawValue, key: key).move(to: common) { _ in true }
            guard model.epoch == startedAt else { throw KernelLeftDuringOperation() }
            rooms[folder] = moved.left.isEmpty ? nil : Room(key: key, shelf: KernelKeptShelf(entries: moved.left), isStuck: true)
            guard !moved.ids.isEmpty else { continue }
            // Partis d'ici plus tôt, ils y sont de retour : la liste se relit sans rien écarter.
            model.keptShelf = KernelKeptShelf(isReading: model.keptShelf.isReading)
            await model.refresh()
        }
    }

    // MARK: - Son code

    /// Met ce genre à part, ou change son code. Le code se pose sur un dossier encore vide ; ce qui est déjà gardé s'y range ensuite.
    func setCode(_ code: String, for folder: KernelSeparateFolder) async -> Bool {
        guard let model else { return false }
        let startedAt = model.epoch
        let held: SymmetricKey
        do {
            guard let key = try await key(toSeparate: folder) else {
                await model.refresh()
                return false
            }
            held = key
        } catch {
            model.handle(error, sentAt: startedAt)
            return false
        }
        guard await model.setCode(code, reason: "category-code-changed", door: { .separate(folder, key: held, masterKey: $0) }) else { return false }
        // Quitté ou réduit pendant l'envoi : le code est posé, mais sa clé ne revient pas en mémoire.
        guard model.epoch == startedAt, model.masterKeyIfOpen != nil else { return true }
        open(folder, key: held)
        await arrive(at: folder)
        closeSoon(folder)
        return true
    }

    /// Ce genre revient au code du Kernel. Ce qu'il tient rejoint le dossier commun d'abord : rien ne reste derrière.
    func removeCode(of folder: KernelSeparateFolder) async -> KernelOwnCodeRemoval {
        guard let model, isOpen(folder), let held = rooms[folder]?.key else { return .needsItsCode }
        let startedAt = model.epoch
        closing.removeValue(forKey: folder)?.cancel()
        do {
            try await empty(folder)
            if await model.removeOwnCode(of: .kept(folder), key: { held }) {
                close(folder)
                return .removed
            }
        } catch is NotEmptied {
            model.lastError = KernelKeptCopy.apartNotEmptied
        } catch {
            model.handle(error, sentAt: startedAt)
        }
        closeSoon(folder)
        return .refused(model.lastError ?? KernelVaultModel.message(for: KernelServiceError.unavailable))
    }

    /// Le même retour, quand son code est oublié (#26902) : `key` vient de la copie que le code du Kernel ouvre. Refusé, il se referme.
    func removeForgottenCode(of folder: KernelSeparateFolder, key: SymmetricKey) async -> KernelOwnCodeRemoval {
        returning = folder
        defer {
            willChange()
            returning = nil
        }
        open(folder, key: key)
        let removal = await removeCode(of: folder)
        if removal != .removed { close(folder) }
        return removal
    }
}
