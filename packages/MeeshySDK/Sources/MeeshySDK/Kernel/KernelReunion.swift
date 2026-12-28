import CryptoKit
import Foundation

/// Une ligne du Kernel, média ou élément gardé, telle que la passerelle la sert.
public protocol KernelFolderRow: KernelSealedRow, Sendable {
    var id: String { get }
    var partCount: Int { get }
    var encryptedManifest: String { get }
}

extension KernelKeptRow: KernelFolderRow {}

/// Une ligne ouverte telle que la liste la dit : son contenu n'a pas été relu.
public struct KernelReunionLine: Equatable, Sendable, KernelKeptPrivate {
    let line: KernelObjectLine
    let partCount: Int
    let size: Int

    /// Ajoutée par une app qui reconnaît les doublons.
    public var isMarked: Bool { line.reading?.mark == .held }
}

/// **Un objet, une copie** (#26487) : réunit les lignes d'un même objet dans UN dossier ouvert.
///
/// La loi (`KernelObjectLine.supersededBy`) DÉSIGNE. Ici, les deux lignes se relisent en entier sur la passerelle, une part à la fois et
/// sans rien écrire ; la loi se rejoue sur ce qui a été relu ; et la copie ne part que si celle qui reste a les mêmes octets et, sans
/// code, ne la contredit en rien. Un doute, un échec, une coupure ou la sortie du Kernel : les deux restent, jusqu'à une autre ouverture.
public struct KernelReunion: Sendable, KernelKeptPrivate {
    /// Ce que l'app sait à chaque instant.
    public struct Watch: Sendable {
        /// Toujours dans le Kernel, ce dossier ouvert ?
        let isInside: @concurrent @Sendable () async -> Bool
        /// Lue, envoyée, supprimée ou attendue ailleurs : elle ne part pas, et ne fait partir personne.
        let isBusy: @concurrent @Sendable (String) async -> Bool
        /// La première, copie de la seconde, peut-elle partir à cet instant ? À `true`, l'app ne la montre déjà plus : qui verrait encore
        /// deux copies pourrait supprimer l'autre, et tout perdre.
        let mayLeave: @concurrent @Sendable (String, String) async -> Bool
        /// Ce qu'une passe peut télécharger sur le réseau du moment ; `nil` : il ne compte pas.
        let meteredLimit: @concurrent @Sendable () async -> Int?

        public init(isInside: @escaping @concurrent @Sendable () async -> Bool, isBusy: @escaping @concurrent @Sendable (String) async -> Bool,
                    mayLeave: @escaping @concurrent @Sendable (String, String) async -> Bool,
                    meteredLimit: @escaping @concurrent @Sendable () async -> Int?) {
            self.isInside = isInside
            self.isBusy = isBusy
            self.mayLeave = mayLeave
            self.meteredLimit = meteredLimit
        }
    }

    /// Une ligne relue sur la passerelle, son contenu mis à part.
    private struct Head {
        let row: KernelKeptRow
        let dek: SymmetricKey
        let manifest: Data
        let size: Int
    }

    private struct Left: Error {}
    private struct Postponed: Error {}

    private let folder: String
    private let key: SymmetricKey
    private let depositKey: KernelDepositKey?
    private let session: String
    private let service: any KernelKeptServiceProviding
    private let watch: Watch

    /// `folder` : une `KernelCategory` ou `KernelKept.folder`, dont voici la clé et la clé d'ajout prouvée.
    public init(folder: String, key: SymmetricKey, depositKey: KernelDepositKey?, session: String,
                service: any KernelKeptServiceProviding = KernelService.shared, watch: Watch) {
        self.folder = folder
        self.key = key
        self.depositKey = depositKey
        self.session = session
        self.service = service
        self.watch = watch
    }

    // MARK: Ce qui se ressemble

    /// Les lignes de `rows` qui s'ouvrent, sans leur manifeste.
    @concurrent public func lines(of rows: [some KernelFolderRow]) async -> [KernelReunionLine] {
        rows.compactMap { row in
            guard !Task.isCancelled, let manifest = open(row)?.manifest, let size = Self.size(manifest, row.partCount) else { return nil }
            return KernelReunionLine(line: line(row, manifest, nil), partCount: row.partCount, size: size)
        }
    }

