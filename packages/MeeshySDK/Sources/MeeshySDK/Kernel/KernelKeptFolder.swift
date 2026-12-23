import CryptoKit
import Foundation

/// Une ligne du dossier : jamais le corps entier, qui se relit à l'ouverture. Aucune ligne n'est écartée en silence.
public struct KernelKeptEntry: Equatable, Identifiable, Sendable, KernelKeptPrivate {
    public enum Summary: Equatable, Sendable {
        /// `excerpt` : le début du texte dans la langue du lecteur ; `nil` pour un message sans texte.
        case message(author: String, sentAt: String, messageType: String, excerpt: String?, pieceCount: Int)
        /// « Élément d'une version plus récente, mets Meeshy à jour ».
        case newer
        /// « Élément illisible ».
        case unreadable
    }

    public let id: String
    public let createdAt: Date
    public let summary: Summary
    let clientItemId: String

    public init(id: String, createdAt: Date, summary: Summary, clientItemId: String) {
        self.id = id
        self.createdAt = createdAt
        self.summary = summary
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
    /// Le portillon a refusé juste avant la validation : rien n'est gardé.
    case refused(KernelKeptRefusal)
}

/// Le dossier des messages gardés, OUVERT : sa clé et une session du coffre, tenues par l'app et rendues ici. Aucune
/// clé n'est écrite, aucun état n'est retenu. `isInside` dit si l'on est toujours dans le Kernel : elle se relit avant
/// chaque part et avant la validation, et sa réponse `false` lève `KernelKeptFolder.Left`.
///
/// Rien ne s'efface sur la parole de la passerelle : une ligne illisible se montre, seul `delete` en retire une.
public struct KernelKeptFolder: Sendable {
    /// Le Kernel a été quitté pendant l'opération : ce qu'elle rapporte est jeté.
    public struct Left: Error, Equatable {}

    private static let excerptLength = 200

    private let key: SymmetricKey
    private let session: String
    private let service: any KernelKeptServiceProviding
    private let isInside: @Sendable () async -> Bool

    public init(key: SymmetricKey, session: String, service: any KernelKeptServiceProviding = KernelService.shared,
                isInside: @escaping @Sendable () async -> Bool) {
        self.key = key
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
                                 service: any KernelKeptServiceProviding = KernelService.shared) async throws -> SymmetricKey {
        let wrapped = try KernelCrypto.wrapCategoryKey(KernelCrypto.randomKey(), with: masterKey, category: KernelKept.folder)
        let held = try await service.ensureKeptFolder(wrappedKey: wrapped, session: session)
        return try KernelCrypto.unwrapCategoryKey(held, with: masterKey, category: KernelKept.folder)
    }

    // MARK: Garder

    /// Garde `draft`. `recheck` relit `KernelKeptGate` sur l'état LOCAL juste avant la validation : un message supprimé
    /// pendant l'envoi n'est pas gardé, et son dépôt est retiré. Un échec se rejoue avec le MÊME brouillon.
    public func keep(_ draft: KernelKeptDraft, progress: @Sendable (Double) -> Void = { _ in },
                     recheck: @Sendable () async -> KernelKeptRefusal?) async throws -> KernelKeptOutcome {
        let plainSize = draft.content.size
        let deposit = KernelKeptDeposit(
            clientItemId: draft.clientItemId,
            encryptedManifest: try KernelCrypto.sealManifestJSON(draft.manifestJSON, dek: draft.itemKey),
            wrappedDek: try KernelCrypto.wrapItemKey(draft.itemKey, categoryKey: key, clientItemId: draft.clientItemId),
            cipherSize: KernelCrypto.cipherSize(plainSize: plainSize),
            partCount: KernelCrypto.partCount(plainSize: plainSize)
        )
        try await stayInside()
        let created = try await service.createKeptItem(deposit, session: session)
        guard !created.isCommitted else { return .kept(id: created.id) }
        try await send(draft, as: created, progress: progress)
        let refusal = await recheck()
        try await stayInside()
        if let refusal {
            // Un dépôt jamais validé que la passerelle ne retire pas ici, elle le balaie d'elle-même sous 24 heures.
            try? await service.deleteItem(itemId: created.id, session: session)
            return .refused(refusal)
        }
        try await service.commitItem(itemId: created.id, session: session)
        return .kept(id: created.id)
    }

