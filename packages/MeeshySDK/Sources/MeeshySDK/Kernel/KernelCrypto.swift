import CryptoKit
import Foundation

/// My Kernel — la cryptographie de l'appareil (conception § 5.3). Fonctions
/// PURES sur CryptoKit : aucune clé n'est écrite sur disque, aucun réseau.
///
/// ```
/// code ──OPAQUE──▶ export_key ──HKDF──▶ KEK(cible)
/// KEK(VAULT) ──AES-256-GCM──▶ MK (clé maîtresse, 256 bits, tirée ici)
/// MK ──▶ CK(catégorie)  hérité : CK scellée par MK
///                       code propre : CK scellée par HKDF(MK ‖ export_key(catégorie)),
///                       et une copie sous HKDF(MK) pour un code oublié (`KernelCrypto+Recovery`)
/// CK ──▶ DEK (une par élément) ──▶ manifeste + segments de 1 Mio
/// ```
///
/// Chaque scellement porte des données associées (AAD) qui nomment ce qu'il
/// scelle : une clé de catégorie ne se rejoue pas comme clé maîtresse, un
/// segment ne change ni de place ni de rang (dernier ou non), une DEK ne
/// passe pas d'un élément à l'autre.
public enum KernelCrypto {
    public static let version = 1
    /// Taille d'un segment EN CLAIR.
    public static let segmentSize = 1_048_576
    /// Surcoût AES-GCM d'un segment scellé (nonce 12 + tag 16).
    public static let sealOverhead = 28
    public static var sealedSegmentSize: Int { segmentSize + sealOverhead }
    /// Segments par part envoyée (7 × 1 Mio scellés < 8 Mio, la limite de la passerelle).
    public static let segmentsPerPart = 7
    /// Parts au plus par élément (`KERNEL_MAX_PARTS` de la passerelle).
    public static let maxParts = 512
    /// Le plus grand contenu EN CLAIR que la passerelle accepte : 512 parts de 7 Mio.
    public static var maxPlainSize: Int { maxParts * segmentsPerPart * segmentSize }

    public enum Failure: Error, Equatable {
        case malformed
        case authentication
    }

    static let salt = Data("meeshy-kernel/v1".utf8)

    // MARK: - Clés

    public static func randomKey() -> SymmetricKey { SymmetricKey(size: .bits256) }

    /// La KEK d'une porte (`VAULT` ou une catégorie) dérivée de l'export_key OPAQUE (64 octets).
    public static func kek(exportKey: Data, target: String) -> SymmetricKey {
        HKDF<SHA256>.deriveKey(
            inputKeyMaterial: SymmetricKey(data: exportKey),
            salt: salt,
            info: Data("kek:\(target)".utf8),
            outputByteCount: 32
        )
    }

    /// La clé qui scelle une clé de catégorie à code propre : il faut MK ET le code de la catégorie.
    public static func ownCategoryWrappingKey(masterKey: SymmetricKey, categoryExportKey: Data, category: String) -> SymmetricKey {
        var ikm = masterKey.withUnsafeBytes { Data($0) }
        ikm.append(categoryExportKey)
        defer { ikm.resetBytes(in: 0..<ikm.count) }
        return HKDF<SHA256>.deriveKey(
            inputKeyMaterial: SymmetricKey(data: ikm),
            salt: salt,
            info: Data("ck-own:\(category)".utf8),
            outputByteCount: 32
        )
    }

    // MARK: - Scellement de clés

    public static func wrapMasterKey(_ mk: SymmetricKey, kek: SymmetricKey) throws -> String {
        try seal(live(mk).withUnsafeBytes { Data($0) }, key: kek, aad: "mk:v\(version)").base64URLEncodedKernel()
    }

    public static func unwrapMasterKey(_ wrapped: String, kek: SymmetricKey) throws -> SymmetricKey {
        SymmetricKey(data: try open(try decode(wrapped), key: kek, aad: "mk:v\(version)"))
    }

