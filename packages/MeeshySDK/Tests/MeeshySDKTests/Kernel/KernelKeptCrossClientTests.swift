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
        let body = try #require(draft.body)
        let count = KernelCrypto.partCount(plainSize: body.content.size)
        return Sealed(
            masterKeyHex: hex(masterKey.withUnsafeBytes { Data($0) }),
            wrappedFolderKey: try KernelCrypto.wrapCategoryKey(folderKey, with: masterKey, category: KernelKept.folder),
            clientItemId: draft.clientItemId,
            wrappedDek: try KernelCrypto.wrapItemKey(body.itemKey, categoryKey: folderKey, clientItemId: draft.clientItemId),
            encryptedManifest: try KernelCrypto.sealManifestJSON(body.manifestJSON, dek: body.itemKey),
            partCount: count,
            parts: try (0..<count).map { try KernelCrypto.sealPart(from: body.content, part: $0, dek: body.itemKey).base64URLEncodedKernel() },
            text: text,
            pieces: files.map { $0.base64URLEncodedKernel() }
        )
    }

    private static func expectOpens(_ sealed: Sealed, _ client: String) throws {
        let masterKey = SymmetricKey(data: bytes(sealed.masterKeyHex))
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
        for client in ["swift", "kotlin", "web", "swift-4kib", "kotlin-4kib"] {
            let file = Self.fixtures().appendingPathComponent("\(client).json")
            try Self.expectOpens(try JSONDecoder().decode(Sealed.self, from: Data(contentsOf: file)), client)
        }
    }

    @Test("ce que le SDK scelle maintenant, il l'ouvre")
    func opensItsOwn() throws { try Self.expectOpens(try Self.seal(), "swift") }

    // MARK: Deux parts

    /// Un contenu de DEUX parts pèse plus de 7 Mio : le fixture n'en garde que ce que son auteur a choisi, l'aléa et
    /// l'étiquette de chaque segment, et l'empreinte de chaque part. Le clair suit une règle connue ; le chiffré se recompose
    /// donc à l'octet près, et l'étiquette de l'auteur s'ouvre, ou non, sous le rang et la marque de fin que CE client calcule.
    struct TwoParts: Codable {
        let masterKeyHex: String
        let wrappedFolderKey: String
        let clientItemId: String
        let wrappedDek: String
        let encryptedManifest: String
        let partCount: Int
        let pieceSizes: [Int]
        let segments: [[String]]
        let partHashes: [String]
    }

    private static let part = KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize
    private static let pieceSizes = [part - 3, 10, 5]

    private static func piece(_ rank: Int, _ size: Int) -> Data {
        Data((0..<size).map { UInt8(truncatingIfNeeded: $0 * 31 + $0 / 251 + rank) })
    }

    private static func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }

    private static func bytes(_ hex: String) -> Data {
        let digits = Array(hex)
        return Data(stride(from: 0, to: digits.count, by: 2).map { UInt8(String(digits[$0...$0 + 1]), radix: 16) ?? 0 })
    }

    private static func hash(_ data: Data) -> String { hex(Data(SHA256.hash(data: data))) }

    private static func sealTwoParts() throws -> TwoParts {
        let masterKey = KernelCrypto.randomKey(), folderKey = KernelCrypto.randomKey()
        let message = KeptSample.message(text, pieces: pieceSizes.indices.map { KeptSample.piece("\($0).bin") })
        let draft = try KeptSample.draft(message, files: pieceSizes.enumerated().map { piece($0, $1) })
        let body = try #require(draft.body)
        let parts = try (0..<KernelCrypto.partCount(plainSize: body.content.size)).map {
            try KernelCrypto.sealPart(from: body.content, part: $0, dek: body.itemKey)
        }
        let sealedSegment = KernelCrypto.segmentSize + KernelCrypto.sealOverhead
        return TwoParts(
            masterKeyHex: hex(masterKey.withUnsafeBytes { Data($0) }),
            wrappedFolderKey: try KernelCrypto.wrapCategoryKey(folderKey, with: masterKey, category: KernelKept.folder),
            clientItemId: draft.clientItemId,
            wrappedDek: try KernelCrypto.wrapItemKey(body.itemKey, categoryKey: folderKey, clientItemId: draft.clientItemId),
            encryptedManifest: try KernelCrypto.sealManifestJSON(body.manifestJSON, dek: body.itemKey),
            partCount: parts.count,
            pieceSizes: pieceSizes,
            segments: parts.map { part in
                stride(from: 0, to: part.count, by: sealedSegment).map { from in
                    let segment = part.subdata(in: from..<min(from + sealedSegment, part.count))
                    return hex(segment.prefix(12) + segment.suffix(16))
                }
            },
            partHashes: parts.map(hash)
        )
    }

    /// Le chiffré du segment, à l'octet près : même clé, même aléa, même clair. L'étiquette reste celle de l'auteur.
    private static func recompose(_ plain: Data, seal: Data, dek: SymmetricKey) throws -> Data {
        let nonce = seal.prefix(12)
        return try nonce + AES.GCM.seal(plain, using: dek, nonce: AES.GCM.Nonce(data: nonce)).ciphertext + seal.suffix(16)
    }

    private static func expectTwoPartsOpen(_ sealed: TwoParts, _ client: String) throws {
        let folderKey = try KernelCrypto.unwrapCategoryKey(sealed.wrappedFolderKey, with: SymmetricKey(data: bytes(sealed.masterKeyHex)), category: KernelKept.folder)
        let dek = try KernelCrypto.unwrapItemKey(sealed.wrappedDek, categoryKey: folderKey, clientItemId: sealed.clientItemId)
        guard case .message(let message, let plainSize) = KernelKept.read(try KernelCrypto.openManifestJSON(sealed.encryptedManifest, dek: dek), partCount: sealed.partCount) else {
            Issue.record("\(client) : illisible")
            return
        }
        #expect(sealed.partCount == 2)
        #expect(message.pieces.map(\.size) == sealed.pieceSizes, "\(client)")

        var plain = Data(sealed.pieceSizes.enumerated().map { piece($0, $1) }.joined())
        plain += Data(count: plainSize - plain.count)
        let parts = try sealed.segments.enumerated().map { part, seals in
            try seals.enumerated().reduce(into: Data()) { sealedPart, segment in
                let from = part * Self.part + segment.offset * KernelCrypto.segmentSize
                sealedPart += try recompose(plain.subdata(in: from..<min(from + KernelCrypto.segmentSize, plainSize)), seal: bytes(segment.element), dek: dek)
            }
        }
        #expect(parts.map(hash) == sealed.partHashes, "\(client)")
        let opened = try parts.enumerated().reduce(into: Data()) { $0 += try KernelCrypto.openPart($1.element, part: $1.offset, partCount: 2, dek: dek) }
        #expect(opened == plain, "\(client)")

        #expect(throws: (any Error).self) { try KernelCrypto.openPart(parts[1], part: 0, partCount: 1, dek: dek) }
        #expect(throws: (any Error).self) { try KernelCrypto.openPart(parts[0], part: 0, partCount: 1, dek: dek) }
        #expect(throws: (any Error).self) { try KernelCrypto.openPart(parts[0], part: 1, partCount: 2, dek: dek) }
    }

    @Test("deux parts scellées par chaque client s'ouvrent ici, dans leur ordre et jusqu'à leur fin")
    func opensTwoPartsOfEveryClient() throws {
        if let out = ProcessInfo.processInfo.environment["KERNEL_KEPT_SEALED_OUT"] {
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
            try encoder.encode(Self.sealTwoParts()).write(to: URL(fileURLWithPath: out).appendingPathComponent("swift-two-parts.json"))
        }
        for client in ["swift", "kotlin", "web"] {
            let file = Self.fixtures().appendingPathComponent("\(client)-two-parts.json")
            try Self.expectTwoPartsOpen(try JSONDecoder().decode(TwoParts.self, from: Data(contentsOf: file)), client)
        }
    }
}
