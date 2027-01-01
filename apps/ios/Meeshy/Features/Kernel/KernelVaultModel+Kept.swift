import CryptoKit
import Foundation
import MeeshySDK

/// Les messages gardés tels qu'on les a lus : des pages, de la plus récente à la plus ancienne. `entries` absent : rien
/// n'a encore été lu.
struct KernelKeptShelf: Equatable {
    var entries: [KernelKeptEntry]?
    var cursor: String?
    var isReading = false
    var hasFailed = false
    /// Le compte servi à la dernière lecture : s'il a changé, la liste se relit.
    var servedAtRead: Int?
    /// La clé d'ajout sous laquelle la première page a été lue.
    var depositKeyId: String?
    /// Un genre à part : tout ce qu'il tient va dans sa puce, même ce qui ne se lit pas.
    var holdsOneKind = false
    /// Supprimés d'ici : une page servie avant leur suppression ne les ramène pas.
    private(set) var removed: Set<String> = []

    /// Vide ne se dit qu'une fois tout lu : une page sans ligne, suivie d'une autre, ne le prouve pas.
    var isKnownEmpty: Bool { entries?.isEmpty == true && cursor == nil && !hasFailed }

    /// La suite que personne ne lit encore. Une lecture qui finit la nomme de nouveau, même quand elle rend le même curseur.
    var awaitedPage: String? { isReading ? nil : cursor }

    /// Les puces que ces pages remplissent (#26081) : les liens des publications, ceux des communautés, tout le reste.
    enum Folder: CaseIterable { case conversations, publications, communities }

    func entries(of folder: Folder) -> [KernelKeptEntry]? {
        entries?.filter { holdsOneKind || $0.folder == folder }
    }

    func isKnownEmpty(_ folder: Folder) -> Bool { entries(of: folder)?.isEmpty == true && cursor == nil && !hasFailed }

    /// La page suivante, à la suite : une ligne déjà là ne se double pas.
    mutating func append(_ page: KernelKeptPage) {
        let known = removed.union((entries ?? []).map(\.id))
        entries = (entries ?? []) + page.entries.filter { !known.contains($0.id) }
        cursor = page.nextCursor
    }

    /// Rend la place qu'elle avait.
    mutating func remove(_ entry: KernelKeptEntry) -> Int? {
        let place = entries?.firstIndex { $0.id == entry.id }
        entries?.removeAll { $0.id == entry.id }
        removed.insert(entry.id)
        return place
    }

    /// Partie d'ici sans qu'on l'ait demandé, qu'elle soit déjà lue ou non.
    mutating func forget(_ id: String) {
        entries?.removeAll { $0.id == id }
        removed.insert(id)
    }

    mutating func putBack(_ entry: KernelKeptEntry, at place: Int?) {
        removed.remove(entry.id)
        guard let place, let count = entries?.count else { return }
        entries?.insert(entry, at: min(place, count))
    }

    /// Une ligne ne s'ouvrait pas, et `held`, la clé d'ajout tenue, n'est plus celle de la lecture.
    func missesKey(_ held: String?) -> Bool {
        guard let held, held != depositKeyId else { return false }
        return entries?.contains(where: \.isUnreadableDeposit) ?? false
    }
}

extension KernelKeptEntry {
    /// Gardé sans code, et pas ouvert par la clé d'ajout qu'on tenait en le lisant.
    var isUnreadableDeposit: Bool { isDeposit && summary == .unreadable }

    /// Un lien (#26059) a sa puce ; un message, ou ce qui ne se lit pas, va aux conversations.
    var folder: KernelKeptShelf.Folder {
        guard case .link(let link) = summary else { return .conversations }
        return switch link.target {
        case .post: .publications
        case .community: .communities
        }
    }

    /// Ce que désigne le lien ; `nil` : ce n'en est pas un.
    var linkedId: String? {
        guard case .link(let link) = summary else { return nil }
        return switch link.target { case .post(let id, _), .community(let id): id }
    }

    /// Le genre de ce que désigne le lien, tel qu'il se relit en direct.
    var linkedType: String? {
        guard case .link(let link) = summary else { return nil }
        return switch link.target {
        case .post(_, let type): type
        case .community: KernelCommunityMark.type
        }
    }
}

