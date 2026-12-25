import CryptoKit
import Foundation
import Testing
@testable import MeeshySDK

/// Rejoue `packages/shared/fixtures/kernel-crypto.vectors.json` (calculé par node:crypto, nonces fixés), que
/// le miroir Android (`apps/android/core/kernel`) rejoue aussi : un élément scellé sur un appareil s'ouvre sur l'autre.
struct KernelCryptoVectorsTests {

    private struct Kek: Decodable { let target: String; let keyHex: String }
    private struct OwnCategory: Decodable { let masterKeyHex: String; let categoryExportKeyHex: String; let category: String; let keyHex: String }
    private struct WrappedMaster: Decodable { let masterKeyHex: String; let kekTarget: String; let sealed: String }
    private struct WrappedCategory: Decodable { let categoryKeyHex: String; let category: String; let wrappingKeyHex: String; let sealed: String }
    private struct WrappedItem: Decodable { let dekHex: String; let clientItemId: String; let categoryKeyHex: String; let sealed: String }
    private struct Expected: Decodable {
        let name: String; let mimeType: String; let plainSize: Int; let width: Int; let height: Int
        let durationMs: Int; let thumbnailHex: String; let addedAtSecondsSince1970: Double; let source: String
    }
    private struct Manifest: Decodable { let dekHex: String; let sealed: String; let expected: Expected }
    private struct Segment: Decodable { let dekHex: String; let plainHex: String; let sealed: String }
    private struct Part: Decodable, Equatable { let sealedSize: Int; let sealedSha256Hex: String }
    private struct Content: Decodable { let plainSize: Int; let plainSha256Hex: String; let nonceHex: [String]; let parts: [Part] }
    private struct MultiSegment: Decodable { let dekHex: String; let plainPeriod: Int; let contents: [Content] }
    private struct Vectors: Decodable {
        let exportKeyHex: String
        let kek: [Kek]
        let ownCategoryWrappingKey: OwnCategory
        let wrappedMasterKey: WrappedMaster
        let wrappedCategoryKey: WrappedCategory
        let wrappedItemKey: WrappedItem
        let manifest: Manifest
        let singleSegmentPart: Segment
        let multiSegmentParts: MultiSegment
    }