    public static func wrapCategoryKey(_ ck: SymmetricKey, with key: SymmetricKey, category: String) throws -> String {
        try seal(live(ck).withUnsafeBytes { Data($0) }, key: key, aad: "ck:\(category):v\(version)").base64URLEncodedKernel()
    }

    public static func unwrapCategoryKey(_ wrapped: String, with key: SymmetricKey, category: String) throws -> SymmetricKey {
        SymmetricKey(data: try open(try decode(wrapped), key: key, aad: "ck:\(category):v\(version)"))
    }

    public static func wrapItemKey(_ dek: SymmetricKey, categoryKey: SymmetricKey, clientItemId: String) throws -> String {
        try seal(live(dek).withUnsafeBytes { Data($0) }, key: categoryKey, aad: "dek:\(clientItemId):v\(version)").base64URLEncodedKernel()
    }

    public static func unwrapItemKey(_ wrapped: String, categoryKey: SymmetricKey, clientItemId: String) throws -> SymmetricKey {
        SymmetricKey(data: try open(try decode(wrapped), key: categoryKey, aad: "dek:\(clientItemId):v\(version)"))
    }

    // MARK: - Manifeste

    public static func sealManifest(_ manifest: KernelManifest, dek: SymmetricKey) throws -> String {
        try sealManifestJSON(try JSONEncoder().encode(manifest), dek: dek)
    }

    public static func openManifest(_ sealed: String, dek: SymmetricKey) throws -> KernelManifest {
        try JSONDecoder().decode(KernelManifest.self, from: try openManifestJSON(sealed, dek: dek))
    }

    /// Le manifeste d'un média et son objet (#26485). Une écriture douteuse ôte l'objet, jamais le média. `contentDigest` : l'empreinte
    /// RECALCULÉE du contenu, quand l'appelant l'a ; elle l'emporte sur la marque.
    public static func openManifest(_ sealed: String, dek: SymmetricKey, folder: KernelCategory, partCount: Int,
                                    contentDigest: String? = nil) throws -> (manifest: KernelManifest, object: KernelObjectReading?) {
        let json = try openManifestJSON(sealed, dek: dek)
        return (try JSONDecoder().decode(KernelManifest.self, from: json),
                KernelObjectReading(of: json, folder: folder.rawValue, partCount: partCount, contentDigest: contentDigest))
    }

    /// Le manifeste d'un élément gardé (`KEPT`) : mêmes octets associés, un JSON que l'appelant compose et lit.
    static func sealManifestJSON(_ json: Data, dek: SymmetricKey) throws -> String {
        try seal(json, key: dek, aad: "manifest:v\(version)").base64URLEncodedKernel()
    }

    static func openManifestJSON(_ sealed: String, dek: SymmetricKey) throws -> Data {
        try open(try decode(sealed), key: dek, aad: "manifest:v\(version)")
    }

    // MARK: - Contenu en segments

    /// Nombre de segments d'un contenu de `plainSize` octets (au moins un, même vide).
    public static func segmentCount(plainSize: Int) -> Int {
        max(1, (plainSize + segmentSize - 1) / segmentSize)
    }

    public static func partCount(plainSize: Int) -> Int {
        let segments = segmentCount(plainSize: plainSize)
        return (segments + segmentsPerPart - 1) / segmentsPerPart
    }

    public static func cipherSize(plainSize: Int) -> Int {
        plainSize + segmentCount(plainSize: plainSize) * sealOverhead
    }

    public static func sealSegment(_ plain: Data, index: Int, isLast: Bool, dek: SymmetricKey) throws -> Data {
        try seal(plain, key: dek, aad: "seg:\(index):\(isLast ? 1 : 0):v\(version)")
    }

    public static func openSegment(_ sealed: Data, index: Int, isLast: Bool, dek: SymmetricKey) throws -> Data {
        try open(sealed, key: dek, aad: "seg:\(index):\(isLast ? 1 : 0):v\(version)")
    }

    /// Scelle un contenu en mémoire et le découpe en parts prêtes à l'envoi.
    /// Tout le contenu scellé tient en mémoire : un envoi préfère `sealPart`.
    public static func sealParts(_ plain: Data, dek: SymmetricKey) throws -> [Data] {
        try (0..<partCount(plainSize: plain.count)).map { try sealPart(plain, part: $0, dek: dek) }
    }