/// Les messages gardés d'une même conversation, sous le nom qu'elle portait en dernier.
struct KernelKeptGroup: Identifiable, Equatable {
    enum ID: Hashable {
        case conversation(String)
        /// Ce qui n'est pas un message lisible : une version plus récente, un élément illisible.
        case other
    }

    let id: ID
    var title: String?
    var entries: [KernelKeptEntry]

    /// La conversation gardée le plus récemment d'abord, l'ordre servi dans chacune, et le reste à la fin.
    static func arrange(_ entries: [KernelKeptEntry]) -> [KernelKeptGroup] {
        var groups: [KernelKeptGroup] = []
        var other = KernelKeptGroup(id: .other, title: nil, entries: [])
        for entry in entries {
            guard case .message(_, _, _, _, _, let conversation, let title) = entry.summary else {
                other.entries.append(entry)
                continue
            }
            if let index = groups.firstIndex(where: { $0.id == .conversation(conversation) }) {
                groups[index].entries.append(entry)
                groups[index].title = groups[index].title ?? title
            } else {
                groups.append(KernelKeptGroup(id: .conversation(conversation), title: title, entries: [entry]))
            }
        }
        return groups + (other.entries.isEmpty ? [] : [other])
    }
}

extension Notification.Name {
    /// Le Kernel vient d'être verrouillé à la main sur cet appareil : un message en attente d'un nouvel essai s'oublie.
    static let kernelLockedHere = Notification.Name("me.meeshy.kernel.lockedHere")
}

private actor KernelKeptBuffer {
    private(set) var data = Data()
    func append(_ chunk: Data) { data.append(chunk) }
}

extension KernelVaultModel {
    /// Ce serveur sait-il garder des messages ? Sinon la puce n'existe pas.
    var servesMessages: Bool { status?.keepsMessages ?? false }

    /// Ce compte peut-il exporter (#26949) ? Sinon le geste n'existe pas.
    var allowsExport: Bool { status?.allowsExport ?? false }

    // MARK: - Clé

    /// Le dossier ouvert. Un dossier sans clé la reçoit ici, tant que la clé maîtresse est en mémoire.
    func openKeptFolder() async throws -> KernelKeptFolder {
        if keptKeyIfOpen == nil {
            let startedAt = epoch
            let token = try ownSession().token
            guard let masterKey = masterKeyIfOpen else { throw KernelServiceError.sessionRequired }
            let key = try await KernelKeptFolder.ensureKey(masterKey: masterKey, session: token, service: keptService,
                                                           isInside: insideSince(startedAt))
            guard epoch == startedAt else { throw KernelLeftDuringOperation() }
            holdKeptKey(key)
        }
        return try heldKeptFolder()
    }

    /// La session du compte qui a ouvert ce coffre : sous un autre, rien ne se garde ni ne se lit.
    private func ownSession() throws -> (token: String, account: String) {
        guard let owner = sessionAccount, owner == account() else { throw KernelServiceError.sessionRequired }
        return (try session(), owner)
    }

    /// Le dossier dont la clé est déjà en mémoire.
    func heldKeptFolder() throws -> KernelKeptFolder {
        guard let key = keptKeyIfOpen else { throw KernelServiceError.sessionRequired }
        return try keptFolder(named: KernelKept.folder, key: key)
    }

    /// Le dossier commun, ou un genre à part, sous une clé déjà en mémoire.
    func keptFolder(named name: String, key: SymmetricKey) throws -> KernelKeptFolder {
        let own = try ownSession()
        return KernelKeptFolder(account: own.account, name: name, key: key, depositKey: deposits.keys[name], session: own.token,
                                service: keptService, isInside: insideSince(epoch))
    }