    /// Tout le dossier, page après page. `nil` : il ne s'est pas lu en entier, rien ne s'en conclut.
    @concurrent public func lines<Row: KernelFolderRow>(
        reading page: @concurrent @Sendable (String?) async throws -> (rows: [Row], next: String?)
    ) async -> [KernelReunionLine]? {
        var lines: [KernelReunionLine] = [], cursor: String?, seen: Set<String> = []
        repeat {
            guard (try? await stayInside()) != nil, let read = try? await page(cursor) else { return nil }
            lines += await self.lines(of: read.rows)
            if let next = read.next, !seen.insert(next).inserted { return nil }
            cursor = read.next
        } while cursor != nil
        return lines
    }

    /// Y a-t-il de quoi réunir ? Sans réseau.
    public func isNeeded(for lines: [KernelReunionLine]) -> Bool { !families(in: lines).isEmpty }

    /// Les lignes qui disent peut-être le même objet, dès que l'une porte sa marque : sans elle, rien ne part. Un média sans marque ne dit
    /// pas son contenu, seule sa taille le rapproche des autres. La plus légère d'abord ; une ligne servie deux fois n'en est qu'une.
    private func families(in served: [KernelReunionLine]) -> [[KernelReunionLine]] {
        var seen: Set<String> = []
        let lines = served.filter { seen.insert($0.line.id.lowercased()).inserted }
        let known = Dictionary(grouping: lines.filter { $0.line.reading != nil }) { $0.line.reading?.object }.values
        let marked = known.filter { $0.contains(where: \.isMarked) }
        let unread = folder == KernelKept.folder ? [:] : Dictionary(grouping: lines.filter { $0.line.reading == nil }, by: \.size)
        return marked.map { $0 + (unread[$0[0].size] ?? []) }.filter { $0.count > 1 }
            .sorted { ($0[0].size, $0[0].line.id) < ($1[0].size, $1[0].line.id) }
    }

    // MARK: Réunir

    /// Une passe sur tout le dossier. Ce qui n'est pas prouvé reste, sans un mot.
    @concurrent public func run(_ lines: [KernelReunionLine]) async {
        var downloaded = 0
        for family in families(in: lines) {
            do {
                try await settle(family, &downloaded)
            } catch is Postponed {
                continue
            } catch {
                return
            }
        }
    }

    private func settle(_ family: [KernelReunionLine], _ downloaded: inout Int) async throws {
        var served: [String: KernelReunionLine] = [:]
        for line in family where await !watch.isBusy(line.line.id) { served[line.line.id] = line }
        var lines = served.mapValues(\.line), heads: [String: Head] = [:], contents: [String: KernelContentDigests.Read] = [:]

        /// `true` : quelque chose s'est appris, la loi se rejoue. Ce qui ne se relit pas ne reste ni ne part.
        func reread(_ ids: [String]) async throws -> Bool {
            let unread = ids.filter { heads[$0] == nil && lines[$0] != nil }
            for id in unread {
                heads[id] = try await head(of: served[id])
                lines[id] = heads[id].map { line($0.row, $0.manifest, nil) }
            }
            return !unread.isEmpty
        }
        func rereadContents(_ ids: [String]) async throws -> Bool {
            let unread = ids.compactMap { contents[$0] == nil ? heads[$0] : nil }
            try await afford(unread.reduce(0) { $0 + $1.size }, after: downloaded)
            for head in unread {
                let read = try await content(of: head, &downloaded)
                contents[head.row.id] = read
                lines[head.row.id] = read.map { line(head.row, head.manifest, $0.content) }
            }
            return !unread.isEmpty
        }

        for line in family where line.line.reading == nil {
            if try await reread([line.line.id]) { _ = try await rereadContents([line.line.id]) }
        }
        for id in family.map(\.line.id) {
            // Celles qui contredisent cette ligne : une autre, moins bien placée, la vaut peut-être.
            var refused: Set<String> = []
            while let leaving = lines[id], let staying = leaving.supersededBy(among: lines.values.filter { !refused.contains($0.id) }) {
                if try await reread([id, staying.id]) { continue }
                guard let copy = heads[id], let original = heads[staying.id] else { break }
                // Qui ajoute sans code ne s'authentifie pas : sa ligne ne reste seule que si elle ne dit rien de plus ni d'autre.
                guard staying.withCode == true || KernelObjectReading.addsNothing(original.manifest, to: copy.manifest) else {
                    refused.insert(staying.id)
                    continue
                }
                if try await rereadContents([id, staying.id]) { continue }
                guard let mine = contents[id], let theirs = contents[staying.id], mine.originals == theirs.originals,
                      staying.withCode == true || theirs.others.isSubset(of: mine.others) else {
                    refused.insert(staying.id)
                    continue
                }
                guard try await withdraw(copy, for: original, &downloaded) else { break }
                lines[id] = nil
            }
        }
    }

