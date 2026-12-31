import Foundation

/// Ce que dit un manifeste déchiffré : trois issues, jamais une perte muette.
public enum KernelKeptReading: Equatable, Sendable {
    case message(KernelKeptMessage, plainSize: Int)
    /// Une publication ou une communauté : un lien, jamais une copie.
    case link(KernelKeptLink)
    /// Écrit par une version plus récente : « mets Meeshy à jour ».
    case newer
    /// Déchiffré, mais mal formé.
    case unreadable
}

/// Un genre gardé à part, avec son propre code (#26896), miroir de `KERNEL_SEPARATE_FOLDERS`
/// (`packages/shared/types/kernel-kept.ts`). Le dossier n'existe que si son propriétaire l'a demandé.
public enum KernelSeparateFolder: String, CaseIterable, Sendable, Identifiable {
    case messages = "KEPT_MESSAGE"
    case publications = "KEPT_POST"
    case communities = "KEPT_COMMUNITY"

    public var id: String { rawValue }

    /// Ce qui se range ici. Un élément illisible, ou d'une version plus récente, ne dit pas son genre : il reste où il est.
    public func holds(_ summary: KernelKeptEntry.Summary) -> Bool {
        switch summary {
        case .message: return self == .messages
        case .link(let link):
            switch link.target {
            case .post: return self == .publications
            case .community: return self == .communities
            }
        case .newer, .unreadable: return false
        }
    }
}

/// Le contrat d'un élément gardé (#26055), miroir de `packages/shared/types/kernel-kept.ts` : ses bornes, ses paliers et
/// sa lecture. `v` et `kind` se lisent AVANT le corps ; un nul vaut absent ; un champ inconnu s'ignore.
public enum KernelKept {
    /// Le dossier des éléments gardés. Ce n'est PAS une `KernelCategory` : il n'a pas de code propre.
    public static let folder = "KEPT"
    public static let version = 1
    public static let maxManifestJSONBytes = 1_048_576
    static let name = "kept"
    static let mimeType = "application/vnd.meeshy.kept"
    static let kindMessage = "message"

    private static let textOnlyContentBytes = 4_096
    private static let smallestPiecesBytes = 65_536
    private static let smallestManifestBytes = 8_192

    /// 4 Kio sans pièce, sinon le plus petit 2^n × (4, 5, 6 ou 7) / 4 dès 64 Kio ; `nil` au-delà du plafond.
    public static func paddedContentSize(_ contentBytes: Int) -> Int? {
        guard contentBytes > 0 else { return textOnlyContentBytes }
        guard contentBytes <= KernelCrypto.maxPlainSize else { return nil }
        let top = powerOfTwo(from: smallestPiecesBytes, holding: contentBytes)
        let steps = top == smallestPiecesBytes ? [top] : (5...8).map { top / 8 * $0 }
        return steps.first { $0 >= contentBytes && $0 <= KernelCrypto.maxPlainSize }
    }

    /// La taille bourrée d'un JSON qui compte déjà `"pad":""` ; `nil` au-delà de la borne.
    public static func paddedManifestSize(_ jsonBytes: Int) -> Int? {
        jsonBytes > maxManifestJSONBytes ? nil : powerOfTwo(from: smallestManifestBytes, holding: jsonBytes)
    }

    private static func powerOfTwo(from smallest: Int, holding bytes: Int) -> Int {
        var size = smallest
        while size < bytes { size *= 2 }
        return size
    }

    /// Lit le JSON d'un manifeste. `partCount` : celui que la passerelle sert ; incohérent avec `plainSize`, l'élément est
    /// illisible.
    public static func read(_ json: Data, partCount: Int) -> KernelKeptReading {
        guard let value = try? JSONDecoder().decode(StickerJSONValue.self, from: json) else { return .unreadable }
        return read(value, partCount: partCount)
    }

    static func read(_ value: StickerJSONValue, partCount: Int) -> KernelKeptReading {
        do {
            let root = try KernelKeptFields(value)
            let kept = try root.child("kept")
            let version = try kept.int("v")
            let kind = try kept.string("kind")
            guard version >= 1 else { return .unreadable }
            guard version <= Self.version, [kindMessage, KernelKeptLink.kindPost, KernelKeptLink.kindCommunity].contains(kind) else { return .newer }
            _ = try (root.string("name"), root.string("mimeType"), root.double("addedAt"))
            let plainSize = try root.int("plainSize")
            guard (1...KernelCrypto.maxPlainSize).contains(plainSize),
                  partCount == KernelCrypto.partCount(plainSize: plainSize) else { return .unreadable }
            let body = try kept.child("body")
            if let link = try KernelKeptLink(reading: body, kind: kind) { return .link(link) }
            let message = try KernelKeptMessage(reading: body)
            return piecesHold(message.pieces, in: plainSize) ? .message(message, plainSize: plainSize) : .unreadable
        } catch {
            return .unreadable
        }
    }

    /// Bout à bout depuis 0, dans `plainSize` ; chaque piste traduite désigne son vocal d'origine.
    private static func piecesHold(_ pieces: [KernelKeptPiece], in plainSize: Int) -> Bool {
        var start = 0
        for piece in pieces {
            guard piece.offset == start, piece.size >= 1, piece.size <= plainSize - start else { return false }
            start += piece.size
            guard piece.role == KernelKeptPiece.translatedAudio else { continue }
            guard let of = piece.of, pieces.indices.contains(of), pieces[of].role == KernelKeptPiece.original else { return false }
        }
        return true
    }
}