    /// Scelle la part `part` seule — les mêmes segments, aux mêmes rangs, que
    /// `sealParts` — pour qu'un envoi ne tienne qu'une part scellée à la fois.
    /// Sur un contenu projeté depuis son fichier, la mémoire reste bornée à une part.
    public static func sealPart(_ plain: Data, part: Int, dek: SymmetricKey) throws -> Data {
        let count = segmentCount(plainSize: plain.count)
        let first = part * segmentsPerPart
        guard part >= 0, first < count else { throw Failure.malformed }
        let last = min(first + segmentsPerPart, count)
        var sealed = Data()
        sealed.reserveCapacity((last - first) * sealedSegmentSize)
        for index in first..<last {
            let start = plain.startIndex + index * segmentSize
            let end = min(start + segmentSize, plain.endIndex)
            sealed.append(try sealSegment(plain[start..<end], index: index, isLast: index == count - 1, dek: dek))
        }
        return sealed
    }

    /// Scelle la part `part` d'un contenu lu par fenêtres : la mémoire reste bornée à une part, quelle que soit la source.
    static func sealPart(from source: some KernelPlainSource, part: Int, dek: SymmetricKey) throws -> Data {
        let count = segmentCount(plainSize: source.size)
        let first = part * segmentsPerPart
        guard part >= 0, first < count else { throw Failure.malformed }
        var sealed = Data()
        for index in first..<min(first + segmentsPerPart, count) {
            let start = index * segmentSize
            let plain = try source.read(offset: start, length: min(segmentSize, source.size - start))
            sealed.append(try sealSegment(plain, index: index, isLast: index == count - 1, dek: dek))
        }
        return sealed
    }

    /// Ouvre les parts dans l'ordre, sans les concaténer. Échoue si un segment manque,
    /// est déplacé, ou si le contenu a été tronqué (le dernier porte son rang) ; une
    /// part qui n'est pas la dernière se termine sur une frontière de segment.
    public static func openParts(_ parts: [Data], dek: SymmetricKey) throws -> Data {
        guard let lastPart = parts.indices.last, !parts[lastPart].isEmpty else { throw Failure.malformed }
        var plain = Data()
        plain.reserveCapacity(parts.reduce(0) { $0 + $1.count })
        var index = 0
        for (rank, part) in parts.enumerated() {
            let isLastPart = rank == lastPart
            guard isLastPart || part.count % sealedSegmentSize == 0 else { throw Failure.malformed }
            try forEachSegment(of: part, isLastPart: isLastPart) { sealed, isLast in
                plain.append(try openSegment(sealed, index: index, isLast: isLast, dek: dek))
                index += 1
            }
        }
        return plain
    }

    /// Ouvre la part `part` SEULE, dès qu'elle arrive (#25159) : ses segments portent les
    /// rangs que `sealPart` leur a donnés. Une part qui n'est pas la dernière est pleine —
    /// sans quoi un segment retiré au milieu décalerait le reste sans qu'aucun rang le voie.
    public static func openPart(_ sealed: Data, part: Int, partCount: Int, dek: SymmetricKey) throws -> Data {
        guard partCount >= 1, part >= 0, part < partCount, !sealed.isEmpty else { throw Failure.malformed }
        let isLastPart = part == partCount - 1
        let fullPart = segmentsPerPart * sealedSegmentSize
        guard sealed.count <= fullPart, isLastPart || sealed.count == fullPart else { throw Failure.malformed }
        var plain = Data()
        plain.reserveCapacity(sealed.count)
        var index = part * segmentsPerPart
        try forEachSegment(of: sealed, isLastPart: isLastPart) { segment, isLast in
            plain.append(try openSegment(segment, index: index, isLast: isLast, dek: dek))
            index += 1
        }
        return plain
    }

