import Foundation
import Testing
@testable import MeeshySDK

/// Le lien peint à part (#25964) — jumelle de `message-card-link-block.test.ts` (web),
/// contrat `docs/product/imager-vue-finale.md` § 4.
struct MessageCardWebLinkTests {

    private static func measure(_ text: String, _ font: MessageCardFont) -> Double { Double(text.count) * font.size * 0.5 }
    private static let photo = MessageCardMedia(id: "photo", kind: .image, aspect: 1.5)
    private static let preview = MessageCardMedia(id: MessageCardWebLink.mediaID, kind: .image, aspect: 1.9)
    private static let long = String(repeating: "Un texte qui s’étire sur plusieurs lignes pour remplir la carte. ", count: 12)

    private static func link(_ form: ImagerLinkForm = .card, place: ImagerLinkPlace = .below,
                             title: String? = "Le titre de l’article", description: String? = "Un résumé court.",
                             image: Bool = true) throws -> MessageCardWebLink {
        let found = try #require(ImagerLink(in: "https://www.lemonde.fr/article/42"))
        return try #require(MessageCardWebLink(found, preview: ImagerLinkPreview(title: title, description: description),
                                               form: form, place: place, image: image ? preview : nil))
    }

    private static func layout(_ link: MessageCardWebLink?, reply: String = "À lire absolument", quoted: String? = "Tu as lu ça ?",
                               media: [MessageCardMedia] = [], template: MessageCardTemplateID? = nil, showAuthors: Bool = true,
                               title: String? = nil, date: String? = nil,
                               _ change: (inout MessageCardDisposition) -> Void = { _ in }) -> MessageCardLayout {
        var disposition = MessageCardDisposition.standard
        change(&disposition)
        var input = MessageCardInput(
            quoted: quoted.map { MessageCardPart(author: "Awa", text: $0) },
            reply: MessageCardPart(author: "Jacques", text: reply),
            template: template ?? MessageCardTemplateID(palette: .aurore, typeface: .rond, link: .orbite),
            handle: "jacques", title: title, date: date, showAuthors: showAuthors, media: media, disposition: disposition
        )
        input.webLink = link
        return MessageCardLayout.make(input, measure: measure)
    }

    private static func flat(_ ops: [MessageCardOp]) -> [MessageCardOp] {
        ops.flatMap { op -> [MessageCardOp] in
            if case let .group(group) = op { return flat(group.ops) }
            return [op]
        }
    }

    private static func texts(_ layout: MessageCardLayout) -> [MessageCardTextOp] {
        flat(layout.ops).compactMap { if case let .text(text) = $0 { return text } else { return nil } }
    }

    private static func text(_ layout: MessageCardLayout, _ wanted: String) -> MessageCardTextOp? {
        texts(layout).first { $0.text == wanted }
    }

    private static func pictures(_ layout: MessageCardLayout) -> [MessageCardMediaOp] {
        flat(layout.ops).compactMap { if case let .media(media) = $0 { return media } else { return nil } }
    }

    private static func zone(_ layout: MessageCardLayout, _ part: MessageCardPartID = .webLink) -> MessageCardRegion? {
        layout.regions.first { $0.part == part }
    }

    // MARK: - Les formes

    @Test func sansLienAucuneZoneDeLien() {
        #expect(Self.zone(Self.layout(nil)) == nil)
    }

    @Test func unLienDansLeTexteNeSePeintPasAPart() throws {
        let found = try #require(ImagerLink(in: "https://lemonde.fr"))
        #expect(MessageCardWebLink(found, preview: nil, form: .text, place: .below, image: nil) == nil)
    }

    @Test func laCarteTientSurLaLargeurDeLaReponseContreLeTexte() throws {
        let below = Self.layout(try Self.link())
        let zone = try #require(Self.zone(below))
        #expect([zone.x, zone.width, zone.height] == [96, 888, 184])
        let written = try #require(Self.text(below, "À lire absolument"))
        #expect(zone.y > written.y)

        let above = Self.layout(try Self.link(place: .above))
        let lifted = try #require(Self.zone(above))
        #expect(try #require(Self.text(above, "À lire absolument")).y > lifted.y + 184)
    }

    @Test func leBlocSePoseAVingtHuitPixelsDuTexte() throws {
        let plain = Self.layout(nil)
        let below = Self.layout(try Self.link())
        let bare = try #require(Self.zone(plain, .reply))
        let reply = try #require(Self.zone(below, .reply))
        #expect(reply.height == bare.height + 28 + 184)
    }

    @Test func laCarteMontreSonImageAuDepartPuisTitreResumeEtHote() throws {
        let layout = Self.layout(try Self.link())
        let zone = try #require(Self.zone(layout))
        let picture = try #require(Self.pictures(layout).first)
        #expect(Self.pictures(layout).count == 1)
        #expect([picture.x, picture.y, picture.width, picture.height] == [zone.x, zone.y, 184, 184])
        #expect(picture.corners == .left)
        #expect(Self.text(layout, "Le titre de l’article")?.x == zone.x + 184 + 28)
        #expect(Self.text(layout, "Un résumé court.") != nil)
        #expect(Self.text(layout, "lemonde.fr") != nil)
    }

    @Test func sansImageUnMonogrammePrendLaPlaceDuVisuel() throws {
        let layout = Self.layout(try Self.link(image: false))
        #expect(Self.pictures(layout).isEmpty)
        let monogram = try #require(Self.text(layout, "L"))
        #expect(monogram.align == .center)
        #expect(monogram.x == (try #require(Self.zone(layout))).x + 92)
    }

    @Test func sansApercuLHoteEstLeTitreEtNeSeRepetePas() throws {
        let layout = Self.layout(try Self.link(title: nil, description: nil, image: false))
        #expect(Self.texts(layout).filter { $0.text == "lemonde.fr" }.count == 1)
        #expect(Self.text(layout, "lemonde.fr/article/42") != nil)
    }

    @Test func laPastilleTientSurUneLigneAuPlusJuste() throws {
        let short = try #require(Self.zone(Self.layout(try Self.link(.chip))))
        #expect(short.height == 76)
        #expect(short.width < 888)
        let titled = try Self.link(.chip, title: String(repeating: "Un titre ", count: 40))
        #expect(try #require(Self.zone(Self.layout(titled))).width <= 888)
        #expect(Self.text(Self.layout(try Self.link(.chip, title: nil)), "lemonde.fr/article/42") != nil)
    }

    @Test func laBannierePoseSonImageEnTetePuisHoteTitreEtResume() throws {
        let layout = Self.layout(try Self.link(.banner))
        let zone = try #require(Self.zone(layout))
        let picture = try #require(Self.pictures(layout).first)
        #expect([picture.x, picture.y, picture.width, picture.height] == [zone.x, zone.y, 888, 466])
        #expect(picture.corners == .top)
        let order = try ["lemonde.fr", "Le titre de l’article", "Un résumé court."].map { try #require(Self.text(layout, $0)).y }
        #expect(order == order.sorted())
        #expect(order[0] > picture.y + picture.height)
    }

    @Test func enFondLImageCouvreLaCarteEtLaPastilleResteDansLaColonne() throws {
        let layout = Self.layout(try Self.link(.backdrop))
        guard case let .media(backdrop) = try #require(layout.backdrop.first) else { Issue.record("aucun fond"); return }
        #expect(backdrop.mediaID == MessageCardWebLink.mediaID)
        #expect([backdrop.width, backdrop.height] == [layout.width, layout.height])
        #expect(Self.zone(layout)?.height == 76)
        #expect(Self.pictures(layout).isEmpty)
    }

    @Test func unMediaEnFondLEmporteSurLeLienEnFond() throws {
        let layout = Self.layout(try Self.link(.backdrop), media: [Self.photo]) { $0.mediaLayout = .backdrop }
        guard case let .media(backdrop) = try #require(layout.backdrop.first) else { Issue.record("aucun fond"); return }
        #expect(backdrop.mediaID == "photo")
    }

    // MARK: - La place

    @Test func lesMediasRestentALExterieur() throws {
        let above = Self.layout(try Self.link(place: .above), media: [Self.photo])
        #expect(try #require(Self.zone(above, .media)).y < (try #require(Self.zone(above))).y)
        let below = Self.layout(try Self.link(), media: [Self.photo]) { $0.mediaLayout = .below }
        #expect(try #require(Self.zone(below, .media)).y > (try #require(Self.zone(below))).y)
    }

    @Test func aCoteDUneColonneLeLienPrendLaLargeurDeLaReponseResserree() throws {
        let layout = Self.layout(try Self.link(), media: [Self.photo]) { $0.mediaLayout = .left }
        let media = try #require(Self.zone(layout, .media))
        let zone = try #require(Self.zone(layout))
        #expect(zone.x >= media.x + media.width)
        #expect(zone.x + zone.width <= 984)
    }

    @Test func enArabeToutSeRetourne() throws {
        let layout = Self.layout(try Self.link(title: "عنوان المقال", description: nil), reply: "اقرأ هذا")
        let zone = try #require(Self.zone(layout))
        let picture = try #require(Self.pictures(layout).first)
        #expect(picture.x == zone.x + zone.width - 184)
        #expect(picture.corners == .right)
        let title = try #require(Self.text(layout, "عنوان المقال"))
        #expect(title.align == .right)
        #expect(title.x == zone.x + zone.width - 184 - 28)
    }

    @Test func uneCarteFaiteDuSeulLienSePeint() throws {
        let layout = Self.layout(try Self.link(), reply: "", quoted: nil, showAuthors: false)
        #expect(Self.zone(layout)?.height == 184)
        #expect(layout.regions.filter { $0.part == .reply }.count == 1)
    }

    @Test func dansUneBulleLeLienResteDansLaBulle() throws {
        let bubbles = MessageCardTemplateID(palette: .aurore, typeface: .rond, link: .bulles)
        for form in [ImagerLinkForm.chip, .card, .banner] {
            let layout = Self.layout(try Self.link(form), template: bubbles)
            let zone = try #require(Self.zone(layout))
            let bubble = try #require(Self.flat(layout.ops).compactMap { op -> MessageCardRectOp? in
                if case let .panel(rect) = op, rect.y < zone.y, rect.y + rect.height > zone.y + zone.height { return rect }
                return nil
            }.first)
            #expect(zone.x >= bubble.x && zone.x + zone.width <= bubble.x + bubble.width, "\(form)")
        }
    }

    @Test func uneMaquetteCentreeCentreLaPastilleEtLaisseLeTexteDeLaCarteAuDepart() throws {
        let center: (inout MessageCardDisposition) -> Void = { $0.decor = MessageCardDecor(alignment: .center) }
        let pill = Self.layout(try Self.link(.chip), center)
        let chip = try #require(Self.zone(pill))
        #expect(abs(chip.x + chip.width / 2 - 540) < 1)
        #expect(Self.text(pill, "Le titre de l’article")?.align == .left)
        let card = Self.layout(try Self.link(), center)
        let title = try #require(Self.text(card, "Le titre de l’article"))
        #expect(title.align == .left)
        #expect(title.x == (try #require(Self.zone(card))).x + 184 + 28)
        #expect(Self.text(card, "À lire absolument")?.align == .center)
    }

    // MARK: - Le texte ne sort jamais de la carte

    private static func extent(_ op: MessageCardOp) -> ClosedRange<Double> {
        switch op {
        case let .text(text): return text.y...text.y
        case let .bar(rect), let .panel(rect): return rect.y...(rect.y + rect.height)
        case let .fade(fade): return fade.rect.y...(fade.rect.y + fade.rect.height)
        case let .separator(line): return line.y...line.y
        case let .dot(dot): return (dot.y - dot.radius)...(dot.y + dot.radius)
        case let .media(media): return media.y...(media.y + media.height)
        case let .mask(line): return line.y...(line.y + line.height)
        case let .glyph(glyph): return (glyph.y - glyph.size / 2)...(glyph.y + glyph.size / 2)
        case .group: return 0...0
        }
    }

    private static func holds(_ layout: MessageCardLayout) -> Bool {
        flat(layout.ops).allSatisfy { extent($0).lowerBound >= 0 && extent($0).upperBound <= layout.height }
    }

    @Test(arguments: MessageCardAspect.allCases, [ImagerLinkForm.chip, .card, .banner, .backdrop])
    func citationMediasEtLongTexteTiennentDansChaqueFormat(aspect: MessageCardAspect, form: ImagerLinkForm) throws {
        for place in MessageCardMediaLayout.allCases {
            let layout = Self.layout(try Self.link(form), reply: Self.long, quoted: Self.long, media: [Self.photo],
                                     title: "La conversation", date: "22 décembre") {
                $0.aspect = aspect
                $0.mediaLayout = place
            }
            #expect(Self.holds(layout), "\(aspect) \(form) \(place)")
            #expect(Self.zone(layout) != nil)
        }
    }

    @Test func auCarreLaBanniereCedeALaCarteQuandLaPlaceManque() throws {
        let roomy = Self.layout(try Self.link(.banner), quoted: nil) { $0.aspect = .square }
        #expect(Self.pictures(roomy).contains { $0.corners == .top })
        let crowded = Self.layout(try Self.link(.banner), reply: Self.long, quoted: Self.long, media: [Self.photo]) { $0.aspect = .square }
        #expect(!Self.pictures(crowded).contains { $0.corners == .top })
        #expect(Self.holds(crowded))
    }

    @Test func lesMediasLaissentAuMoinsLaPlaceDeLaPastille() throws {
        let photo = [Self.photo]
        let square: (inout MessageCardDisposition) -> Void = { $0.aspect = .square }
        let alone = try #require(Self.zone(Self.layout(nil, reply: Self.long, quoted: Self.long, media: photo, title: "Titre", date: "Date", square), .media))
        let shared = Self.layout(try Self.link(.chip), reply: Self.long, quoted: Self.long, media: photo, title: "Titre", date: "Date", square)
        #expect(try #require(Self.zone(shared, .media)).height < alone.height)
        #expect(Self.zone(shared)?.height == 76)
        #expect(Self.holds(shared))
    }

    @Test func pincerLesMediasNePrendPasLaPlaceDuLien() throws {
        let layout = Self.layout(try Self.link(.chip), reply: Self.long, quoted: Self.long, media: [Self.photo]) {
            $0.aspect = .square
            $0.scales[.media] = 2
        }
        #expect(Self.holds(layout))
    }

    @Test func uneCarteSansPlafondGardeSaBanniere() throws {
        var input = MessageCardInput(quoted: nil, reply: MessageCardPart(author: "Jacques", text: String(repeating: Self.long, count: 8)),
                                     template: MessageCardTemplateID(palette: .aurore, typeface: .rond, link: .orbite), handle: nil)
        input.webLink = try Self.link(.banner)
        let layout = MessageCardLayout.make(input.unboundedCard(), measure: Self.measure)
        #expect(Self.pictures(layout).contains { $0.corners == .top })
    }

    // MARK: - Le cadrage

    @Test func laBanniereEtLeFondSeCadrentLaCarteNon() throws {
        #expect(Self.layout(try Self.link(.banner)).framedMedia.map(\.mediaID) == [MessageCardWebLink.mediaID])
        #expect(Self.layout(try Self.link(.backdrop)).framedMedia.map(\.isBackdrop) == [true])
        #expect(Self.layout(try Self.link(.card)).framedMedia.isEmpty)
        #expect(Self.layout(try Self.link(.chip)).framedMedia.isEmpty)
    }

    @Test func leCadrageChoisiVoyageJusquALaBanniere() throws {
        let framing = MessageCardFraming(zoom: 2, focusX: 0.2, focusY: 0.8)
        var input = MessageCardInput(quoted: nil, reply: MessageCardPart(author: "Jacques", text: "À lire"),
                                     template: MessageCardTemplateID(palette: .aurore, typeface: .rond, link: .orbite), handle: nil)
        input.webLink = try Self.link(.banner)
        input.framings = [MessageCardWebLink.mediaID: framing]
        let moved = input.at(time: 1).clipped(to: nil)
        #expect(moved.webLink == input.webLink)
        #expect(Self.pictures(MessageCardLayout.make(moved, measure: Self.measure)).first?.framing == framing)
    }

    @Test(arguments: ImagerLinkForm.allCases.filter { $0 != .text }, [ImagerLinkPlace.above, .below])
    func unSonUnVisuelEtUnLienTiennentAuCarre(form: ImagerLinkForm, place: ImagerLinkPlace) throws {
        let voice = MessageCardMedia(id: "voice", kind: .audio, aspect: 1, duration: 42,
                                     transcript: MessageCardTranscript(text: String(repeating: "Une phrase du vocal. ", count: 30)))
        let layout = Self.layout(try Self.link(form, place: place), reply: Self.long, quoted: Self.long, media: [Self.photo, voice]) {
            $0.aspect = .square
        }
        for zone in layout.regions where zone.part != .background {
            let bottom = zone.y + zone.height
            #expect(zone.y >= 0 && bottom <= layout.height + 0.5, "\(zone.part)")
        }
        #expect(Self.zone(layout) != nil)
    }
}
