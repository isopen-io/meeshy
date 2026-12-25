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

    /// Vide ne se dit qu'une fois tout lu : une page sans ligne, suivie d'une autre, ne le prouve pas.
    var isKnownEmpty: Bool { entries?.isEmpty == true && cursor == nil && !hasFailed }

    /// Les puces que ces pages remplissent (#26081) : les liens des publications, ceux des communautés, tout le reste.
    enum Folder { case conversations, publications, communities }

    func entries(of folder: Folder) -> [KernelKeptEntry]? {
        entries?.filter { $0.folder == folder }
    }

    func isKnownEmpty(_ folder: Folder) -> Bool { entries(of: folder)?.isEmpty == true && cursor == nil && !hasFailed }

    /// La page suivante, à la suite : une ligne déjà là ne se double pas.
    mutating func append(_ page: KernelKeptPage) {
        let known = Set((entries ?? []).map(\.id))
        entries = (entries ?? []) + page.entries.filter { !known.contains($0.id) }
        cursor = page.nextCursor
    }
}

extension KernelKeptEntry {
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

    // MARK: - Clé

    /// Le dossier ouvert. Un dossier sans clé la reçoit ici, tant que la clé maîtresse est en mémoire.
    private func openKeptFolder() async throws -> KernelKeptFolder {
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
        let own = try ownSession()
        guard let key = keptKeyIfOpen else { throw KernelServiceError.sessionRequired }
        return KernelKeptFolder(account: own.account, key: key, depositKey: deposits.keys[KernelKept.folder], session: own.token,
                                service: keptService, isInside: insideSince(epoch))
    }

    /// Un autre appareil a pu créer le dossier depuis l'ouverture : la passerelle le dit, et rien ne se crée. `false` : il
    /// n'existe pas.
    private func findKeptFolder() async throws -> Bool {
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
            // Un brouillon dont la validation a pu partir garde son chemin : il se retrouverait lui-même.
            if parcel.subject != .message, !parcel.draft.mayBeKept,
               let held = await KernelLookup(folder: folder).link(parcel.messageId, in: parcel.subject.folder) {
                parcel.draft.discard()
                return .alreadyKept(id: held.id)
            }
            let recheck = parcel.recheck
            return try await folder.keep(parcel.draft, recheck: { await recheck() })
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

    // MARK: - Lister

    /// À l'arrivée sur la puce : rien ne se relit tant que le compte servi n'a pas bougé, et ce qui est lu reste affiché
    /// pendant la relecture.
    func openShelf() async {
        let served = status?.keptFolder?.itemCount
        guard keptShelf.entries == nil || keptKeyIfOpen == nil || keptShelf.servedAtRead != served else { return }
        await readShelf(fromStart: true)
    }

    func readShelf(fromStart: Bool) async {
        guard !keptShelf.isReading, fromStart || keptShelf.cursor != nil else { return }
        let startedAt = epoch
        keptShelf.isReading = true
        keptShelf.hasFailed = false
        defer { if epoch == startedAt { keptShelf.isReading = false } }
        do {
            // Vide ne se dit qu'une fois établi : sans clé en mémoire, la passerelle est relue d'abord.
            guard try await findKeptFolder() else {
                if epoch == startedAt { keptShelf = KernelKeptShelf(entries: []) }
                return
            }
            let folder = try await openKeptFolder()
            if fromStart { await deposits.withdraw(from: folder, account: sessionAccount) }
            let page = try await folder.page(after: fromStart ? nil : keptShelf.cursor, preferredLanguages: Self.readerLanguages)
            guard epoch == startedAt else { return }
            if fromStart {
                keptShelf.entries = nil
                keptShelf.servedAtRead = status?.keptFolder?.itemCount
            }
            keptShelf.append(page)
        } catch {
            guard epoch == startedAt, !Self.isCancellation(error) else { return }
            keptShelf.hasFailed = true
            if case KernelServiceError.sessionRequired = error { handle(error) }
        }
    }

    static var readerLanguages: [String] { ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .message) }

    // MARK: - Ouvrir, lire

    func openKept(_ entry: KernelKeptEntry) async throws -> KernelKeptOpening {
        try await openKeptFolder().open(entry)
    }

    /// Les octets d'une pièce, en mémoire : jamais écrits en clair sur le disque.
    func bytes(of piece: KernelKeptPiece, in contents: KernelKeptContents,
               progress: @escaping @MainActor (Double) -> Void = { _ in }) async throws -> Data {
        let buffer = KernelKeptBuffer()
        try await openKeptFolder().read(piece, of: contents, progress: { value in Task { @MainActor in progress(value) } },
                                        into: { await buffer.append($0) })
        return await buffer.data
    }

    // MARK: - Supprimer

    /// La ligne part tout de suite et revient si la passerelle refuse.
    func deleteKept(_ entry: KernelKeptEntry) async {
        let startedAt = epoch
        let place = keptShelf.entries?.firstIndex(of: entry)
        keptShelf.entries?.removeAll { $0.id == entry.id }
        do {
            try await openKeptFolder().delete(entry)
            guard epoch == startedAt else { return }
            await refresh()
            keptShelf.servedAtRead = status?.keptFolder?.itemCount
        } catch {
            guard epoch == startedAt else { return }
            if let place { keptShelf.entries?.insert(entry, at: min(place, keptShelf.entries?.count ?? 0)) }
            handle(error)
        }
    }
}
