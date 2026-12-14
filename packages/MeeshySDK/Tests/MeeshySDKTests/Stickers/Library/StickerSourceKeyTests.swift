import Foundation
import Testing
@testable import MeeshySDK

/// **La clé de source d'un sticker a les deux formes que la passerelle admet, et elles seules (#23150).**
struct StickerSourceKeyTests {

    @Test func genmoji_keepsItsContentIdentifier() {
        let key = StickerSourceKey.genmoji(contentIdentifier: "A1B2-C3D4")
        #expect(key?.rawValue == "genmoji:A1B2-C3D4")
        #expect(key?.isGenmoji == true)
    }

    @Test func genmoji_outsideVisibleASCIIOrBounds_isRefused() {
        #expect(StickerSourceKey.genmoji(contentIdentifier: "") == nil)
        #expect(StickerSourceKey.genmoji(contentIdentifier: "avec espace") == nil)
        #expect(StickerSourceKey.genmoji(contentIdentifier: "é") == nil)
        #expect(StickerSourceKey.genmoji(contentIdentifier: String(repeating: "a", count: 201)) == nil)
        #expect(StickerSourceKey.genmoji(contentIdentifier: String(repeating: "a", count: 200)) != nil)
    }

    @Test func bytes_isTheLowercaseSHA256OfTheReceivedBytes() {
        let key = StickerSourceKey.bytes(Data("abc".utf8))
        #expect(key.rawValue == "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        #expect(key.isGenmoji == false)
    }

    @Test func rawValue_readsBothFormsAndNothingElse() {
        #expect(StickerSourceKey(rawValue: "genmoji:x") != nil)
        #expect(StickerSourceKey(rawValue: "sha256:" + String(repeating: "0", count: 64)) != nil)
        #expect(StickerSourceKey(rawValue: "sha256:" + String(repeating: "A", count: 64)) == nil)
        #expect(StickerSourceKey(rawValue: "sha256:abc") == nil)
        #expect(StickerSourceKey(rawValue: "kbd-0011") == nil)
    }

    @Test func localFileName_isAStableSafeFileName_neverTheKey() {
        let key = StickerSourceKey.genmoji(contentIdentifier: "../../etc/passwd")
        let name = key?.localFileName ?? ""
        #expect(name.hasPrefix("src-"))
        #expect(name.count == 4 + 64)
        #expect(!name.contains("/") && !name.contains("."))
        #expect(name == StickerSourceKey.genmoji(contentIdentifier: "../../etc/passwd")?.localFileName)
        #expect(name != StickerSourceKey.genmoji(contentIdentifier: "autre")?.localFileName)
    }

    @Test func codable_roundTrips_andRefusesAnInvalidKey() throws {
        let key = StickerSourceKey.bytes(Data([1, 2, 3]))
        let decoded = try JSONDecoder().decode(StickerSourceKey.self, from: JSONEncoder().encode(key))
        #expect(decoded == key)
        #expect(throws: DecodingError.self) { try JSONDecoder().decode(StickerSourceKey.self, from: Data("\"nope\"".utf8)) }
    }
}
