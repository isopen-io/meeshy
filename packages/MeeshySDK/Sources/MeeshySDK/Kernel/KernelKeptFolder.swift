import CryptoKit
import Foundation

/// Une ligne du dossier : jamais les fichiers ni le corps entier, qui se relisent à l'ouverture. Aucune ligne n'est écartée en silence.
public struct KernelKeptEntry: Equatable, Identifiable, Sendable, KernelKeptPrivate {
    public enum Summary: Equatable, Sendable, KernelKeptPrivate {
        /// `excerpt` : le début du texte dans la langue du lecteur ; `nil` pour un message sans texte.
        /// `conversationId`, `conversationTitle` : d'où il vient, et le nom qu'elle portait quand on l'a gardé.
        case message(author: String, sentAt: String, messageType: String, excerpt: String?, pieceCount: Int,
                     conversationId: String, conversationTitle: String?)
        /// Un signet : son contenu se lit en direct, jamais ici.
        case link(KernelKeptLink)
        /// « Élément d'une version plus récente, mets Meeshy à jour ».
        case newer
        /// « Élément illisible ».
        case unreadable
    }

    public let id: String
    public let createdAt: Date
    public let summary: Summary
    /// Ajouté sans code : le détail le dit.
    public let isDeposit: Bool
    /// Son objet, sa version et sa marque ; `nil` si rien ne les dit : illisible, plus récent, écriture douteuse.
    public let object: KernelObjectReading?
    /// Tout ce qu'une recherche lit d'un message, dans la langue du lecteur ; `nil` : ce n'en est pas un.
    public let searchText: String?
    let clientItemId: String

    public init(id: String, createdAt: Date, summary: Summary, clientItemId: String, isDeposit: Bool = false, object: KernelObjectReading? = nil,
                searchText: String? = nil) {
        self.id = id
        self.createdAt = createdAt
        self.summary = summary
        self.isDeposit = isDeposit
        self.object = object
        self.searchText = searchText
        self.clientItemId = clientItemId
    }
}

public struct KernelKeptPage: Sendable {
    public let entries: [KernelKeptEntry]
    /// `nil` : tout le dossier est lu.
    public let nextCursor: String?

    public init(entries: [KernelKeptEntry], nextCursor: String?) {
        self.entries = entries
        self.nextCursor = nextCursor
    }
}

public enum KernelKeptOpening: Sendable {
    case opened(KernelKeptContents)
    case link(KernelKeptLink)
    case newer
    case unreadable
}

/// Un message ouvert : son corps, et de quoi lire ses pièces par `KernelKeptFolder.read`.
public struct KernelKeptContents: Sendable, Identifiable, KernelKeptPrivate {
    public var id: String { row.id }
    public let message: KernelKeptMessage
    let row: KernelKeptRow
    let plainSize: Int

    public init(message: KernelKeptMessage, row: KernelKeptRow, plainSize: Int) {
        self.message = message
        self.row = row
        self.plainSize = plainSize
    }
}

public enum KernelKeptOutcome: Equatable, Sendable {
    case kept(id: String)
    /// L'app l'a reconnu dans le dossier avant de l'ajouter : rien de plus n'est gardé.
    case alreadyKept(id: String)
    /// Le portillon a refusé, ou le brouillon est d'un autre compte : le message n'est pas gardé. Un dépôt non validé peut
    /// rester scellé sur la passerelle (#21490).
    case refused(KernelKeptRefusal)
    /// L'app y a renoncé, ou ce brouillon ne porte plus rien : rien n'est gardé. Un dépôt non validé peut rester scellé sur la
    /// passerelle (#21490).
    case abandoned
    /// L'app y a renoncé, mais la validation était partie : la passerelle n'a pas répondu, à elle ou au retrait. On ne sait pas si
    /// le message est gardé ; la liste relue le dit. `KernelKeptFolder.abandon` réessaie le retrait.
    case unconfirmed
}

