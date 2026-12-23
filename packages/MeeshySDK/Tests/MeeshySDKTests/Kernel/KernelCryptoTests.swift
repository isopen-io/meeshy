import CryptoKit
import Foundation
import Testing
@testable import MeeshySDK

struct KernelCryptoTests {

    private let exportKey = Data((0..<64).map { UInt8($0) })

    @Test func masterKey_roundTrips_underTheVaultKek_only() throws {
        let mk = KernelCrypto.randomKey()
        let kek = KernelCrypto.kek(exportKey: exportKey, target: "VAULT")
        let wrapped = try KernelCrypto.wrapMasterKey(mk, kek: kek)
        let opened = try KernelCrypto.unwrapMasterKey(wrapped, kek: kek)
        #expect(opened == mk)
        let otherKek = KernelCrypto.kek(exportKey: exportKey, target: "IMAGE")
        #expect(throws: KernelCrypto.Failure.authentication) { try KernelCrypto.unwrapMasterKey(wrapped, kek: otherKek) }
    }

    @Test func categoryKey_cannotBeReplayedAsAnotherCategory() throws {
        let mk = KernelCrypto.randomKey()
        let ck = KernelCrypto.randomKey()
        let wrapped = try KernelCrypto.wrapCategoryKey(ck, with: mk, category: "IMAGE")
        #expect(try KernelCrypto.unwrapCategoryKey(wrapped, with: mk, category: "IMAGE") == ck)
        #expect(throws: KernelCrypto.Failure.authentication) { try KernelCrypto.unwrapCategoryKey(wrapped, with: mk, category: "VIDEO") }
    }

    @Test func ownCodeCategory_needsBothTheMasterKeyAndTheCategoryCode() throws {
        let mk = KernelCrypto.randomKey()
        let catExport = Data(repeating: 9, count: 64)
        let key = KernelCrypto.ownCategoryWrappingKey(masterKey: mk, categoryExportKey: catExport, category: "DOCUMENT")
        let sameCodeOtherMk = KernelCrypto.ownCategoryWrappingKey(masterKey: KernelCrypto.randomKey(), categoryExportKey: catExport, category: "DOCUMENT")
        #expect(key != sameCodeOtherMk)
    }

    @Test func content_roundTrips_acrossSegmentsAndParts() throws {
        let dek = KernelCrypto.randomKey()
        let plain = Data((0..<(KernelCrypto.segmentSize * 8 + 123)).map { UInt8(truncatingIfNeeded: $0 &* 31) })
        let parts = try KernelCrypto.sealParts(plain, dek: dek)
        #expect(parts.count == KernelCrypto.partCount(plainSize: plain.count))
        #expect(parts.count == 2)
        #expect(parts.reduce(0) { $0 + $1.count } == KernelCrypto.cipherSize(plainSize: plain.count))
        #expect(try KernelCrypto.openParts(parts, dek: dek) == plain)
    }

    @Test func content_detectsTruncationAndReordering() throws {
        let dek = KernelCrypto.randomKey()
        let plain = Data(repeating: 7, count: KernelCrypto.segmentSize * 2 + 10)
        let sealed = try KernelCrypto.sealParts(plain, dek: dek)[0]
        let first = sealed.prefix(KernelCrypto.sealedSegmentSize)
        // Tronqué après le premier segment : le premier n'est pas marqué « dernier ».
        #expect(throws: KernelCrypto.Failure.authentication) { try KernelCrypto.openParts([Data(first)], dek: dek) }
        let second = sealed.dropFirst(KernelCrypto.sealedSegmentSize).prefix(KernelCrypto.sealedSegmentSize)
        var swapped = Data(second); swapped.append(first); swapped.append(sealed.suffix(from: sealed.startIndex + 2 * KernelCrypto.sealedSegmentSize))
        #expect(throws: KernelCrypto.Failure.authentication) { try KernelCrypto.openParts([swapped], dek: dek) }
    }

    @Test func emptyContent_isOneSealedSegment() throws {
        let dek = KernelCrypto.randomKey()
        let parts = try KernelCrypto.sealParts(Data(), dek: dek)
        #expect(parts.count == 1 && parts[0].count == KernelCrypto.sealOverhead)
        #expect(try KernelCrypto.openParts(parts, dek: dek).isEmpty)
    }

