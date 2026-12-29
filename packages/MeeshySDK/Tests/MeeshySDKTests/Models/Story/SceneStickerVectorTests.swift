import Foundation
import Testing
@testable import MeeshySDK

/// **Les stickers de lien, de mention et de publication rejouent les vecteurs
/// PARTAGÉS** (#26804, #26805, #26806) —
/// `packages/shared/fixtures/scene-sticker/scene-sticker.vectors.json`, que les
/// lois TypeScript et le miroir Kotlin rejouent aussi.
struct SceneStickerVectorTests {

    private struct Vectors: Decodable {
        let linkStyles: [String]
        let nextLinkStyle: [Step]
        let typedLinks: [Typed]
        let content: [Content]
        let contentSlots: [ContentSlots]
        let mentionVariants: [Variant]
        let mentionCycle: [Cycle]
        let contentCard: [String: Double]
        let linkTitles: [LinkTitle]
        let linkPosedScale: [LinkScale]
    }

    private struct LinkTitle: Decodable {
        let label: String
        let slots: [String: String]
        let expected: String?
        enum CodingKeys: String, CodingKey { case label = "_label", slots, expected }
    }

    private struct LinkScale: Decodable {
        let label: String
        let slots: [String: String]
        let expected: Double
        enum CodingKeys: String, CodingKey { case label = "_label", slots, expected }
    }

    private struct Step: Decodable {
        let input: String
        let expected: String
    }

    private struct Typed: Decodable {
        struct Link: Decodable { let url: String; let host: String }
        let label: String
        let input: String
        let expected: Link?
        enum CodingKeys: String, CodingKey { case label = "_label", input, expected }
    }

    private struct Content: Decodable {
        struct Ref: Decodable { let postId: String; let type: String }
        let label: String
        let templateId: String?
        let slots: [String: String]
        let expected: Ref?
        enum CodingKeys: String, CodingKey { case label = "_label", templateId, slots, expected }
    }

    private struct ContentSlots: Decodable {
        let label: String
        let origin: String
        let type: String
        let postId: String
        let expected: [String: String]
        enum CodingKeys: String, CodingKey { case label = "_label", origin, type, postId, expected }
    }

    private struct Look: Decodable {
        let textStyle: String?
        let textColor: String?
        let backgroundHex: String?
        let frameShape: String?
        let frameBorderWidth: Double?
        let frameBorderColor: String?
        let textEffect: String?

        var model: SceneMentionLook {
            SceneMentionLook(textStyle: textStyle, textColor: textColor, backgroundHex: backgroundHex,
                             frameShape: frameShape, frameBorderWidth: frameBorderWidth,
                             frameBorderColor: frameBorderColor, textEffect: textEffect)
        }
    }

    private struct Variant: Decodable {
        let id: String
        let look: Look
    }

    private struct Cycle: Decodable {
        let label: String
        let look: Look
        let variant: String?
        let next: String
        enum CodingKeys: String, CodingKey { case label = "_label", look, variant, next }
    }