/// Le dossier des messages gardés, OUVERT : sa clé et une session du coffre, tenues par l'app et rendues ici. Aucune
/// clé n'est écrite, aucun état n'est retenu. `isInside` dit si l'on est toujours dans le Kernel : elle se relit avant
/// chaque part et avant la validation, et sa réponse `false` lève `KernelKeptFolder.Left`.
///
/// Rien ne s'efface sur la parole de la passerelle : une ligne illisible se montre, seul `delete` en retire une.
public struct KernelKeptFolder: Sendable, KernelKeptPrivate {
    /// Le Kernel a été quitté pendant l'opération : ce qu'elle rapporte est jeté.
    public struct Left: Error, Equatable {}

    /// La passerelle rend le curseur qu'on vient de lui donner : la suite de la liste ne se lira pas.
    public struct CursorRepeated: Error, Equatable {}

    private static let excerptLength = 200

    private let account: String
    /// Le nom que la passerelle lui donne : le dossier commun, ou celui d'un genre à part.
    let name: String
    let key: SymmetricKey
    let depositKey: KernelDepositKey?
    let session: String
    let service: any KernelKeptServiceProviding
    private let isInside: @concurrent @Sendable () async -> Bool

    /// `account` : le compte connecté ; un brouillon préparé pour un autre se refuse.
    /// `depositKey` : la clé prouvée du dossier, pour lire ce qui s'y est ajouté sans code.
    /// `name` : le dossier commun, sauf pour un genre à part (#26896).
    public init(account: String, name: String = KernelKept.folder, key: SymmetricKey, depositKey: KernelDepositKey? = nil, session: String,
                service: any KernelKeptServiceProviding = KernelService.shared,
                isInside: @escaping @concurrent @Sendable () async -> Bool) {
        self.account = account
        self.name = name
        self.key = key
        self.depositKey = depositKey
        self.session = session
        self.service = service
        self.isInside = isInside
    }

    // MARK: Clé du dossier

    /// La clé que l'ouverture du coffre enveloppe ; `nil` si le dossier n'en a pas encore, ou si elle ne s'ouvre pas —
    /// ce qui ne ferme pas le reste du coffre.
    public static func key(in grant: KernelSessionGrant, masterKey: SymmetricKey) -> SymmetricKey? {
        guard let wrapped = grant.folders?.first(where: { $0.folder == KernelKept.folder })?.wrappedKey else { return nil }
        return try? KernelCrypto.unwrapCategoryKey(wrapped, with: masterKey, category: KernelKept.folder)
    }

    /// La clé du dossier, posée s'il n'en a pas : au premier message gardé, tant que la clé maîtresse est en mémoire. La
    /// passerelle rend celle qui est EN PLACE, et c'est elle qui sert : un autre appareil a pu la poser le premier.
    public static func ensureKey(masterKey: SymmetricKey, session: String,
                                 service: any KernelKeptServiceProviding = KernelService.shared,
                                 isInside: @concurrent @Sendable () async -> Bool) async throws -> SymmetricKey {
        let wrapped = try KernelCrypto.wrapCategoryKey(KernelCrypto.randomKey(), with: masterKey, category: KernelKept.folder)
        let held = try await service.ensureKeptFolder(wrappedKey: wrapped, session: session)
        guard await isInside() else { throw Left() }
        return try KernelCrypto.unwrapCategoryKey(held, with: masterKey, category: KernelKept.folder)
    }

    /// La clé d'un dossier que l'accord d'ouverture ne portait pas : un autre appareil a pu le créer depuis. `nil` : le dossier
    /// n'existe pas, rien n'est créé. À appeler avant de dire la liste vide.
    public static func existingKey(masterKey: SymmetricKey, session: String,
                                   service: any KernelKeptServiceProviding = KernelService.shared,
                                   isInside: @concurrent @Sendable () async -> Bool) async throws -> SymmetricKey? {
        guard try await service.status().keptFolder?.ready == true else { return nil }
        return try await ensureKey(masterKey: masterKey, session: session, service: service, isInside: isInside)
    }

