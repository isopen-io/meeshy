import Foundation
import Testing
@testable import MeeshySDK

/// Un contenu Meeshy public se peint en carte de contenu (#26087), contrat
/// `docs/product/imager-vue-finale.md` § 4.
struct ImagerContentCardTests {

    private static func measure(_ text: String, _ font: MessageCardFont) -> Double { Double(text.count) * font.size * 0.5 }
    private static let picture = MessageCardMedia(id: MessageCardWebLink.mediaID, kind: .image, aspect: 1)

    private static func card(_ type: String = "POST", visibility: String? = "PUBLIC", media: String = "",
                             content: String = "Le lac au lever du jour.", extra: String = "") throws -> ContentCard {
        let audience = visibility.map { #""visibility":"\#($0)","# } ?? ""
        let json = #"""
        {"id":"66f0c0ffee0000000000c0de","createdAt":"2026-11-04T09:55:10.287Z","type":"\#(type)",\#(audience)\#(extra)
         "author":{"id":"a1","username":"amani","displayName":"Amani Diallo","avatar":"/u/a.jpg"},
         "content":"\#(content)","likeCount":1234,"bookmarkCount":56,"viewCount":9876,"commentCount":4321,"media":[\#(media)]}
        """#
        return ContentCard(post: try MeeshyCoders.decoder(.api).decode(APIPost.self, from: Data(json.utf8)), preferredLanguages: ["fr"])
    }

    private static func media(_ mime: String = "image/jpeg", _ width: Int = 1200, _ height: Int = 1200, seconds: Int = 65) -> String {
        #"{"id":"m1","fileUrl":"/f/m1","thumbnailUrl":"/f/m1.jpg","mimeType":"\#(mime)","width":\#(width),"height":\#(height),"duration":\#(seconds * 1000)}"#
    }

    private static func layout(_ face: ImagerContentFace?, image: Bool = true, avatar: Bool = true, withheld: Set<String> = [],
                               reply: String = "Regarde", quoted: String? = nil, rtl: Bool = false) throws -> MessageCardLayout {
        let found = try #require(ImagerLink(in: "https://meeshy.me/post/66f0c0ffee0000000000c0de"))
        var input = MessageCardInput(
            quoted: quoted.map { MessageCardPart(author: "Awa", text: $0) },
            reply: MessageCardPart(author: "Jacques", text: rtl ? "انظر إلى هذا" : reply),
            template: MessageCardTemplateID(palette: .aurore, typeface: .rond, link: .orbite),
            handle: "jacques", title: nil, date: nil, showAuthors: true, media: [], disposition: .standard
        )
        input.webLink = MessageCardWebLink(found, preview: ImagerLinkPreview(title: "Meeshy", description: nil), form: .content, place: .below,
                                           image: image ? picture : nil, content: face?.withholding(withheld), hasAvatar: avatar)
        return MessageCardLayout.make(input, measure: measure)
    }

    private static func flat(_ ops: [MessageCardOp]) -> [MessageCardOp] {
        ops.flatMap { op -> [MessageCardOp] in
            if case let .group(group) = op { return flat(group.ops) }
            return [op]
        }
    }

    private static func texts(_ layout: MessageCardLayout) -> [String] {
        flat(layout.ops).compactMap { if case let .text(text) = $0 { return text.text } else { return nil } }
    }

    private static func pictures(_ layout: MessageCardLayout) -> [MessageCardMediaOp] {
        flat(layout.ops).compactMap { if case let .media(media) = $0 { return media } else { return nil } }
    }

    private static func glyphs(_ layout: MessageCardLayout) -> [MessageCardGlyph] {
        flat(layout.ops).compactMap { if case let .glyph(glyph) = $0 { return glyph.glyph } else { return nil } }
    }

    private static func face(_ card: ContentCard) throws -> ImagerContentFace { try #require(ImagerContentFace(card, word: "Publication")) }

    // MARK: - Seul un contenu public

    @Test(arguments: ["FRIENDS", "COMMUNITY", "PRIVATE", "EXCEPT", "ONLY"])
    func unContenuRestreintNaPasDeCarte(audience: String) throws {
        #expect(ImagerContentFace(try Self.card(visibility: audience), word: "Publication") == nil)
    }

    @Test func uneAudienceInconnueNonPlus() throws {
        #expect(ImagerContentFace(try Self.card(visibility: nil), word: "Publication") == nil)
    }

    @Test func uneRepublicationPubliqueDUnOriginalRestreintNonPlus() throws {
        let original = #""repostOf":{"id":"o1","type":"POST","createdAt":"2026-11-04T09:55:10.287Z","visibility":"FRIENDS","author":{"id":"a2","username":"b"}},"#
        #expect(ImagerContentFace(try Self.card(extra: original), word: "Publication") == nil)
    }

    // MARK: - Ce qu'elle montre

    @Test func auteurTypeTexteCoeurEtFavorisSansVuesNiCommentaires() throws {
        let layout = try Self.layout(Self.face(Self.card(media: Self.media())))
        let texts = Self.texts(layout)
        for wanted in ["Amani Diallo", "Publication", "Le lac au lever du jour.", "1234", "56"] { #expect(texts.contains(wanted), "\(wanted)") }
        for unwanted in ["9876", "4321"] { #expect(!texts.contains { $0.contains(unwanted) }) }
        #expect(Self.glyphs(layout).contains(.heart) && Self.glyphs(layout).contains(.bookmark))
        #expect(Self.pictures(layout).map(\.mediaID).contains(MessageCardWebLink.avatarID))
    }

    @Test func leVisuelTientSousSoixanteDeuxPourCentDeLaHauteurUtile() throws {
        let layout = try Self.layout(Self.face(Self.card("STORY", media: Self.media("image/jpeg", 1080, 1920))))
        let visual = try #require(Self.pictures(layout).first { $0.mediaID == MessageCardWebLink.mediaID })
        #expect(visual.height >= 320)
        #expect(visual.height <= (MessageCardLayout.maxHeight - 2 * 136) * 0.62)
        #expect(visual.framable)
    }

    @Test func leVisuelRetrecitPourLaisserLeTexteEntier() throws {
        let short = try Self.layout(Self.face(Self.card(media: Self.media())))
        let long = try Self.layout(Self.face(Self.card(media: Self.media())),
                                   reply: String(repeating: "Un message qui prend de la place. ", count: 14), quoted: "Tu as vu ?")
        let tall: (MessageCardLayout) -> Double? = { Self.pictures($0).first { $0.mediaID == MessageCardWebLink.mediaID }?.height }
        #expect((try #require(tall(long))) <= (try #require(tall(short))))
    }

    @Test func uneVideoMontreSonTriangleEtSaDuree() throws {
        let layout = try Self.layout(Self.face(Self.card("REEL", media: Self.media("video/mp4", 1080, 1920, seconds: 65))))
        #expect(Self.glyphs(layout).contains(.play))
        #expect(Self.texts(layout).contains("1:05"))
    }

    @Test func sansVisuelLeBandeauPuisLeTexteSurSixLignes() throws {
        let words = String(repeating: "Un texte long qui remplit plusieurs lignes. ", count: 20)
        let layout = try Self.layout(Self.face(Self.card(content: words)), image: false)
        #expect(Self.pictures(layout).map(\.mediaID) == [MessageCardWebLink.avatarID])
        let zone = try #require(layout.regions.first { $0.part == .webLink })
        let expected: Double = 112 + 6 * 42 + 28 + 54
        #expect(zone.height == expected)
    }

    @Test func sansAvatarSonInitiale() throws {
        let layout = try Self.layout(Self.face(Self.card(media: Self.media())), avatar: false)
        #expect(Self.texts(layout).contains("A"))
        #expect(!Self.pictures(layout).map(\.mediaID).contains(MessageCardWebLink.avatarID))
    }

    @Test func unContenuIllisibleResteUneCarteDeLien() throws {
        let layout = try Self.layout(nil)
        #expect(Self.texts(layout).contains("meeshy.me"))
    }

    @Test func enArabeLeNomPartDeDroite() throws {
        let layout = try Self.layout(Self.face(Self.card(media: Self.media())), rtl: true)
        let zone = try #require(layout.regions.first { $0.part == .webLink })
        let avatar = try #require(Self.pictures(layout).first { $0.mediaID == MessageCardWebLink.avatarID })
        #expect(avatar.x > zone.x + zone.width / 2)
    }

    // MARK: - Un nom tu l'est partout

    @Test func lAuteurTuSurLaCarteLEstAussiDansSonContenu() throws {
        let layout = try Self.layout(Self.face(Self.card(media: Self.media())), withheld: ["Amani Diallo"])
        #expect(!Self.texts(layout).contains { $0.contains("Amani") })
        #expect(!Self.pictures(layout).map(\.mediaID).contains(MessageCardWebLink.avatarID))
        #expect(Self.texts(layout).contains("Publication"))
    }

    @Test func lApercuQuiPorteUnNomTuLePerd() {
        let shown = ImagerWithheld.preview(ImagerLinkPreview(title: "Amani Diallo sur Meeshy", description: "Le lac"), names: ["amani diallo"])
        #expect(shown?.title == nil)
        #expect(shown?.description == "Le lac")
    }
}