    /// `false` : celle qui reste n'est plus celle qu'on a relue, ou l'une des deux sert ailleurs.
    private func withdraw(_ copy: Head, for original: Head, _ downloaded: inout Int) async throws -> Bool {
        guard let now = try await row(original.row.id), now.isSame(as: original.row), open(now)?.dek == original.dek,
              // La passerelle peut vider une ligne avant de l'effacer, en commençant par sa première part. Dehors, cette lecture s'arrête.
              try await plain(0, of: original, &downloaded) != nil else { return false }
        guard await watch.mayLeave(copy.row.id, original.row.id) else { return false }
        do {
            try await service.deleteItem(itemId: copy.row.id, session: session)
        } catch KernelServiceError.itemNotFound {
            // Déjà partie.
        }
        return true
    }

    /// Ce que le réseau du moment laisse télécharger.
    private func afford(_ size: Int, after downloaded: Int) async throws {
        if size > 0, let limit = await watch.meteredLimit(), downloaded + size > limit { throw Postponed() }
    }

    // MARK: Relire

    /// `nil` : la passerelle ne l'a plus.
    private func row(_ id: String) async throws -> KernelKeptRow? {
        do {
            return try await service.keptItem(id: id, session: session)
        } catch KernelServiceError.itemNotFound {
            return nil
        }
    }

    /// `nil` : elle ne s'ouvre pas, ou n'est plus celle de la liste.
    private func head(of listed: KernelReunionLine?) async throws -> Head? {
        try await stayInside()
        guard let listed, let row = try await row(listed.line.id), row.id == listed.line.id, row.clientItemId == listed.line.clientItemId,
              row.partCount == listed.partCount, let (dek, manifest) = open(row), Self.size(manifest, row.partCount) == listed.size else { return nil }
        return Head(row: row, dek: dek, manifest: manifest, size: listed.size)
    }

    /// TOUTES les parts d'une ligne, une à la fois. `nil` : il en manque, ou elles ne s'ouvrent pas. Toute autre erreur arrête la passe.
    private func content(of head: Head, _ downloaded: inout Int) async throws -> KernelContentDigests.Read? {
        guard var digests = KernelContentDigests(of: head.manifest, folder: folder, partCount: head.row.partCount) else { return nil }
        for part in 0..<head.row.partCount {
            try await stayInside()
            // Le Wi-Fi a pu se perdre depuis la part d'avant.
            try await afford(head.size - part * Self.partBytes, after: downloaded)
            guard let plain = try await plain(part, of: head, &downloaded) else { return nil }
            digests.add(plain, at: part * Self.partBytes)
        }
        return digests.finish()
    }

    private static let partBytes = KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize

    private func plain(_ part: Int, of head: Head, _ downloaded: inout Int) async throws -> Data? {
        let size = min(Self.partBytes, head.size - part * Self.partBytes)
        guard let sealed = try await sealedPart(part, of: head.row.id) else { return nil }
        downloaded += size
        // Rien ne se déchiffre une fois dehors.
        try await stayInside()
        guard let plain = try? KernelCrypto.openPart(sealed, part: part, partCount: head.row.partCount, dek: head.dek),
              plain.count == size else { return nil }
        return plain
    }

