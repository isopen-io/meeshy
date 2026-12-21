import Foundation
import Testing
@testable import MeeshySDK

/// #25072 — un lien posé sur la scène n'ouvre que le web. Les vecteurs sont
/// ceux de `isSafeSceneLinkUrl` (`packages/shared/__tests__/scene-link.test.ts`) :
/// le lecteur et la passerelle refusent la même chose.
struct SceneLinkTests {

    @Test(arguments: ["https://meeshy.me/p/1", "http://example.org", "HTTPS://Meeshy.me/a?b=c#d"])
    func aWebAddress_opens(_ raw: String) {
        #expect(SceneLink.safeURL(raw) != nil)
    }

    @Test(arguments: [
        "javascript:alert(1)", "JavaScript:alert(1)", "file:///etc/passwd", "data:text/html,<b>x</b>",
        "meeshy://conversation/1", "ftp://example.org", "https://banque.fr@pirate.io",
        "https://user:pass@example.org", "https://", "https://exa mple.org", " https://meeshy.me",
        "https://meeshy.me\n", "",
    ])
    func anythingElse_isRefused(_ raw: String) {
        #expect(SceneLink.safeURL(raw) == nil)
    }

    @Test func anAddressLongerThanTheBound_isRefused() {
        let long = "https://meeshy.me/" + String(repeating: "a", count: SceneLink.maxLength)
        #expect(SceneLink.safeURL(long) == nil)
        #expect(SceneLink.safeURL(nil) == nil)
    }

    @Test func aTypedHost_readsAsHttps_butAnotherSchemeIsNeverRewritten() {
        #expect(SceneLink.typed("  meeshy.me/p/1 ")?.absoluteString == "https://meeshy.me/p/1")
        #expect(SceneLink.typed("meeshy.me:8080/x")?.absoluteString == "https://meeshy.me:8080/x")
        #expect(SceneLink.typed("javascript:alert(1)") == nil)
        #expect(SceneLink.typed("file:///etc/passwd") == nil)
        #expect(SceneLink.typed("   ") == nil)
    }

    @Test func theSlots_carryTheAddressTheHostAndATitleOnlyWhenThereIsOne() throws {
        let url = try #require(URL(string: "https://www.meeshy.me/p/1"))
        #expect(SceneLink.slots(url: url, title: " Meeshy ") == [
            SceneLink.urlSlot: "https://www.meeshy.me/p/1",
            SceneLink.hostSlot: "meeshy.me",
            SceneLink.titleSlot: "Meeshy",
        ])
        #expect(SceneLink.slots(url: url, title: "  ")[SceneLink.titleSlot] == nil)
    }

    @Test func aLinkSticker_opensItsSafeAddress_andNothingElseOpens() {
        let lien = StorySticker(emoji: "\u{1F517}", templateId: StickerTemplateCatalog.ID.linkCard,
                                slots: [SceneLink.urlSlot: "https://meeshy.me/p/1"])
        #expect(SceneLink.url(of: lien)?.absoluteString == "https://meeshy.me/p/1")

        let piégé = StorySticker(emoji: "\u{1F517}", templateId: StickerTemplateCatalog.ID.linkPill,
                                 slots: [SceneLink.urlSlot: "javascript:alert(1)"])
        #expect(SceneLink.url(of: piégé) == nil)

        let horsFamille = StorySticker(emoji: "\u{2764}\u{FE0F}", templateId: StickerTemplateCatalog.ID.loveHeartFrame,
                                       slots: [SceneLink.urlSlot: "https://meeshy.me"])
        #expect(SceneLink.url(of: horsFamille) == nil, "seul un gabarit de la famille lien ouvre une adresse")
    }

    @Test func aLinkSticker_roundTripsThroughTheWire() throws {
        let lien = StorySticker(id: "lien-1", emoji: "\u{1F517}", templateId: StickerTemplateCatalog.ID.linkCard,
                                slots: SceneLink.slots(url: try #require(URL(string: "https://meeshy.me/p/1")), title: "Meeshy"))
        let relu = try JSONDecoder().decode(StorySticker.self, from: try JSONEncoder().encode(lien))
        #expect(relu.templateId == StickerTemplateCatalog.ID.linkCard)
        #expect(relu.slots == lien.slots)
        #expect(SceneLink.url(of: relu)?.absoluteString == "https://meeshy.me/p/1")
    }

    /// Un sticker d'avant le lot se relit à l'identique, et n'ouvre rien.
    @Test func anOldSticker_readsBackUnchanged_andOpensNothing() throws {
        let ancien = try JSONDecoder().decode(StorySticker.self, from: Data(#"{"id":"s1","emoji":"🔥","x":0.4,"y":0.6}"#.utf8))
        #expect(ancien.emoji == "🔥")
        #expect(ancien.templateId.isEmpty)
        #expect(ancien.slots.isEmpty)
        #expect(SceneLink.url(of: ancien) == nil)
    }

    /// Un lecteur qui ne connaît pas le gabarit voit un lien, jamais un vide.
    @Test func theLinkTemplates_fallBackOnTheLinkEmoji() {
        let liens = StickerTemplateCatalog.templates(family: .link)
        #expect(liens.map(\.id) == [StickerTemplateCatalog.ID.linkCard, StickerTemplateCatalog.ID.linkPill])
        #expect(liens.allSatisfy { $0.fallbackEmoji == "\u{1F517}" })
        #expect(liens.allSatisfy { $0.slots.allSatisfy { $0.nature == .value } }, "un titre de page ne part pas à la traduction")
    }

    /// La carte de lieu DÉCORE un lieu : elle est de la famille lieu, donc
    /// `StoryLocationLayer` la dessine et le toucher ouvre le même lieu.
    @Test func thePlaceCard_isALocationStyle() throws {
        let carte = try #require(StickerTemplateCatalog.template(id: StickerTemplateCatalog.ID.locationCard))
        #expect(carte.family == .location)
        #expect(carte.slots.map(\.name) == [StickerSlotFiller.placeNameSlot, StickerSlotFiller.placeDetailSlot])
    }
}