    /// Les segments scellés d'une part, dans l'ordre ; seul le dernier segment de la
    /// dernière part est « dernier ».
    private static func forEachSegment(of part: Data, isLastPart: Bool,
                                       _ body: (Data, Bool) throws -> Void) rethrows {
        var offset = part.startIndex
        while offset < part.endIndex {
            let end = min(offset + sealedSegmentSize, part.endIndex)
            try body(part[offset..<end], isLastPart && end == part.endIndex)
            offset = end
        }
    }

    // MARK: - Primitives

    static func seal(_ plain: Data, key: SymmetricKey, aad: String) throws -> Data {
        let box = try AES.GCM.seal(plain, using: live(key), authenticating: Data(aad.utf8))
        guard let combined = box.combined else { throw Failure.malformed }
        return combined
    }

    /// Une clé déjà effacée ne scelle rien et ne s'enveloppe pas.
    static func live(_ key: SymmetricKey) throws -> SymmetricKey {
        guard key.withUnsafeBytes({ $0.contains { $0 != 0 } }) else { throw Failure.malformed }
        return key
    }

    static func open(_ sealed: Data, key: SymmetricKey, aad: String) throws -> Data {
        guard sealed.count >= sealOverhead else { throw Failure.malformed }
        do {
            let box = try AES.GCM.SealedBox(combined: sealed)
            return try AES.GCM.open(box, using: key, authenticating: Data(aad.utf8))
        } catch {
            throw Failure.authentication
        }
    }

    static func decode(_ base64URL: String) throws -> Data {
        guard let data = Data(base64URLKernel: base64URL) else { throw Failure.malformed }
        return data
    }
}

/// Ce que le serveur ne voit jamais : le nom, le type, les dimensions, la
/// durée, la vignette. Scellé sous la DEK de l'élément.
public struct KernelManifest: Codable, Sendable, Equatable {
    public let name: String
    public let mimeType: String
    public let plainSize: Int
    public let width: Int?
    public let height: Int?
    public let durationMs: Int?
    /// Vignette JPEG (≤ 256 px), en base64 — absente pour un document sans aperçu.
    public let thumbnail: Data?
    public let addedAt: Date
    /// D'où vient l'élément (pellicule, fichiers, conversation, composer), pour le journal de l'utilisateur.
    public let source: String?
    /// La marque de l'objet (#26485). Elle ne se lit pas ici : `KernelObjectReading` la vérifie.
    let object: String?

    public init(name: String, mimeType: String, plainSize: Int, width: Int? = nil, height: Int? = nil,
                durationMs: Int? = nil, thumbnail: Data? = nil, addedAt: Date = Date(), source: String? = nil,
                object: KernelObject? = nil) {
        self.name = name
        self.mimeType = mimeType
        self.plainSize = plainSize
        self.width = width
        self.height = height
        self.durationMs = durationMs
        self.thumbnail = thumbnail
        self.addedAt = addedAt
        self.source = source
        self.object = object?.mark
    }

    /// Une marque mal typée vaut absente : elle ne coûte jamais un média.
    public init(from decoder: any Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        name = try fields.decode(String.self, forKey: .name)
        mimeType = try fields.decode(String.self, forKey: .mimeType)
        plainSize = try fields.decode(Int.self, forKey: .plainSize)
        width = try fields.decodeIfPresent(Int.self, forKey: .width)
        height = try fields.decodeIfPresent(Int.self, forKey: .height)
        durationMs = try fields.decodeIfPresent(Int.self, forKey: .durationMs)
        thumbnail = try fields.decodeIfPresent(Data.self, forKey: .thumbnail)
        addedAt = try fields.decode(Date.self, forKey: .addedAt)
        source = try fields.decodeIfPresent(String.self, forKey: .source)
        object = try? fields.decodeIfPresent(String.self, forKey: .object)
    }
}

extension Data {
    /// base64url sans bourrage — le format des messages OPAQUE et des clés scellées.
    public func base64URLEncodedKernel() -> String {
        base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    public init?(base64URLKernel string: String) {
        var s = string.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        let remainder = s.count % 4
        if remainder == 1 { return nil }
        if remainder > 0 { s.append(String(repeating: "=", count: 4 - remainder)) }
        self.init(base64Encoded: s)
    }
}