    /// Un autre appareil a pu créer le dossier depuis l'ouverture : la passerelle le dit, et rien ne se crée. `false` : il
    /// n'existe pas.
    func findKeptFolder() async throws -> Bool {
        guard keptKeyIfOpen == nil else { return true }
        let startedAt = epoch
        let token = try ownSession().token
        guard let masterKey = masterKeyIfOpen else { throw KernelServiceError.sessionRequired }
        let key = try await KernelKeptFolder.existingKey(masterKey: masterKey, session: token, service: keptService,
                                                         isInside: insideSince(startedAt))
        guard epoch == startedAt else { throw KernelLeftDuringOperation() }
        guard let key else { return false }
        holdKeptKey(key)
        await refresh()
        return true
    }

    private func insideSince(_ startedAt: Int) -> @concurrent @Sendable () async -> Bool {
        { [weak self] in await self?.isInside(since: startedAt) ?? false }
    }

    private func isInside(since startedAt: Int) -> Bool { epoch == startedAt }

    // MARK: - Garder

    /// Garde un message figé. La clé du dossier se pose d'abord, puis la clé maîtresse et les autres dossiers s'effacent :
    /// une garde sans écran ne tient que ce qu'il lui faut. `nil` : un nouvel essai est possible, `lastError` dit pourquoi.
    /// Le Kernel quitté pendant la garde, le brouillon s'oublie : il ne repart pas.
    func keep(_ parcel: KernelKeptParcel) async -> KernelKeptOutcome? {
        let startedAt = epoch
        var opened: KernelKeptFolder?
        do {
            let folder = try await openKeptFolder()
            opened = folder
            narrowKeys(to: [], keepsMessages: true)
            return try await KernelLookup(folder: folder).keep(parcel)
        } catch {
            guard epoch == startedAt, !(error is KernelKeptFolder.Left) else {
                // La validation a pu partir avant la sortie, ici ou à l'essai d'avant : l'issue est connue, ou se dit incertaine.
                let known = parcel.draft.discard()
                return await opened?.abandon(parcel.draft) ?? known
            }
            handle(error)
            return nil
        }
    }

    // MARK: - Une puce

    /// Ce genre a son propre code : sa puce lit son dossier, pas le commun.
    func isApart(_ folder: KernelKeptShelf.Folder) -> Bool { status?.hasOwnCode(folder.separate) ?? false }

    /// `nil` : son code n'a pas été donné.
    func shelf(of folder: KernelKeptShelf.Folder) -> KernelKeptShelf? { isApart(folder) ? apart.shelf(of: folder.separate) : apart.completing(keptShelf) }

    func arrive(at folder: KernelKeptShelf.Folder) async {
        if isApart(folder) { await apart.arrive(at: folder.separate) } else { await openShelf() }
    }

    func read(_ folder: KernelKeptShelf.Folder, fromStart: Bool) async {
        if isApart(folder) { await apart.read(folder.separate, fromStart: fromStart) } else { await readShelf(fromStart: fromStart) }
    }

    /// Ce qu'une recherche peut lire : un genre à part ne s'y montre qu'ouvert.
    var readableKept: [KernelKeptEntry] { (keptShelf.entries ?? []).filter { !isApart($0.folder) } + apart.entries }

    /// Le dossier qui tient cette ligne.
    private func folder(holding id: String) async throws -> KernelKeptFolder {
        if let own = apart.holder(of: id) { return try apart.opened(own) }
        return try await openKeptFolder()
    }

    // MARK: - Lister

    /// À l'arrivée sur la puce : rien ne se relit tant que le compte servi n'a pas bougé, et ce qui est lu reste affiché
    /// pendant la relecture.
    func openShelf() async {
        let served = status?.keptFolder?.itemCount
        guard keptShelf.entries == nil || keptKeyIfOpen == nil || keptShelf.servedAtRead != served
            || shelfMissesItsKey else { return }
        await readShelf(fromStart: true)
    }

    var shelfMissesItsKey: Bool { keptShelf.missesKey(deposits.keys[KernelKept.folder]?.keyId) }

    func readShelf(fromStart: Bool) async {
        let startsOver = fromStart || keptShelf.entries == nil || shelfMissesItsKey
        guard !keptShelf.isReading, startsOver || keptShelf.cursor != nil else { return }
        let startedAt = epoch
        keptShelf.isReading = true
        keptShelf.hasFailed = false
        // Hors d'atteinte de l'annulation : la puce qui demande cette page peut disparaître, les autres l'attendent aussi.
        await Task {
            let isRead = await readShelfPage(fromStart: startsOver)
            guard epoch == startedAt else { return }
            keptShelf.isReading = false
            guard isRead, shelfMissesItsKey else { return }
            await readShelf(fromStart: true)
        }.value
    }