    @Test func manifest_roundTrips_andNeverLeaksTheName() throws {
        let dek = KernelCrypto.randomKey()
        let manifest = KernelManifest(name: "passeport.pdf", mimeType: "application/pdf", plainSize: 42)
        let sealed = try KernelCrypto.sealManifest(manifest, dek: dek)
        #expect(!sealed.contains("passeport"))
        #expect(try KernelCrypto.openManifest(sealed, dek: dek).name == "passeport.pdf")
    }

    @Test func base64URL_roundTrips_withoutPadding() {
        let data = Data([0xfb, 0xff, 0xfe, 0x00, 0x01])
        let encoded = data.base64URLEncodedKernel()
        #expect(!encoded.contains("=") && !encoded.contains("+") && !encoded.contains("/"))
        #expect(Data(base64URLKernel: encoded) == data)
    }

    /// Une part se scelle SEULE, sans le reste du contenu : la suite des parts
    /// scellées une à une s'ouvre en l'original, comme celle de `sealParts`.
    @Test func sealPart_oneByOne_opensLikeSealParts() throws {
        let dek = KernelCrypto.randomKey()
        let plain = Data((0..<(KernelCrypto.segmentSize * KernelCrypto.segmentsPerPart + 5)).map { UInt8(truncatingIfNeeded: $0 &* 7) })
        let count = KernelCrypto.partCount(plainSize: plain.count)
        #expect(count == 2)
        let parts = try (0..<count).map { try KernelCrypto.sealPart(plain, part: $0, dek: dek) }
        #expect(parts.map(\.count) == [KernelCrypto.segmentsPerPart * KernelCrypto.sealedSegmentSize, 5 + KernelCrypto.sealOverhead])
        #expect(try KernelCrypto.openParts(parts, dek: dek) == plain)
        #expect(try KernelCrypto.openParts(try KernelCrypto.sealParts(plain, dek: dek), dek: dek) == plain)
    }

    @Test func sealPart_ofAnEmptyContent_isOneSealedEmptySegment() throws {
        let dek = KernelCrypto.randomKey()
        let part = try KernelCrypto.sealPart(Data(), part: 0, dek: dek)
        #expect(try KernelCrypto.openParts([part], dek: dek) == Data())
    }

    @Test func sealPart_outOfRange_throws() {
        let dek = KernelCrypto.randomKey()
        #expect(throws: KernelCrypto.Failure.malformed) { try KernelCrypto.sealPart(Data([1]), part: 1, dek: dek) }
        #expect(throws: KernelCrypto.Failure.malformed) { try KernelCrypto.sealPart(Data([1]), part: -1, dek: dek) }
    }

    @Test func maxPlainSize_isWhatTheGatewayParts_canHold() {
        #expect(KernelCrypto.maxParts == 512)
        #expect(KernelCrypto.partCount(plainSize: KernelCrypto.maxPlainSize) == KernelCrypto.maxParts)
        #expect(KernelCrypto.partCount(plainSize: KernelCrypto.maxPlainSize + 1) == KernelCrypto.maxParts + 1)
    }

    /// Une clé déjà effacée ne scelle rien et ne s'enveloppe pas ; mêmes octets qu'avant pour toute autre clé.
    @Test func anErasedKey_sealsNothing_andIsNeverWrapped() throws {
        let key = KernelCrypto.randomKey()
        let erased = SymmetricKey(data: Data(count: 32))
        #expect(throws: KernelCrypto.Failure.malformed) { try KernelCrypto.sealPart(Data([1]), part: 0, dek: erased) }
        #expect(throws: KernelCrypto.Failure.malformed) { try KernelCrypto.wrapItemKey(erased, categoryKey: key, clientItemId: "a") }
        #expect(throws: KernelCrypto.Failure.malformed) { try KernelCrypto.wrapItemKey(key, categoryKey: erased, clientItemId: "a") }
        #expect(throws: KernelCrypto.Failure.malformed) { try KernelCrypto.wrapCategoryKey(erased, with: key, category: "IMAGE") }
        #expect(throws: KernelCrypto.Failure.malformed) { try KernelCrypto.wrapMasterKey(erased, kek: key) }
    }
}