    /// Les parts se scellent sous la clé que la passerelle TIENT pour cet élément, relue dans l'enveloppe qu'elle rend.
    private func send(_ draft: KernelKeptDraft, as created: KernelKeptCreated, progress: @Sendable (Double) -> Void) async throws {
        let dek = try KernelCrypto.unwrapItemKey(created.wrappedDek, categoryKey: key, clientItemId: draft.clientItemId)
        let count = KernelCrypto.partCount(plainSize: draft.content.size)
        for part in 0..<count {
            try Task.checkCancellation()
            let sealed = try KernelCrypto.sealPart(from: draft.content, part: part, dek: dek)
            try await stayInside()
            try await service.uploadPart(itemId: created.id, index: part, bytes: sealed, session: session)
            progress(Double(part + 1) / Double(count))
        }
    }

    // MARK: Lister, ouvrir

    /// Une page, de la plus récente à la plus ancienne. `preferredLanguages` : le prisme du lecteur, ordonné.
    public func page(after cursor: String? = nil, preferredLanguages: [String]) async throws -> KernelKeptPage {
        let rows = try await service.keptItems(cursor: cursor, session: session)
        let entries = rows.items.map { row in
            KernelKeptEntry(id: row.id, createdAt: row.createdAt,
                            summary: Self.summary(of: reading(row), preferredLanguages), clientItemId: row.clientItemId)
        }
        try await stayInside()
        return KernelKeptPage(entries: entries, nextCursor: rows.nextCursor == cursor ? nil : rows.nextCursor)
    }

    private static func summary(of reading: KernelKeptReading, _ preferredLanguages: [String]) -> KernelKeptEntry.Summary {
        switch reading {
        case .newer: return .newer
        case .unreadable: return .unreadable
        case .message(let message, _):
            let text = message.text?.served(preferredLanguages: preferredLanguages) ?? ""
            let isBlank = text.allSatisfy(\.isWhitespace)
            return .message(author: message.author.displayName, sentAt: message.sentAt, messageType: message.messageType,
                            excerpt: isBlank ? nil : String(text.prefix(excerptLength)), pieceCount: message.pieces.count)
        }
    }

    /// Une clé, un manifeste ou un corps refusés : illisible.
    private func reading(_ row: KernelKeptRow) -> KernelKeptReading {
        guard let dek = try? KernelCrypto.unwrapItemKey(row.wrappedDek, categoryKey: key, clientItemId: row.clientItemId),
              let json = try? KernelCrypto.openManifestJSON(row.encryptedManifest, dek: dek) else { return .unreadable }
        return KernelKept.read(json, partCount: row.partCount)
    }

    /// Relit l'élément entier. Une ligne servie pour un AUTRE élément est illisible.
    public func open(_ entry: KernelKeptEntry) async throws -> KernelKeptOpening {
        let row = try await service.keptItem(id: entry.id, session: session)
        let reading = reading(row)
        try await stayInside()
        guard row.id == entry.id, row.clientItemId == entry.clientItemId else { return .unreadable }
        switch reading {
        case .newer: return .newer
        case .unreadable: return .unreadable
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
        let dek = try KernelCrypto.unwrapItemKey(contents.row.wrappedDek, categoryKey: key, clientItemId: contents.row.clientItemId)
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

    // MARK: Supprimer

    /// Le seul geste qui efface un message gardé. Un élément déjà absent de la passerelle est supprimé.
    public func delete(_ entry: KernelKeptEntry) async throws {
        do {
            try await service.deleteItem(itemId: entry.id, session: session)
        } catch KernelServiceError.itemNotFound {
            return
        }
    }

    private func stayInside() async throws {
        guard await isInside() else { throw Left() }
    }
}