    // MARK: Garder

    /// Garde `draft`. `recheck` relit `KernelKeptGate` sur l'état LOCAL juste avant la validation, et de même à la reprise
    /// d'une validation restée sans réponse : un message supprimé entre-temps n'est pas gardé.
    ///
    /// Un échec se rejoue avec le MÊME brouillon tant que le Kernel reste ouvert ; sinon, `abandon`. Deux gardes du même
    /// brouillon n'en font qu'une. Annuler l'appelant retire le dépôt et lève `CancellationError` ; une fois la validation
    /// partie, elle va à son terme et le message se dit gardé.
    public func keep(_ draft: KernelKeptDraft, progress: @Sendable (Double) -> Void = { _ in },
                     recheck: @Sendable () async -> KernelKeptRefusal?) async throws -> KernelKeptOutcome {
        guard draft.account == account else {
            draft.discard()
            return .refused(.gone)
        }
        await draft.takeTurn()
        defer { draft.endTurn() }
        if let id = draft.keptId { return .kept(id: id) }
        guard let body = draft.body else { return await renounced(draft) }
        do {
            return try await deposit(draft, body, progress: progress, recheck: recheck)
        } catch {
            if draft.isAbandoned { return await renounced(draft) }
            if error is Left { draft.discard() }
            guard Task.isCancelled || error is CancellationError else { throw error }
            await withdraw(draft)
            if await !isInside() { draft.discard() }
            throw CancellationError()
        }
    }

    /// Renonce à `draft`, garde en cours comprise : son texte et sa clé quittent la mémoire, et son dépôt se retire. À appeler
    /// quand l'écran se ferme sans avoir gardé. Un message déjà gardé le reste, et se dit gardé : seul `delete` le retire.
    @discardableResult
    public func abandon(_ draft: KernelKeptDraft) async -> KernelKeptOutcome {
        draft.discard()
        await draft.takeTurn()
        defer { draft.endTurn() }
        if let id = draft.keptId { return .kept(id: id) }
        return await renounced(draft)
    }

    /// Dépose, envoie, relit le portillon, valide.
    private func deposit(_ draft: KernelKeptDraft, _ body: KernelKeptDraft.Body, progress: @Sendable (Double) -> Void,
                         recheck: @Sendable () async -> KernelKeptRefusal?) async throws -> KernelKeptOutcome {
        // Un retrait sans réponse a pu vider l'élément : il se termine avant tout nouveau dépôt.
        if draft.isWithdrawalUnsure { try await remove(draft) }
        let plainSize = body.content.size
        let deposit = KernelKeptDeposit(
            clientItemId: draft.clientItemId,
            encryptedManifest: try KernelCrypto.sealManifestJSON(body.manifestJSON, dek: body.itemKey),
            wrappedDek: try KernelCrypto.wrapItemKey(body.itemKey, categoryKey: key, clientItemId: draft.clientItemId),
            cipherSize: KernelCrypto.cipherSize(plainSize: plainSize),
            partCount: KernelCrypto.partCount(plainSize: plainSize)
        )
        try await goOn(draft)
        draft.origin.startsWithCode()
        // Hors d'atteinte de l'annulation : un dépôt créé sans réponse lue ne pourrait plus être retiré.
        let created = try await Task { [service, session] in try await service.createKeptItem(deposit, session: session) }.value
        draft.deposited(created.id, isValidated: created.isCommitted)
        if !created.isCommitted { try await send(draft, body, as: created, progress: progress) }
        let refusal = await recheck()
        try await goOn(draft)
        if let refusal {
            if created.isCommitted { try await remove(draft) } else { await withdraw(draft) }
            draft.discard()
            return .refused(refusal)
        }
        if !created.isCommitted {
            guard draft.commitSent() else { throw CancellationError() }
            try await Task { [service, session] in try await service.commitItem(itemId: created.id, session: session) }.value
        }
        return draft.kept(created.id) ? .kept(id: created.id) : await renounced(draft)
    }

