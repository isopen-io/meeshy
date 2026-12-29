import Foundation
import Testing
@testable import MeeshySDK

/// Ce qu'une adresse posée devient (#26804, #26806) : la carte d'une
/// publication Meeshy, ou un lien ordinaire.
struct SceneContentRefTests {

    private static let postId = "66f0c0ffee0000000000c0de"

    private func posed(_ address: String, facts: SceneLinkFacts = .none) throws -> [String: String] {
        SceneLink.posedSlots(url: try #require(URL(string: address)), facts: facts)
    }

    @Test func aMeeshyAddress_posesTheCard_withoutAnythingReadFromThePost() throws {
        let slots = try posed("https://meeshy.me/reel/\(Self.postId)", facts: SceneLinkFacts(title: "Un titre privé"))
        #expect(slots == [
            SceneLink.urlSlot: "https://meeshy.me/reel/\(Self.postId)",
            SceneLink.hostSlot: "meeshy.me",
            SceneContentRef.slot: "REEL",
        ])
        #expect(SceneContentRef(templateId: SceneContentRef.templateId, slots: slots)
                == SceneContentRef(postId: Self.postId, type: .reel))
    }

    @Test func aTrackedLink_posesTheCard_onlyOnceResolved() throws {
        let link = "https://meeshy.me/l/abc123"
        #expect(try posed(link)[SceneContentRef.slot] == nil)
        let resolved = SceneLinkFacts(publication: SceneContentRef(postId: Self.postId, type: .story))
        let slots = try posed(link, facts: resolved)
        #expect(slots[SceneContentRef.slot] == "STORY")
        #expect(slots[SceneLink.urlSlot]?.hasSuffix(Self.postId) == true, "la carte ouvre la publication, pas le jeton")
    }

    @Test func anotherSite_staysALink_withItsTitle() throws {
        let slots = try posed("https://example.org/a", facts: SceneLinkFacts(title: "Une page"))
        #expect(slots[SceneLink.titleSlot] == "Une page")
        #expect(slots[SceneContentRef.slot] == nil)
    }

    @Test func theCardIsOneOfTheSixForms_theOthersAreLinks() throws {
        let slots = try posed("https://meeshy.me/post/\(Self.postId)")
        for form in SceneLinkStyle.ordered {
            let shown = SceneContentRef(templateId: form, slots: slots)
            #expect((shown != nil) == (form == SceneContentRef.templateId), "\(form)")
        }
        #expect(SceneContentRef(slots: slots) != nil, "l'adresse désigne toujours la publication")
    }
}

/// Le double toucher, sur les effets d'une scène (#26804, #26805).
struct SceneNextStyleTests {

    private func scene(link templateId: String = StickerTemplateCatalog.ID.linkCard) -> StoryEffects {
        var mention = StoryTextObject(id: "mention", text: "@amani", scale: 1.4)
        mention.referenceUserId = "u-amani"
        mention.applyMentionLook(SceneMentionVariant.ordered[0].look)
        return StoryEffects(
            stickerObjects: [
                StorySticker(id: "link", emoji: "\u{1F517}", templateId: templateId,
                             slots: [SceneLink.urlSlot: "https://example.org"], x: 0.3, y: 0.7, scale: 1.2),
                StorySticker(id: "emoji", emoji: "🔥"),
            ],
            textObjects: [mention, StoryTextObject(id: "phrase", text: "Bonjour")])
    }

    @Test func aLink_goesThroughEveryForm_andComesBack_withoutMoving() throws {
        var effects = scene()
        var forms: [String] = []
        for _ in SceneLinkStyle.ordered {
            let changed = effects.applyNextStyle(id: "link")
            #expect(changed)
            forms.append(try #require(effects.stickerObjects?.first).templateId)
        }
        #expect(Set(forms) == Set(SceneLinkStyle.ordered))
        #expect(forms.last == StickerTemplateCatalog.ID.linkCard)
        #expect(effects.stickerObjects?.first == scene().stickerObjects?.first, "place, échelle et adresse intactes")
    }

    @Test func aMention_goesThroughEveryVariant_andKeepsItsPerson() throws {
        var effects = scene()
        var variants: [String] = []
        for _ in SceneMentionVariant.ordered {
            let changed = effects.applyNextStyle(id: "mention")
            #expect(changed)
            let badge = try #require(effects.textObjects.first)
            variants.append(try #require(SceneMentionVariant.of(badge.mentionLook)).id)
            #expect(badge.referenceUserId == "u-amani")
            #expect(badge.scale == 1.4)
        }
        #expect(variants == ["light", "dark", "outline", "neon", "note", "brand"])
    }

    @Test func anObjectWithOneForm_isLeftAlone() {
        for id in ["emoji", "phrase", "absent"] {
            var effects = scene()
            #expect(!effects.hasStyles(id: id))
            let changed = effects.applyNextStyle(id: id)
            #expect(!changed)
            #expect(effects == scene())
        }
    }

    @Test func aLockedBadge_neverChanges() {
        var effects = scene()
        effects.textObjects[0].isLocked = true
        let changed = effects.applyNextStyle(id: "mention")
        #expect(!changed)
    }
}
