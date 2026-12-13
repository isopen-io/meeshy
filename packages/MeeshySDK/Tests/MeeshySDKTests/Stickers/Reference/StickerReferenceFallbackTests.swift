import CoreGraphics
import Testing
@testable import MeeshySDK

/// Le repli qu'un sticker par référence écrit sur la scène : rien quand la passerelle projette l'`alt`, le repli
/// générique quand elle ne le peut pas — sans quoi un lecteur qui ne lit pas `ref` perdrait le sticker.
struct StickerReferenceFallbackTests {
    private static func pack(alt: String) throws -> StickerReference {
        .pack(try #require(PackStickerRef(pack: "chats-mignons", rev: 3, key: "carte", alt: alt)))
    }

    @Test func aShortAltIsLeftToTheGateway() throws {
        #expect(StorySticker.fallbackEmoji(for: try Self.pack(alt: "Mee rit")).isEmpty)
    }

    @Test func anAltOfSixteenUnitsIsStillProjected() throws {
        #expect(StorySticker.fallbackEmoji(for: try Self.pack(alt: String(repeating: "a", count: 16))).isEmpty)
    }

    @Test func aLongAltKeepsTheGenericFallback() throws {
        let ref = try Self.pack(alt: "Mee éclate de rire")
        #expect(StorySticker.fallbackEmoji(for: ref) == StorySticker.imageFallbackEmoji)
        let posed = StorySticker.posed(reference: ref, sourceLanguage: nil, at: .zero)
        #expect(posed.canvasEmoji == StorySticker.imageFallbackEmoji)
    }

    @Test func theProjectionCountsUtf16UnitsLikeTheGateway() {
        #expect(StorySticker.projectsAlt(String(repeating: "😀", count: 8)))
        #expect(!StorySticker.projectsAlt(String(repeating: "😀", count: 9)))
        #expect(!StorySticker.projectsAlt("   "))
    }
}
