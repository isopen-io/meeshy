import CryptoKit
import Foundation
import Testing
@testable import MeeshySDK

/// Rejoue `packages/shared/fixtures/kernel-kept.vectors.json`, que TypeScript, Swift et Kotlin lisent tous.
struct KernelKeptVectorsTests {

    private struct Vectors: Decodable {
        struct Read: Decodable { let label: String; let json: String; let partCount: Int; let expected: String; let body: StickerJSONValue? }
        struct Content: Decodable { let contentBytes: Int; let plainSize: Int? }
        struct Manifest: Decodable { let jsonBytes: Int; let paddedBytes: Int? }
        struct Parts: Decodable { let plainSize: Int; let partCount: Int }
        struct Limits: Decodable { let maxManifestJsonBytes: Int; let maxPlainSize: Int; let plainPartBytes: Int }
        struct Wrapped: Decodable { let sealed: String }
        struct SealedManifest: Decodable { let jsonBytes: Int; let sealed: String }
        struct SealedContent: Decodable { let plainSize: Int; let sealed: String; let alteredByteIndex: Int }
        struct Sealed: Decodable {
            let masterKeyHex: String; let folderKeyHex: String; let dekHex: String; let clientItemId: String
            let wrappedFolderKey: Wrapped; let wrappedItemKey: Wrapped; let manifest: SealedManifest; let content: SealedContent
        }
        struct Composition: Decodable { let piecesHex: [String]; let plainSize: Int; let sha256Hex: String }
        let limits: Limits
        let read: [Read]
        let paddedContent: [Content]
        let paddedManifest: [Manifest]
        let partCounts: [Parts]
        let sealed: Sealed
        let composition: Composition
    }

    /// `packages/MeeshySDK/Tests/MeeshySDKTests/Kernel/…` : **5** composants à retirer pour atteindre `packages/`.
    private static func load() throws -> Vectors {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { url.deleteLastPathComponent() }
        return try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url.appendingPathComponent("shared/fixtures/kernel-kept.vectors.json")))
    }

    private static func bytes(_ hex: String) -> Data {
        Data(stride(from: 0, to: hex.count, by: 2).map { offset in
            let start = hex.index(hex.startIndex, offsetBy: offset)
            return UInt8(hex[start..<hex.index(start, offsetBy: 2)], radix: 16) ?? 0
        })
    }

    private static func hex(_ bytes: some Sequence<UInt8>) -> String { bytes.map { String(format: "%02x", $0) }.joined() }
    private static func hex(_ key: SymmetricKey) -> String { key.withUnsafeBytes { hex($0) } }

    @Test("chaque lecture partagée rend la même issue et le même corps")
    func readings() throws {
        let vectors = try Self.load()
        #expect(vectors.read.count >= 56)
        for vector in vectors.read {
            switch KernelKept.read(Data(vector.json.utf8), partCount: vector.partCount) {
            case .newer: #expect(vector.expected == "newer", "\(vector.label)")
            case .unreadable: #expect(vector.expected == "unreadable", "\(vector.label)")
            case .link: Issue.record("un signet : \(vector.label)")
            case .message(let message, _):
                #expect(vector.expected == "ok", "\(vector.label)")
                let written = try JSONDecoder().decode(StickerJSONValue.self, from: JSONEncoder().encode(message))
                #expect(written == vector.body, "\(vector.label)")
            }
        }
    }

    @Test("les bornes et les paliers sont ceux du contrat")
    func laws() throws {
        let vectors = try Self.load()
        #expect(KernelKept.maxManifestJSONBytes == vectors.limits.maxManifestJsonBytes)
        #expect(KernelCrypto.maxPlainSize == vectors.limits.maxPlainSize)
        #expect(KernelCrypto.segmentSize * KernelCrypto.segmentsPerPart == vectors.limits.plainPartBytes)
        for row in vectors.paddedContent { #expect(KernelKept.paddedContentSize(row.contentBytes) == row.plainSize, "\(row.contentBytes)") }
        for row in vectors.paddedManifest { #expect(KernelKept.paddedManifestSize(row.jsonBytes) == row.paddedBytes, "\(row.jsonBytes)") }
        for row in vectors.partCounts { #expect(KernelCrypto.partCount(plainSize: row.plainSize) == row.partCount) }
    }

    @Test("ce qu'un autre client a scellé s'ouvre ici, et une part altérée est refusée")
    func sealedElsewhere() throws {
        let sealed = try Self.load().sealed
        let folderKey = try KernelCrypto.unwrapCategoryKey(sealed.wrappedFolderKey.sealed, with: SymmetricKey(data: Self.bytes(sealed.masterKeyHex)), category: KernelKept.folder)
        #expect(Self.hex(folderKey) == sealed.folderKeyHex)
        let dek = try KernelCrypto.unwrapItemKey(sealed.wrappedItemKey.sealed, categoryKey: folderKey, clientItemId: sealed.clientItemId)
        #expect(Self.hex(dek) == sealed.dekHex)

        let json = try KernelCrypto.openManifestJSON(sealed.manifest.sealed, dek: dek)
        #expect(json.count == sealed.manifest.jsonBytes)
        guard case .message = KernelKept.read(json, partCount: 1) else { Issue.record("illisible"); return }

        let part = try #require(Data(base64URLKernel: sealed.content.sealed))
        #expect(try KernelCrypto.openPart(part, part: 0, partCount: 1, dek: dek) == Data(count: sealed.content.plainSize))
        var altered = part
        altered[sealed.content.alteredByteIndex] ^= 1
        #expect(throws: KernelCrypto.Failure.authentication) { try KernelCrypto.openPart(altered, part: 0, partCount: 1, dek: dek) }
    }

    @Test("les pièces se suivent bout à bout puis des zéros, lues par n'importe quelle fenêtre")
    func composition() throws {
        let composition = try Self.load().composition
        let content = KernelKeptContent(files: composition.piecesHex.map { KernelDataSource(Self.bytes($0)) }, size: composition.plainSize)
        for window in [composition.plainSize, 7, 4_096] {
            var hash = SHA256()
            for offset in stride(from: 0, to: composition.plainSize, by: window) {
                hash.update(data: try content.read(offset: offset, length: min(window, composition.plainSize - offset)))
            }
            #expect(Self.hex(hash.finalize()) == composition.sha256Hex)
        }
    }

    /// La passerelle refuse toute autre forme (`isSealedKey`, `isClientItemId`, `kernel-kept-store.ts`).
    @Test("chaque clé scellée ici a la forme que la passerelle exige")
    func sealedShape() throws {
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")
        for _ in 0..<200 {
            let key = KernelCrypto.randomKey(), wrapping = KernelCrypto.randomKey(), id = UUID().uuidString
            #expect(id.count <= 128 && id.unicodeScalars.allSatisfy(allowed.contains))
            for sealed in [try KernelCrypto.wrapMasterKey(key, kek: wrapping),
                           try KernelCrypto.wrapCategoryKey(key, with: wrapping, category: KernelKept.folder),
                           try KernelCrypto.wrapItemKey(key, categoryKey: wrapping, clientItemId: id)] {
                #expect(sealed.count == 80 && sealed.unicodeScalars.allSatisfy(allowed.contains))
            }
        }
    }
}
