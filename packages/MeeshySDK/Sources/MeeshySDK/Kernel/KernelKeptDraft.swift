import CryptoKit
import Foundation

/// Un contenu EN CLAIR lu par fenêtres : un fichier de plusieurs Gio se scelle part après part sans tenir en mémoire.
public protocol KernelPlainSource: Sendable {
    var size: Int { get }
    /// Exactement `length` octets à partir de `offset`.
    func read(offset: Int, length: Int) throws -> Data
}

/// Des octets en mémoire, ou projetés depuis un fichier (`Data(contentsOf:options: .mappedIfSafe)`).
public struct KernelDataSource: KernelPlainSource {
    private let data: Data

    public init(_ data: Data) { self.data = data }

    public var size: Int { data.count }

    public func read(offset: Int, length: Int) throws -> Data {
        guard offset >= 0, length >= 0, offset + length <= data.count else { throw KernelCrypto.Failure.malformed }
        return data.subdata(in: data.startIndex + offset..<data.startIndex + offset + length)
    }
}

/// Les pièces bout à bout, puis des zéros jusqu'à `size` : aucun clair n'est assemblé sur le disque.
struct KernelKeptContent: KernelPlainSource {
    let files: [any KernelPlainSource]
    let size: Int

    func read(offset: Int, length: Int) throws -> Data {
        var window = Data(count: length)
        let end = offset + length
        var start = 0
        for file in files {
            let from = max(offset, start), until = min(end, start + file.size)
            if from < until {
                let bytes = try file.read(offset: from - start, length: until - from)
                guard bytes.count == until - from else { throw KernelCrypto.Failure.malformed }
                window.replaceSubrange((from - offset)..<(until - offset), with: bytes)
            }
            start += file.size
            if start >= end { break }
        }
        return window
    }
}

/// L'issue d'une composition. Rien n'est encore parti.
public enum KernelKeptComposition: Sendable {
    case ready(KernelKeptDraft)
    /// Plus d'1 Mio de texte, ou plus de 3,5 Gio de fichiers : la garde se refuse, rien ne se tronque.
    case tooLarge
    /// Ce que l'app a donné ne se relirait pas.
    case invalid
}

/// Un message FIGÉ, prêt à être gardé. Son identifiant et sa clé naissent avec lui : un nouvel essai réutilise CETTE valeur
/// et renvoie donc exactement le même corps. Rien d'arrivé après n'y entre.
public struct KernelKeptDraft: Sendable, KernelKeptPrivate {
    private static let maxPreviews = 4

    public let clientItemId: String
    let itemKey: SymmetricKey
    let manifestJSON: Data
    let content: KernelKeptContent

    /// Fige `message`. `files` porte le contenu de chaque pièce, au même rang que `message.pieces` ; `offset` et `size` se
    /// calculent d'après eux. Quatre vignettes au plus ; elles partent toutes avant qu'un texte trop long soit refusé.
    public static func compose(_ message: KernelKeptMessage, files: [any KernelPlainSource], addedAt: Date = Date()) -> KernelKeptComposition {
        guard message.pieces.count == files.count, files.allSatisfy({ $0.size >= 1 }) else { return .invalid }
        guard files.allSatisfy({ $0.size <= KernelCrypto.maxPlainSize }),
              let plainSize = KernelKept.paddedContentSize(files.reduce(0) { $0 + $1.size }) else { return .tooLarge }
        var placed = message
        var offset = 0
        for (rank, file) in files.enumerated() {
            placed.pieces[rank].offset = offset
            placed.pieces[rank].size = file.size
            offset += file.size
        }
        do {
            let json = try manifest(keeping(maxPreviews, previewsOf: placed), plainSize: plainSize, addedAt: addedAt)
                ?? manifest(keeping(0, previewsOf: placed), plainSize: plainSize, addedAt: addedAt)
            guard let json else { return .tooLarge }
            guard case .message = KernelKept.read(json, partCount: KernelCrypto.partCount(plainSize: plainSize)) else { return .invalid }
            return .ready(KernelKeptDraft(clientItemId: UUID().uuidString, itemKey: KernelCrypto.randomKey(), manifestJSON: json,
                                          content: KernelKeptContent(files: files, size: plainSize)))
        } catch {
            return .invalid
        }
    }

    private static func keeping(_ limit: Int, previewsOf message: KernelKeptMessage) -> KernelKeptMessage {
        var kept = message
        var left = limit
        for rank in kept.pieces.indices where kept.pieces[rank].preview != nil {
            if left > 0 { left -= 1 } else { kept.pieces[rank].preview = nil }
        }
        return kept
    }

    private struct Manifest: Encodable {
        struct Kept: Encodable {
            let v = KernelKept.version
            let kind = KernelKept.kindMessage
            let body: KernelKeptMessage
        }

        let name = KernelKept.name
        let mimeType = KernelKept.mimeType
        let plainSize: Int
        /// En secondes depuis 2001, comme `KernelManifest`.
        let addedAt: Date
        let kept: Kept
        let pad: String
    }

    /// Le JSON bourré à son palier ; `nil` au-delà de la borne.
    private static func manifest(_ message: KernelKeptMessage, plainSize: Int, addedAt: Date) throws -> Data? {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        func json(pad: String) throws -> Data {
            try encoder.encode(Manifest(plainSize: plainSize, addedAt: addedAt, kept: .init(body: message), pad: pad))
        }
        let bare = try json(pad: "").count
        guard let padded = KernelKept.paddedManifestSize(bare) else { return nil }
        return try json(pad: String(repeating: " ", count: padded - bare))
    }
}