    /// Les parts se scellent sous la clé que la passerelle TIENT pour cet élément, relue dans l'enveloppe qu'elle rend.
    private func send(_ draft: KernelKeptDraft, _ body: KernelKeptDraft.Body, as created: KernelKeptCreated,
                      progress: @Sendable (Double) -> Void) async throws {
        guard let held = created.wrappedDek else { throw KernelCrypto.Failure.malformed }
        let dek = try KernelCrypto.unwrapItemKey(held, categoryKey: key, clientItemId: draft.clientItemId)
        let count = KernelCrypto.partCount(plainSize: body.content.size)
        for part in 0..<count {
            try await goOn(draft)
            let sealed = try KernelCrypto.sealPart(from: body.content, part: part, dek: dek)
            try await goOn(draft)
            try await service.uploadPart(itemId: created.id, index: part, bytes: sealed, session: session)
            progress(Double(part + 1) / Double(count))
        }
    }

    /// Toujours dans le Kernel, ni annulé ni abandonné.
    private func goOn(_ draft: KernelKeptDraft) async throws {
        try await stayInside()
        try Task.checkCancellation()
        if draft.isAbandoned { throw CancellationError() }
    }

    /// Rien n'est gardé si la passerelle a retiré l'élément, ou si la validation n'est jamais partie. Il est gardé quand elle l'a
    /// dit validé et qu'aucun retrait n'a pu l'atteindre. Dans tout autre cas, on ne sait pas.
    private func renounced(_ draft: KernelKeptDraft) async -> KernelKeptOutcome {
        let id = draft.depositId
        if await withdraw(draft) { return .abandoned }
        guard let id else { return .abandoned }
        guard draft.isValidated, !draft.isWithdrawalUnsure else { return draft.mayBeKept ? .unconfirmed : .abandoned }
        draft.stays(id)
        return .kept(id: id)
    }

    /// Retire le dépôt. `false` : la passerelle ne l'a pas confirmé. Il a pu y rester, scellé, et absent de la liste s'il n'est
    /// pas validé ; aucun balayage ne l'efface encore (#21490).
    @discardableResult
    private func withdraw(_ draft: KernelKeptDraft) async -> Bool {
        do {
            try await remove(draft)
            return true
        } catch {
            return false
        }
    }

    /// Retire le dépôt de `draft`. Seule une session refusée prouve que rien n'a été touché : la passerelle la lit d'abord. Toute
    /// autre erreur laisse un doute.
    private func remove(_ draft: KernelKeptDraft) async throws {
        guard let id = draft.depositId else { return }
        try await Task {
            do {
                try await remove(id)
            } catch KernelServiceError.sessionRequired {
                throw KernelServiceError.sessionRequired
            } catch KernelServiceError.accountSessionExpired {
                throw KernelServiceError.accountSessionExpired
            } catch {
                draft.withdrawalUnanswered()
                throw error
            }
            draft.withdrawn()
        }.value
    }

    /// Hors d'atteinte de l'annulation. Un élément déjà absent de la passerelle est retiré.
    private func remove(_ id: String) async throws {
        try await Task { [service, session] in
            do {
                try await service.deleteItem(itemId: id, session: session)
            } catch KernelServiceError.itemNotFound {
                return
            }
        }.value
    }

    // MARK: Lister, ouvrir

    /// Une page, de la plus récente à la plus ancienne. `preferredLanguages` : le prisme du lecteur, ordonné.
    public func page(after cursor: String? = nil, preferredLanguages: [String]) async throws -> KernelKeptPage {
        let rows = try await service.keptItems(in: name, cursor: cursor, session: session)
        let entries = await entries(of: rows.items, preferredLanguages)
        try await stayInside()
        if let cursor, rows.nextCursor == cursor { throw CursorRepeated() }
        return KernelKeptPage(entries: entries, nextCursor: rows.nextCursor)
    }

