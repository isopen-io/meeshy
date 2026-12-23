import CryptoKit
import Foundation
import Testing
@testable import MeeshySDK

/// Un message scellé par CHAQUE client s'ouvre sur tous : `packages/shared/fixtures/kernel-kept-sealed/<client>.json`.
/// `KERNEL_KEPT_SEALED_OUT=<dossier>` fait écrire à ce test ce que le SDK scelle lui-même.
struct KernelKeptCrossClientTests {

    struct Sealed: Codable {
        let masterKeyHex: String
        let wrappedFolderKey: String
        let clientItemId: String
        let wrappedDek: String
        let encryptedManifest: String
        let partCount: Int
        let parts: [String]
        let text: String
        let pieces: [String]
    }

    private static let text = "Rendez-vous à 8 h / « demain » 👋🏽 — العربية"
    private static let files = [Data((0..<1_000).map { UInt8(truncatingIfNeeded: $0 * 7) }), Data("voix".utf8)]

    private static func fixtures() -> URL {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("shared/fixtures/kernel-kept-sealed")
    }

    private static func seal() throws -> Sealed {
        let masterKey = KernelCrypto.randomKey(), folderKey = KernelCrypto.randomKey()
        let message = KeptSample.message(text, pieces: [KeptSample.piece("été/photo.jpg", preview: Data([0xfb, 0xff, 0xfe])), KeptSample.piece("voix.m4a")])
        let draft = try KeptSample.draft(message, files: files)
        let count = KernelCrypto.partCount(plainSize: draft.content.size)
        return Sealed(
            masterKeyHex: masterKey.withUnsafeBytes { $0.map { String(format: "%02x", $0) }.joined() },
            wrappedFolderKey: try KernelCrypto.wrapCategoryKey(folderKey, with: masterKey, category: KernelKept.folder),
            clientItemId: draft.clientItemId,
            wrappedDek: try KernelCrypto.wrapItemKey(draft.itemKey, categoryKey: folderKey, clientItemId: draft.clientItemId),
            encryptedManifest: try KernelCrypto.sealManifestJSON(draft.manifestJSON, dek: draft.itemKey),
            partCount: count,
            parts: try (0..<count).map { try KernelCrypto.sealPart(from: draft.content, part: $0, dek: draft.itemKey).base64URLEncodedKernel() },
            text: text,
            pieces: files.map { $0.base64URLEncodedKernel() }
        )
    }

    private static func expectOpens(_ sealed: Sealed, _ client: String) throws {
        let masterKey = SymmetricKey(data: Data(stride(from: 0, to: 64, by: 2).map { offset in
            let start = sealed.masterKeyHex.index(sealed.masterKeyHex.startIndex, offsetBy: offset)
            return UInt8(sealed.masterKeyHex[start..<sealed.masterKeyHex.index(start, offsetBy: 2)], radix: 16) ?? 0
        }))
        let folderKey = try KernelCrypto.unwrapCategoryKey(sealed.wrappedFolderKey, with: masterKey, category: KernelKept.folder)
        let dek = try KernelCrypto.unwrapItemKey(sealed.wrappedDek, categoryKey: folderKey, clientItemId: sealed.clientItemId)
        guard case .message(let message, let plainSize) = KernelKept.read(try KernelCrypto.openManifestJSON(sealed.encryptedManifest, dek: dek), partCount: sealed.partCount) else {
            Issue.record("\(client) : illisible")
            return
        }
        var plain = Data()
        for (rank, part) in sealed.parts.enumerated() {
            plain += try KernelCrypto.openPart(try #require(Data(base64URLKernel: part)), part: rank, partCount: sealed.partCount, dek: dek)
        }
        #expect(plain.count == plainSize)
        #expect(message.text?.content == sealed.text, "\(client)")
        #expect(message.pieces.map { plain.subdata(in: $0.offset..<$0.offset + $0.size).base64URLEncodedKernel() } == sealed.pieces, "\(client)")
        #expect(message.pieces.first?.name == "été/photo.jpg")
        #expect(message.pieces.first?.preview == Data([0xfb, 0xff, 0xfe]))
    }

    @Test("ce que chaque client a scellé s'ouvre ici")
    func opensEveryClient() throws {
        if let out = ProcessInfo.processInfo.environment["KERNEL_KEPT_SEALED_OUT"] {
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
            try encoder.encode(Self.seal()).write(to: URL(fileURLWithPath: out).appendingPathComponent("swift.json"))
        }
        for client in ["swift", "kotlin"] {
            let file = Self.fixtures().appendingPathComponent("\(client).json")
            try Self.expectOpens(try JSONDecoder().decode(Sealed.self, from: Data(contentsOf: file)), client)
        }
    }

    @Test("ce que le SDK scelle maintenant, il l'ouvre")
    func opensItsOwn() throws { try Self.expectOpens(try Self.seal(), "swift") }
}
