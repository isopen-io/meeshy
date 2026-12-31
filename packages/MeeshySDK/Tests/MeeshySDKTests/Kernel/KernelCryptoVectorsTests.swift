import CryptoKit
import Foundation
import Testing
@testable import MeeshySDK

/// Rejoue `packages/shared/fixtures/kernel-crypto.vectors.json` (calculé par node:crypto, nonces fixés), que
/// le miroir Android (`apps/android/core/kernel`) rejoue aussi : un élément scellé sur un appareil s'ouvre sur l'autre.
struct KernelCryptoVectorsTests {

    private struct Kek: Decodable { let target: String; let keyHex: String }
    private struct OwnCategory: Decodable { let masterKeyHex: String; let categoryExportKeyHex: String; let category: String; let keyHex: String }
    private struct Recovery: Decodable {
        let masterKeyHex: String; let folder: String; let epoch: Int; let wrappingKeyHex: String; let categoryKeyHex: String; let sealed: String
    }
    private struct WrappedMaster: Decodable { let masterKeyHex: String; let kekTarget: String; let sealed: String }
    private struct WrappedCategory: Decodable { let categoryKeyHex: String; let category: String; let wrappingKeyHex: String; let sealed: String }
    private struct WrappedItem: Decodable { let dekHex: String; let clientItemId: String; let categoryKeyHex: String; let sealed: String }
    private struct Expected: Decodable {
        let name: String; let mimeType: String; let plainSize: Int; let width: Int; let height: Int
        let durationMs: Int; let thumbnailHex: String; let addedAtSecondsSince1970: Double; let source: String
    }
    private struct Manifest: Decodable { let dekHex: String; let sealed: String; let expected: Expected }
    private struct Segment: Decodable { let dekHex: String; let plainHex: String; let sealed: String }
    private struct Empty: Decodable { let dekHex: String; let sealed: String }
    private struct Part: Decodable, Equatable { let sealedSize: Int; let sealedSha256Hex: String }
    private struct Content: Decodable { let plainSize: Int; let plainSha256Hex: String; let nonceHex: [String]; let parts: [Part] }
    private struct MultiSegment: Decodable { let dekHex: String; let plainPeriod: Int; let contents: [Content] }
    private struct Vectors: Decodable {
        let exportKeyHex: String
        let kek: [Kek]
        let ownCategoryWrappingKey: OwnCategory
        let recoveryKey: Recovery
        let wrappedMasterKey: WrappedMaster
        let wrappedCategoryKey: WrappedCategory
        let wrappedItemKey: WrappedItem
        let manifest: Manifest
        let singleSegmentPart: Segment
        let emptyPart: Empty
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