    private static func vectors() throws -> Vectors {
        let url = (0..<6).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
            .appendingPathComponent("shared/fixtures/scene-sticker/scene-sticker.vectors.json")
        return try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url))
    }

    @Test func linkStyles_followTheSharedOrder() throws {
        let vectors = try Self.vectors()
        #expect(SceneLinkStyle.ordered == vectors.linkStyles)
        #expect(vectors.nextLinkStyle.count == 7)
        for step in vectors.nextLinkStyle {
            #expect(SceneLinkStyle.next(after: step.input) == step.expected, "après \(step.input)")
        }
    }

    @Test func aTypedText_isALink_onlyWhenTheWholeTextIsOne() throws {
        let typed = try Self.vectors().typedLinks
        #expect(typed.count >= 35)
        for vector in typed {
            let link = SceneLink.recognized(in: vector.input)
            #expect(link?.url.absoluteString == vector.expected?.url, "cas « \(vector.label) »")
            #expect(link?.host == vector.expected?.host, "cas « \(vector.label) »")
        }
    }

    @Test func aContentCard_isReadFromItsAddressAndItsMark() throws {
        let content = try Self.vectors().content
        #expect(content.count >= 15)
        for vector in content {
            let ref = SceneContentRef(templateId: vector.templateId ?? "", slots: vector.slots)
            #expect(ref?.postId == vector.expected?.postId, "cas « \(vector.label) »")
            #expect(ref?.type.rawValue == vector.expected?.type, "cas « \(vector.label) »")
        }
    }

    @Test func contentSlots_carryTheAddressAlone() throws {
        for vector in try Self.vectors().contentSlots {
            let type = try #require(PostType(rawValue: vector.type))
            let slots = SceneContentRef(postId: vector.postId, type: type).slots(origin: vector.origin)
            #expect(slots == vector.expected, "cas « \(vector.label) »")
            #expect(SceneContentRef(templateId: SceneContentRef.templateId, slots: slots)?.type == type)
        }
    }

    @Test func mentionVariants_followTheSharedLooks() throws {
        let vectors = try Self.vectors()
        #expect(SceneMentionVariant.ordered.map(\.id) == vectors.mentionVariants.map(\.id))
        #expect(SceneMentionVariant.ordered.map(\.look) == vectors.mentionVariants.map(\.look.model))
        for vector in vectors.mentionCycle {
            #expect(SceneMentionVariant.of(vector.look.model)?.id == vector.variant, "cas « \(vector.label) »")
            #expect(SceneMentionVariant.next(after: vector.look.model).id == vector.next, "cas « \(vector.label) »")
        }
    }

    @Test func aPosedLink_fitsTheScene_andShowsAShortTitle() throws {
        let vectors = try Self.vectors()
        #expect(vectors.linkTitles.count >= 5 && vectors.linkPosedScale.count >= 6)
        for vector in vectors.linkTitles {
            #expect(SceneLink.shownTitle(vector.slots) == vector.expected, "cas « \(vector.label) »")
        }
        for vector in vectors.linkPosedScale {
            #expect(abs(SceneLink.posedScale(vector.slots) - vector.expected) < 0.000001, "cas « \(vector.label) »")
        }
    }

    @Test func theCard_hasTheSharedSize() throws {
        let card = try Self.vectors().contentCard
        #expect(card["designSide"] == SceneContentCardLayout.designSide)
        #expect(card["width"] == SceneContentCardLayout.width)
        #expect(card["coverHeight"] == SceneContentCardLayout.coverHeight)
        #expect(card["height"] == SceneContentCardLayout.height)
        #expect(card["cornerRadius"] == SceneContentCardLayout.cornerRadius)
        #expect(card["padding"] == SceneContentCardLayout.padding)
        #expect(card["descriptionFontSize"] == SceneContentCardLayout.descriptionFontSize)
        #expect(card["descriptionLineHeight"] == SceneContentCardLayout.descriptionLineHeight)
        #expect(card["descriptionLines"] == Double(SceneContentCardLayout.descriptionLines))
        #expect(card["rowGap"] == SceneContentCardLayout.rowGap)
        #expect(card["countFontSize"] == SceneContentCardLayout.countFontSize)
        #expect(card["countLineHeight"] == SceneContentCardLayout.countLineHeight)
    }

    // MARK: - Une variante sur un vrai texte de scène

    private func badge() -> StoryTextObject {
        var badge = StoryTextObject(text: "@jcnm", x: 0.3, y: 0.7, scale: 1.4, rotation: 12, fontSize: 64,
                                    textStyle: "bold", textColor: "FFFFFF", textAlign: "center",
                                    backgroundStyle: .solid(hex: "6366F1"))
        badge.referenceUserId = "66f0c0ffee0000000000c0de"
        return badge
    }

    @Test func aBadge_goesRoundEveryVariant_withoutMovingNorForgettingThePerson() {
        var mention = badge()
        var seen: [String] = []
        for _ in SceneMentionVariant.ordered {
            let next = SceneMentionVariant.next(after: mention.mentionLook)
            mention.applyMentionLook(next.look)
            seen.append(SceneMentionVariant.of(mention.mentionLook)?.id ?? "?")
        }
        #expect(seen == ["light", "dark", "outline", "neon", "note", "brand"])
        #expect(mention.isMentionBadge)
        #expect(mention.text == "@jcnm")
        #expect(mention.x == 0.3 && mention.y == 0.7 && mention.scale == 1.4 && mention.rotation == 12)
    }

    @Test func aVariant_survivesTheWire() throws {
        for variant in SceneMentionVariant.ordered {
            var mention = badge()
            mention.applyMentionLook(variant.look)
            let read = try JSONDecoder().decode(StoryTextObject.self, from: JSONEncoder().encode(mention))
            #expect(SceneMentionVariant.of(read.mentionLook)?.id == variant.id)
            #expect(read.referenceUserId == mention.referenceUserId)
        }
    }

    @Test func aSentence_isNoMention() {
        #expect(!StoryTextObject(text: "@jcnm bonjour", x: 0.5, y: 0.5).isMentionBadge)
    }
}