    /// `packages/MeeshySDK/Tests/MeeshySDKTests/Kernel/…` : **5** composants à retirer pour atteindre `packages/`.
    private static func load() throws -> Vectors {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { url.deleteLastPathComponent() }
        let file = url.appendingPathComponent("shared/fixtures/kernel-crypto.vectors.json")
        return try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: file))
    }

    private static func bytes(_ hex: String) -> Data {
        var data = Data()
        var index = hex.startIndex
        while index < hex.endIndex {
            let next = hex.index(index, offsetBy: 2)
            data.append(UInt8(hex[index..<next], radix: 16) ?? 0)
            index = next
        }
        return data
    }

    private static func hex(_ key: SymmetricKey) -> String { key.withUnsafeBytes { Data($0) }.map { String(format: "%02x", $0) }.joined() }
    private static func key(_ hex: String) -> SymmetricKey { SymmetricKey(data: bytes(hex)) }

    @Test func kek_matchesTheOtherClients() throws {
        let v = try Self.load()
        for kek in v.kek {
            #expect(Self.hex(KernelCrypto.kek(exportKey: Self.bytes(v.exportKeyHex), target: kek.target)) == kek.keyHex)
        }
    }

    @Test func ownCategoryWrappingKey_matchesTheOtherClients() throws {
        let v = try Self.load().ownCategoryWrappingKey
        let key = KernelCrypto.ownCategoryWrappingKey(masterKey: Self.key(v.masterKeyHex), categoryExportKey: Self.bytes(v.categoryExportKeyHex), category: v.category)
        #expect(Self.hex(key) == v.keyHex)
    }

    @Test func keysSealedElsewhere_openHere() throws {
        let v = try Self.load()
        let kek = KernelCrypto.kek(exportKey: Self.bytes(v.exportKeyHex), target: v.wrappedMasterKey.kekTarget)
        #expect(Self.hex(try KernelCrypto.unwrapMasterKey(v.wrappedMasterKey.sealed, kek: kek)) == v.wrappedMasterKey.masterKeyHex)

        let ck = v.wrappedCategoryKey
        #expect(Self.hex(try KernelCrypto.unwrapCategoryKey(ck.sealed, with: Self.key(ck.wrappingKeyHex), category: ck.category)) == ck.categoryKeyHex)

        let dek = v.wrappedItemKey
        #expect(Self.hex(try KernelCrypto.unwrapItemKey(dek.sealed, categoryKey: Self.key(dek.categoryKeyHex), clientItemId: dek.clientItemId)) == dek.dekHex)
    }

    @Test func manifestSealedElsewhere_opensWithEveryValue() throws {
        let v = try Self.load().manifest
        let manifest = try KernelCrypto.openManifest(v.sealed, dek: Self.key(v.dekHex))
        #expect(manifest.name == v.expected.name)
        #expect(manifest.mimeType == v.expected.mimeType)
        #expect(manifest.plainSize == v.expected.plainSize)
        #expect(manifest.width == v.expected.width)
        #expect(manifest.height == v.expected.height)
        #expect(manifest.durationMs == v.expected.durationMs)
        #expect(manifest.thumbnail == Self.bytes(v.expected.thumbnailHex))
        #expect(manifest.addedAt.timeIntervalSince1970 == v.expected.addedAtSecondsSince1970)
        #expect(manifest.source == v.expected.source)
    }

    @Test func segmentSealedElsewhere_opensHere() throws {
        let v = try Self.load().singleSegmentPart
        let sealed = try #require(Data(base64URLKernel: v.sealed))
        #expect(try KernelCrypto.openParts([sealed], dek: Self.key(v.dekHex)) == Self.bytes(v.plainHex))
    }

    // MARK: - Un contenu de plusieurs segments (#23871)

    private static func sha256(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }

    /// Les segments que le fichier décrit, recomposés avec SES nonces : `sealPart` tire les siens.
    private static func segments(of content: Content, in vectors: MultiSegment) throws -> [Data] {
        let plain = Data((0..<content.plainSize).map { UInt8($0 % vectors.plainPeriod) })
        let last = content.nonceHex.count - 1
        return try content.nonceHex.enumerated().map { index, nonceHex in
            let start = index * KernelCrypto.segmentSize
            let segment = plain[start..<min(start + KernelCrypto.segmentSize, plain.count)]
            let aad = Data("seg:\(index):\(index == last ? 1 : 0):v1".utf8)
            let box = try AES.GCM.seal(segment, using: key(vectors.dekHex), nonce: AES.GCM.Nonce(data: bytes(nonceHex)), authenticating: aad)
            return try #require(box.combined)
        }
    }

    private static func parts(_ segments: [Data]) -> [Data] {
        stride(from: 0, to: segments.count, by: KernelCrypto.segmentsPerPart).map { first in
            segments[first..<min(first + KernelCrypto.segmentsPerPart, segments.count)].reduce(into: Data()) { $0.append($1) }
        }
    }

    @Test func severalSegmentsSealedElsewhere_openHere_wholeAndPartByPart() throws {
        let v = try Self.load().multiSegmentParts
        let dek = Self.key(v.dekHex)
        for content in v.contents {
            let parts = Self.parts(try Self.segments(of: content, in: v))
            #expect(parts.map { Part(sealedSize: $0.count, sealedSha256Hex: Self.sha256($0)) } == content.parts)
            #expect(KernelCrypto.partCount(plainSize: content.plainSize) == content.parts.count)

            #expect(Self.sha256(try KernelCrypto.openParts(parts, dek: dek)) == content.plainSha256Hex)
            var opened = Data()
            for (rank, part) in parts.enumerated() {
                opened.append(try KernelCrypto.openPart(part, part: rank, partCount: parts.count, dek: dek))
            }
            #expect(Self.sha256(opened) == content.plainSha256Hex)
        }
    }

    @Test func aSegmentTruncatedRemovedOrSwapped_opensNothing() throws {
        let v = try Self.load().multiSegmentParts
        let dek = Self.key(v.dekHex)
        for content in v.contents {
            let segments = try Self.segments(of: content, in: v)
            let last = try #require(segments.last)
            var swapped = segments
            swapped.swapAt(0, 1)
            for altered in [Array(segments.dropLast()) + [Data(last.dropLast())], Array(segments.dropLast()), swapped] {
                #expect(throws: (any Error).self) { try KernelCrypto.openParts(Self.parts(altered), dek: dek) }
            }
        }
    }
}