    /// `nil` : la passerelle répond qu'elle ne l'a pas.
    private func sealedPart(_ part: Int, of id: String) async throws -> Data? {
        do {
            return try await service.downloadPart(itemId: id, index: part, session: session)
        } catch KernelServiceError.itemNotFound, KernelServiceError.server(status: 404) {
            return nil
        }
    }

    private func open(_ row: some KernelFolderRow) -> (dek: SymmetricKey, manifest: Data)? {
        guard let dek = try? KernelCrypto.itemKey(of: row, folderKey: key, depositKey: depositKey),
              let manifest = try? KernelCrypto.openManifestJSON(row.encryptedManifest, dek: dek) else { return nil }
        return (dek, manifest)
    }

    /// `row` s'est ouverte : son origine est prouvée par l'enveloppe de sa clé.
    private func line(_ row: some KernelFolderRow, _ manifest: Data, _ content: String?) -> KernelObjectLine {
        KernelObjectLine(id: row.id, clientItemId: row.clientItemId, folder: folder, withCode: !row.isDeposit,
                         reading: KernelObjectReading(of: manifest, folder: folder, partCount: row.partCount, contentDigest: content))
    }

    /// La taille du contenu, si elle répond au nombre de parts servi.
    private static func size(_ manifest: Data, _ partCount: Int) -> Int? {
        struct Size: Decodable { let plainSize: Int }
        guard let size = try? JSONDecoder().decode(Size.self, from: manifest).plainSize, (0...KernelCrypto.maxPlainSize).contains(size),
              KernelCrypto.partCount(plainSize: size) == partCount else { return nil }
        return size
    }

    private func stayInside() async throws {
        try Task.checkCancellation()
        guard await watch.isInside() else { throw Left() }
    }
}

private extension KernelKeptRow {
    /// La même ligne : une conversion peut avoir changé l'enveloppe de sa clé, rien d'autre.
    func isSame(as other: KernelKeptRow) -> Bool {
        id == other.id && clientItemId == other.clientItemId && partCount == other.partCount && encryptedManifest == other.encryptedManifest
    }
}

/// Le contenu d'une ligne, réduit à des empreintes, part après part : celui d'un média en entier, chaque pièce d'un message.
struct KernelContentDigests {
    struct Read {
        /// Ce que l'auteur a envoyé, dans l'ordre.
        let originals: [Data]
        /// Les pistes traduites : la place et l'empreinte de chacune.
        let others: Set<[Data]>
        /// L'empreinte recalculée d'un média, que la loi confronte à sa marque.
        let content: String?
    }

    private var parts: [Data] = []
    private var pieces: [(piece: KernelKeptPiece, hash: SHA256)] = []
    private let isMedia: Bool

    /// `nil` : un élément gardé que cette app ne sait pas lire.
    init?(of manifest: Data, folder: String, partCount: Int) {
        isMedia = folder != KernelKept.folder
        guard !isMedia else { return }
        switch KernelKept.read(manifest, partCount: partCount) {
        case .message(let message, _): pieces = message.pieces.map { ($0, SHA256()) }
        case .link: break
        case .newer, .unreadable: return nil
        }
    }

    mutating func add(_ plain: Data, at base: Int) {
        if isMedia { parts.append(Data(SHA256.hash(data: plain))) }
        for index in pieces.indices {
            let start = pieces[index].piece.offset
            let shared = (start..<start + pieces[index].piece.size).clamped(to: base..<base + plain.count)
            guard !shared.isEmpty else { continue }
            pieces[index].hash.update(data: plain.dropFirst(shared.lowerBound - base).prefix(shared.count))
        }
    }

    /// `nil` : un média sans empreinte ne prouve rien.
    func finish() -> Read? {
        guard isMedia else {
            let read = pieces.map { (piece: $0.piece, digest: Data($0.hash.finalize())) }
            return Read(originals: read.filter { $0.piece.role == KernelKeptPiece.original }.map(\.digest),
                        others: Set(read.filter { $0.piece.role != KernelKeptPiece.original }.map { [Data("\($0.piece.offset)+\($0.piece.size)".utf8), $0.digest] }),
                        content: nil)
        }
        return (try? KernelObject.contentDigest(parts)).map { Read(originals: [Data($0.utf8)], others: [], content: $0) }
    }
}