    @Test func recoveryKey_matchesTheOtherClients_andOpensForItsFolderAndEpochOnly() throws {
        let v = try Self.load().recoveryKey
        let masterKey = Self.key(v.masterKeyHex)
        #expect(Self.hex(try KernelCrypto.recoveryWrappingKey(masterKey: masterKey, folder: v.folder)) == v.wrappingKeyHex)
        #expect(Self.hex(try KernelCrypto.openRecoveryKey(v.sealed, masterKey: masterKey, folder: v.folder, epoch: v.epoch)) == v.categoryKeyHex)

        let mine = try KernelCrypto.sealRecoveryKey(Self.key(v.categoryKeyHex), masterKey: masterKey, folder: v.folder, epoch: v.epoch)
        #expect(mine.count == 80)
        #expect(Self.hex(try KernelCrypto.openRecoveryKey(mine, masterKey: masterKey, folder: v.folder, epoch: v.epoch)) == v.categoryKeyHex)

        #expect(throws: KernelCrypto.Failure.authentication) { try KernelCrypto.openRecoveryKey(v.sealed, masterKey: masterKey, folder: "IMAGE", epoch: v.epoch) }
        #expect(throws: KernelCrypto.Failure.authentication) { try KernelCrypto.openRecoveryKey(v.sealed, masterKey: masterKey, folder: v.folder, epoch: v.epoch + 1) }
        #expect(throws: KernelCrypto.Failure.authentication) { try KernelCrypto.openRecoveryKey(v.sealed, masterKey: KernelCrypto.randomKey(), folder: v.folder, epoch: v.epoch) }
        #expect(throws: KernelCrypto.Failure.authentication) { try KernelCrypto.unwrapCategoryKey(v.sealed, with: masterKey, category: v.folder) }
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

    @Test func emptyContentSealedElsewhere_opensHere_andIsRefusedWithoutItsSegment() throws {
        let v = try Self.load().emptyPart
        let sealed = try #require(Data(base64URLKernel: v.sealed))
        let dek = Self.key(v.dekHex)
        #expect(KernelCrypto.partCount(plainSize: 0) == 1)
        #expect(try KernelCrypto.openParts([sealed], dek: dek).isEmpty)
        #expect(try KernelCrypto.openPart(sealed, part: 0, partCount: 1, dek: dek).isEmpty)
        #expect(throws: KernelCrypto.Failure.malformed) { try KernelCrypto.openParts([Data()], dek: dek) }
        #expect(throws: KernelCrypto.Failure.malformed) { try KernelCrypto.openPart(Data(), part: 0, partCount: 1, dek: dek) }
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

    private static func openOneByOne(_ parts: [Data], dek: SymmetricKey) throws -> Data {
        try parts.enumerated().reduce(into: Data()) { plain, part in
            plain.append(try KernelCrypto.openPart(part.element, part: part.offset, partCount: parts.count, dek: dek))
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
            #expect(Self.sha256(try Self.openOneByOne(parts, dek: dek)) == content.plainSha256Hex)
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
                #expect(throws: (any Error).self) { try Self.openOneByOne(Self.parts(altered), dek: dek) }
            }
        }
    }

    /// Sans reste, tous les segments ont la même taille : seul leur rang refuse celui qui manque ou change de place.
    @Test func anExactMultiple_withoutItsLastSegmentOrSwapped_isRefusedByTheRankOfItsSegments() throws {
        let v = try Self.load().multiSegmentParts
        let dek = Self.key(v.dekHex)
        let full = v.contents.filter { $0.plainSize % KernelCrypto.segmentSize == 0 }
        #expect(!full.isEmpty)
        for content in full {
            let segments = try Self.segments(of: content, in: v)
            var firstTwoSwapped = segments
            firstTwoSwapped.swapAt(0, 1)
            var lastTwoSwapped = segments
            lastTwoSwapped.swapAt(segments.count - 2, segments.count - 1)
            for altered in [Array(segments.dropLast()), firstTwoSwapped, lastTwoSwapped] {
                let parts = Self.parts(altered)
                #expect(throws: KernelCrypto.Failure.authentication) { try KernelCrypto.openParts(parts, dek: dek) }
                #expect(throws: KernelCrypto.Failure.authentication) { try Self.openOneByOne(parts, dek: dek) }
            }
        }
    }

    /// Deux premières parts pleines de même taille, l'une seule, l'autre suivie d'une part : aucune ne s'ouvre à la place de l'autre.
    @Test func aFullPart_opensOnlyWithThePartCountItWasSealedFor() throws {
        let v = try Self.load().multiSegmentParts
        let dek = Self.key(v.dekHex)
        let full = v.contents.filter { $0.parts[0].sealedSize == KernelCrypto.segmentsPerPart * KernelCrypto.sealedSegmentSize }
        #expect(full.map(\.parts.count) == [2, 1])
        for content in full {
            let first = try #require(Self.parts(try Self.segments(of: content, in: v)).first)
            #expect(throws: KernelCrypto.Failure.authentication) {
                try KernelCrypto.openPart(first, part: 0, partCount: 3 - content.parts.count, dek: dek)
            }
        }
    }
}