    /// Hors du fil de l'appelant : la loi relit chaque manifeste entier.
    @concurrent func entries(of rows: [KernelKeptRow], _ preferredLanguages: [String]) async -> [KernelKeptEntry] {
        rows.map { row in
            let (reading, object) = manifest(of: row).map { KernelKept.open($0, partCount: row.partCount) } ?? (.unreadable, nil)
            return KernelKeptEntry(id: row.id, createdAt: row.createdAt, summary: Self.summary(of: reading, preferredLanguages),
                                   clientItemId: row.clientItemId, isDeposit: row.isDeposit, object: object,
                                   searchText: Self.searchText(of: reading, preferredLanguages))
        }
    }

    private static func searchText(of reading: KernelKeptReading, _ preferredLanguages: [String]) -> String? {
        guard case .message(let message, _) = reading else { return nil }
        return message.searchText(preferredLanguages: preferredLanguages)
    }

    private static func summary(of reading: KernelKeptReading, _ preferredLanguages: [String]) -> KernelKeptEntry.Summary {
        switch reading {
        case .newer: return .newer
        case .unreadable: return .unreadable
        case .link(let link): return .link(link)
        case .message(let message, _):
            let text = message.text?.served(preferredLanguages: preferredLanguages) ?? ""
            let isBlank = text.allSatisfy(\.isWhitespace)
            return .message(author: message.author.displayName, sentAt: message.sentAt, messageType: message.messageType,
                            excerpt: isBlank ? nil : String(text.prefix(excerptLength)), pieceCount: message.pieces.count,
                            conversationId: message.ref.conversationId, conversationTitle: message.ref.conversationTitle)
        }
    }

    /// `nil` : une clé ou un manifeste refusés, l'élément est illisible.
    private func manifest(of row: KernelKeptRow) -> Data? {
        (try? KernelCrypto.itemKey(of: row, folderKey: key, depositKey: depositKey)).flatMap { try? KernelCrypto.openManifestJSON(row.encryptedManifest, dek: $0) }
    }

    /// Relit l'élément entier. Une ligne servie pour un AUTRE élément est illisible.
    public func open(_ entry: KernelKeptEntry) async throws -> KernelKeptOpening {
        let row = try await service.keptItem(id: entry.id, session: session)
        let reading = manifest(of: row).map { KernelKept.read($0, partCount: row.partCount) } ?? .unreadable
        try await stayInside()
        guard row.id == entry.id, row.clientItemId == entry.clientItemId else { return .unreadable }
        switch reading {
        case .newer: return .newer
        case .unreadable: return .unreadable
        case .link(let link): return .link(link)
        case .message(let message, let plainSize):
            return .opened(KernelKeptContents(message: message, row: row, plainSize: plainSize))
        }
    }

    /// Les octets de `piece`, remis dans l'ordre à `sink`, part après part : seules les parts qui la portent se
    /// téléchargent. Chaque morceau est authentifié avant d'être remis ; si une erreur est levée ensuite, ce que `sink` a
    /// déjà écrit est à jeter.
    public func read(_ piece: KernelKeptPiece, of contents: KernelKeptContents, progress: @Sendable (Double) -> Void = { _ in },
                     into sink: @Sendable (Data) async throws -> Void) async throws {
        guard contents.message.pieces.contains(piece) else { throw KernelCrypto.Failure.malformed }
        let dek = try KernelCrypto.itemKey(of: contents.row, folderKey: key, depositKey: depositKey)
        let partBytes = KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize
        let count = KernelCrypto.partCount(plainSize: contents.plainSize)
        let start = piece.offset, end = piece.offset + piece.size
        let parts = start / partBytes...(end - 1) / partBytes
        for part in parts {
            try await stayInside()
            let sealed = try await service.downloadPart(itemId: contents.id, index: part, session: session)
            let plain = try KernelCrypto.openPart(sealed, part: part, partCount: count, dek: dek)
            let base = part * partBytes
            guard plain.count == min(partBytes, contents.plainSize - base) else { throw KernelCrypto.Failure.malformed }
            try await stayInside()
            try await sink(plain.subdata(in: max(start, base) - base..<min(end, base + plain.count) - base))
            progress(Double(part - parts.lowerBound + 1) / Double(parts.count))
        }
    }