    /// `false` : rien n'a été lu.
    private func readShelfPage(fromStart: Bool) async -> Bool {
        let startedAt = epoch
        do {
            // Vide ne se dit qu'une fois établi : sans clé en mémoire, la passerelle est relue d'abord.
            if fromStart { try await apart.bringBack() }
            guard try await findKeptFolder() else {
                if epoch == startedAt { keptShelf = KernelKeptShelf(entries: []) }
                return true
            }
            let depositKeyId = deposits.keys[KernelKept.folder]?.keyId
            let folder = try await openKeptFolder()
            if fromStart { await deposits.withdraw(from: folder, account: sessionAccount) }
            let page = try await folder.page(after: fromStart ? nil : keptShelf.cursor, preferredLanguages: Self.readerLanguages)
            guard epoch == startedAt else { return false }
            if fromStart {
                keptShelf.entries = nil
                keptShelf.servedAtRead = status?.keptFolder?.itemCount
                keptShelf.depositKeyId = depositKeyId
            }
            keptShelf.append(page)
            reunion?.shelfRead(by: self)
            return true
        } catch {
            guard epoch == startedAt else { return false }
            keptShelf.hasFailed = true
            if case KernelServiceError.sessionRequired = error { handle(error) }
            return false
        }
    }

    static var readerLanguages: [String] { ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .message) }

    // MARK: - Ouvrir, lire

    func openKept(_ entry: KernelKeptEntry) async throws -> KernelKeptOpening {
        reunion?.spare([entry.id])
        return try await folder(holding: entry.id).open(entry)
    }

    /// Les octets d'une pièce, en mémoire : jamais écrits en clair sur le disque.
    func bytes(of piece: KernelKeptPiece, in contents: KernelKeptContents,
               progress: @escaping @MainActor (Double) -> Void = { _ in }) async throws -> Data {
        let buffer = KernelKeptBuffer()
        try await folder(holding: contents.id).read(piece, of: contents, progress: { value in Task { @MainActor in progress(value) } },
                                        into: { await buffer.append($0) })
        return await buffer.data
    }

    // MARK: - Supprimer

    /// Une ligne gardée sans code ne se supprime comme illisible que d'un appareil qui a pu la juger.
    func canDeleteKept(_ entry: KernelKeptEntry) -> Bool {
        !entry.isUnreadableDeposit || apart.holder(of: entry.id) != nil || deposits.canJudge(KernelKept.folder)
    }

    /// La clé tenue À CET INSTANT ouvre-t-elle cette ligne ?
    private func opensNow(_ entry: KernelKeptEntry) async throws -> Bool {
        do {
            if case .unreadable = try await openKept(entry) { return false }
            return true
        } catch KernelServiceError.itemNotFound {
            return false
        }
    }

    /// La ligne part tout de suite et revient si la passerelle refuse, ou si elle s'ouvre désormais.
    func deleteKept(_ entry: KernelKeptEntry) async {
        guard canDeleteKept(entry) else { return }
        reunion?.spare([entry.id])
        if let own = apart.holder(of: entry.id) { return await apart.delete(entry, from: own) }
        let startedAt = epoch
        let place = keptShelf.remove(entry)
        do {
            if entry.isUnreadableDeposit, try await opensNow(entry) {
                guard epoch == startedAt else { return }
                keptShelf.putBack(entry, at: place)
                return await readShelf(fromStart: true)
            }
            try await openKeptFolder().delete(entry)
            guard epoch == startedAt else { return }
            apart.forgetStray(entry.id)
            await refresh()
            keptShelf.servedAtRead = status?.keptFolder?.itemCount
        } catch {
            guard epoch == startedAt else { return }
            keptShelf.putBack(entry, at: place)
            handle(error)
            if epoch == startedAt, shelfMissesItsKey { await readShelf(fromStart: true) }
        }
    }
}