    // MARK: Reconnaître

    /// `entry` tient-elle encore son contenu ? La passerelle a pu effacer les fichiers d'une ligne avant elle : le premier et le
    /// dernier se rouvrent.
    @concurrent public func stands(_ entry: KernelKeptEntry) async -> Bool {
        do {
            let row = try await service.keptItem(id: entry.id, session: session)
            guard row.id == entry.id, row.clientItemId == entry.clientItemId else { return false }
            let dek = try KernelCrypto.itemKey(of: row, folderKey: key, depositKey: depositKey)
            for part in Set([0, row.partCount - 1]).sorted() {
                let sealed = try await service.downloadPart(itemId: row.id, index: part, session: session)
                _ = try KernelCrypto.openPart(sealed, part: part, partCount: row.partCount, dek: dek)
                try await stayInside()
            }
            return true
        } catch {
            return false
        }
    }

    /// `entry` est-elle ce que `draft` garderait, à la date de garde près ? Qui ajoute sans code ne s'authentifie pas : sous le bon
    /// identifiant, une ligne peut porter un autre nom d'auteur ou d'autres octets. Son manifeste et tout son contenu se relisent donc. Un
    /// écart, un doute, un échec ou plus de `KernelObject.comparedUpTo` : non.
    @concurrent public func isCopy(_ entry: KernelKeptEntry, of draft: KernelKeptDraft) async -> Bool {
        guard let body = draft.body, let object = draft.object, body.content.size <= KernelObject.comparedUpTo else { return false }
        do {
            let row = try await service.keptItem(id: entry.id, session: session)
            try await stayInside()
            guard row.id == entry.id, row.clientItemId == entry.clientItemId, let json = manifest(of: row),
                  KernelKept.open(json, partCount: row.partCount).object?.object == object.object,
                  KernelKept.isSame(json, as: body.manifestJSON) else { return false }
            return try await holds(body.content, row)
        } catch {
            return false
        }
    }

    /// Le contenu de `row`, part après part, est-il `content` à l'octet près ?
    @concurrent private func holds(_ content: KernelKeptContent, _ row: KernelKeptRow) async throws -> Bool {
        let dek = try KernelCrypto.itemKey(of: row, folderKey: key, depositKey: depositKey)
        let partBytes = KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize
        let count = KernelCrypto.partCount(plainSize: content.size)
        guard row.partCount == count else { return false }
        for part in 0..<count {
            try await stayInside()
            let sealed = try await service.downloadPart(itemId: row.id, index: part, session: session)
            let start = part * partBytes
            guard try KernelCrypto.openPart(sealed, part: part, partCount: count, dek: dek)
                == content.read(offset: start, length: min(partBytes, content.size - start)) else { return false }
        }
        try await stayInside()
        return true
    }

    // MARK: Supprimer

    /// Le seul geste qui efface un message gardé. Un élément déjà absent de la passerelle est supprimé.
    public func delete(_ entry: KernelKeptEntry) async throws {
        try await remove(entry.id)
    }

    /// Retire ce que des ajouts sans code ont gardé de messages supprimés depuis. Rend ceux que la passerelle n'a plus.
    public func withdraw(due ids: [String]) async -> [String] {
        var gone: [String] = []
        for id in ids where (try? await remove(id)) != nil { gone.append(id) }
        return gone
    }

    func stayInside() async throws {
        guard await isInside() else { throw Left() }
    }
}
