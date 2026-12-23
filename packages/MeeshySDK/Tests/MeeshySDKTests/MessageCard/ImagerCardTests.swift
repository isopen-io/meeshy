import Foundation
import Testing
@testable import MeeshySDK

/// La carte que l'atelier montre (#25966) — jumelle de `imager-card.test.ts` (web).
struct ImagerCardTests {

    private static let when = Date(timeIntervalSince1970: 1_797_760_800)
    private static let quoted = MessageCardPart(author: "Bob", text: "Tu as vu ?", handle: "bob")
    private static let linked = "À lire : https://www.lemonde.fr/idees/ ce soir"

    private static func photo(_ id: String, sticker: Bool = false) -> MessageCardSubjectMedia {
        let media = MessageCardMedia(id: id, kind: .image, aspect: 1.5, isSticker: sticker)
        return MessageCardSubjectMedia(media: media, fileURL: "https://gate.meeshy.me/\(id).jpg")
    }

    private static func sound(_ id: String) -> MessageCardSubjectMedia {
        MessageCardSubjectMedia(media: MessageCardMedia(id: id, kind: .audio, aspect: 1), fileURL: "https://gate.meeshy.me/\(id).m4a")
    }

    private static func subject(_ text: String = "Regarde ça", quoted: MessageCardPart? = nil, media: [MessageCardSubjectMedia] = [],
                                heroID: String? = nil, thread: [MessageCardThreadLine] = []) -> MessageCardSubject {
        let words = thread.isEmpty ? text : thread.map(\.text).joined(separator: "\n")
        return MessageCardSubject(quoted: quoted, reply: MessageCardPart(author: "Awa", text: words, handle: "awa", thread: thread),
                                  sentAt: when, media: media, heroID: heroID)
    }

    private static func card(_ subject: MessageCardSubject, hidden: Set<ImagerPart> = [], pick: ImagerVisualPick = ImagerVisualPick(),
                             linkImage: Bool = false, backdrop: Bool = false,
                             _ change: (inout MessageCardDisposition) -> Void = { _ in }) -> ImagerCard {
        var disposition = MessageCardDisposition.standard
        change(&disposition)
        return ImagerCard(subject, choices: ImagerChoices(hidden: hidden, pick: pick), disposition: disposition,
                          linkImage: linkImage, backdrop: backdrop)
    }

    private static func sections(_ card: ImagerCard, moving: Bool = false) -> [ImagerSection: [ImagerFacet]] {
        let facts = card.facts(format: .initial, hasTitle: false, composes: false, languages: 1, moving: moving, scrolls: false)
        return Dictionary(uniqueKeysWithValues: ImagerSectionOffer.offered(for: facts).map { ($0.section, $0.facets) })
    }

    // MARK: - Exporter en tout ou partie

    @Test func chaqueElementPresentSeMasque() {
        let whole = Self.subject(quoted: Self.quoted, media: [Self.photo("a")])
        #expect(Self.card(whole).present == [.quote, .text, .media])
        let alone = Self.card(whole, hidden: [.quote, .text]).subject
        #expect(alone.quoted == nil)
        #expect(alone.reply.text.isEmpty)
        #expect(alone.media.count == 1)
        #expect(Self.card(whole, hidden: [.media]).subject.media.isEmpty)
    }

    @Test func sansChoixLaCarteEstLeContenuEntier() {
        let whole = Self.subject(quoted: Self.quoted, media: [Self.photo("a"), Self.sound("s")])
        #expect(Self.card(whole).subject == whole)
    }

    @Test func masquerLesMediasRetireLaSectionMedias() {
        let whole = Self.subject(media: [Self.photo("a"), Self.photo("b")])
        #expect(Self.sections(Self.card(whole))[.media] != nil)
        #expect(Self.sections(Self.card(whole, hidden: [.media]))[.media] == nil)
    }

    @Test func leDernierElementDuCorpsNeSeMasquePas() {
        #expect(Self.card(Self.subject(), hidden: [.text]).subject.reply.text == "Regarde ça")
    }

    // MARK: - Garder ou retirer un visuel

    @Test func unVisuelRetireQuitteLaCarteEtResteProposeDansChoix() {
        let three = Self.subject(media: [Self.photo("a"), Self.photo("b"), Self.photo("c")])
        let card = Self.card(three, pick: ImagerVisualPick(excluded: ["a"])) { $0.mediaArrangement = .mosaic }
        #expect(card.subject.media.map(\.media.id) == ["b", "c"])
        #expect(card.visuals == [ImagerVisual(id: "a", kept: false), ImagerVisual(id: "b", kept: true), ImagerVisual(id: "c", kept: true)])
        let left = Self.card(three, pick: ImagerVisualPick(excluded: ["a", "b"]))
        #expect(Self.sections(left)[.media] == [.mediaPlace, .pick, .framing])
    }

    @Test func enFondUnSeulSeMontreCeluiQuOnAChoisi() {
        let three = Self.subject(media: [Self.photo("a"), Self.photo("b"), Self.photo("c")])
        let card = Self.card(three, pick: ImagerVisualPick(featured: "c")) {
            $0.mediaLayout = .backdrop
            $0.mediaArrangement = .mosaic
        }
        #expect(card.isExclusive)
        #expect(card.featured == "c")
        #expect(card.framable == ["c"])
        var disposition = MessageCardDisposition.standard
        disposition.mediaLayout = .backdrop
        #expect(card.backgroundVisual(disposition) == "c")
        #expect(card.disposition(disposition).featuredMediaID == "c")
    }

    @Test func leMediaDeTeteSeCadreSansCompterParmiLesVisuels() {
        let card = Self.card(Self.subject(media: [Self.photo("post")], heroID: "post"))
        #expect(card.visuals.isEmpty)
        #expect(card.framable == ["post"])
        #expect(Self.sections(card)[.media] == [.framing])
    }

    @Test func unStickerSInscritEnEntierEtNeSeCadrePas() {
        #expect(Self.card(Self.subject(media: [Self.photo("s", sticker: true)])).framable.isEmpty)
    }

    // MARK: - Le lien

    @Test func peintAPartLeLienQuitteLeTexteMasqueAussi() {
        let card = Self.card(Self.subject(Self.linked))
        #expect(card.present == [.text, .link])
        #expect(card.subject.reply.text == "À lire : ce soir")
        #expect(card.link?.form == .card)
        #expect(card.webLink(preview: nil, place: .below, image: nil)?.label == "lemonde.fr/idees")
        let hidden = Self.card(Self.subject(Self.linked), hidden: [.link])
        #expect(hidden.subject.reply.text == "À lire : ce soir")
        #expect(hidden.link == nil)
        let written = Self.card(Self.subject(Self.linked)) { $0.linkForm = .text }
        #expect(written.subject.reply.text == Self.linked)
        #expect(written.webLink(preview: nil, place: .below, image: nil) == nil)
    }

    @Test func uneAdresseSeuleNAPasDeTexteAMasquer() {
        #expect(Self.card(Self.subject("https://meeshy.me/post/64b0")).present == [.link])
    }

    @Test func laBanniereEtLeFondAttendentLImageDApercu() {
        let whole = Self.subject(Self.linked)
        #expect(Self.card(whole) { $0.linkForm = .banner }.link?.form == .card)
        let banner = Self.card(whole, linkImage: true) { $0.linkForm = .banner }
        #expect(banner.link?.form == .banner)
        #expect(banner.framable == [MessageCardWebLink.mediaID])
        let taken = Self.card(whole, linkImage: true, backdrop: true) { $0.linkForm = .backdrop }
        #expect(taken.link?.form == .card)
        #expect(taken.link?.forms.contains(.backdrop) == false)
        #expect(taken.framable == [MessageCardBackdrop.mediaID])
    }

    @Test func dansUnFilLeLienEstCeluiDeLaLigneVisee() {
        let whole = Self.subject(thread: [
            MessageCardThreadLine(author: "Bob", words: "Voir https://ailleurs.fr", level: 0),
            MessageCardThreadLine(author: "Awa", words: "https://lemonde.fr", level: 1),
        ])
        let card = Self.card(whole)
        #expect(card.link?.link.host == "lemonde.fr")
        #expect(card.subject.reply.thread.map(\.text) == ["Bob : Voir https://ailleurs.fr", "Awa"])
        #expect(Self.card(whole, hidden: [.text]).subject.reply.thread.isEmpty)
    }

    @Test func leLienSEnregistreEtUnFormatDAvantPrendLeDefautSousLeTexte() {
        var format = MessageCardFormat.initial
        format.disposition.linkForm = .banner
        format.disposition.linkPlace = .above
        #expect(MessageCardFormat.parse(format.serialized) == format)
        let older = #"{"template":"aurore.rond.orbite","showConversationTitle":false,"showAuthors":true,"showDate":false,"anonymizeQuoted":false,"anonymizeReply":false}"#
        #expect(MessageCardFormat.parse(older)?.disposition.linkForm == .content)
        #expect(MessageCardFormat.parse(older)?.disposition.linkPlace == .below)
        let renamed = older.replacingOccurrences(of: "}", with: #","linkForm":"affiche","linkPlace":"autour"}"#)
        #expect(MessageCardFormat.parse(renamed)?.disposition.linkForm == .content)
        #expect(MessageCardFormat.parse(renamed)?.disposition.linkPlace == .below)
    }

    // MARK: - La loi et la mise en page disent la même chose

    /// Ce que la loi annonce comme cadrable est exactement ce que la carte peint recadré :
    /// la facette « Cadrage » ne s'ouvre jamais sur rien.
    @Test(arguments: MessageCardMediaLayout.allCases, ImagerLinkForm.allCases)
    func cadrableEtPeintRecadreCoincident(place: MessageCardMediaLayout, form: ImagerLinkForm) {
        let contents: [[MessageCardSubjectMedia]] = [
            [], [Self.photo("a")], [Self.photo("a"), Self.photo("b"), Self.photo("c")], [Self.photo("s", sticker: true)], [Self.sound("v")],
        ]
        for media in contents {
            for arrangement in [MessageCardMediaArrangement.single, .mosaic] {
                for backdrop in [false, true] {
                    let whole = Self.subject(Self.linked, quoted: Self.quoted, media: media)
                    var disposition = MessageCardDisposition.standard
                    disposition.mediaLayout = place
                    disposition.mediaArrangement = arrangement
                    disposition.linkForm = form
                    let card = ImagerCard(whole, choices: .untouched, disposition: disposition, linkImage: true, backdrop: backdrop)
                    var input = MessageCardInput.of(
                        subject: card.subject, format: MessageCardFormat(template: MessageCardTemplates.defaultID, disposition: card.disposition(disposition)),
                        handle: "awa", conversationTitle: nil, anonymousLabel: "Anonyme", formatDate: { _ in "" }
                    )
                    let aside = MessageCardMedia(id: MessageCardBackdrop.mediaID, kind: .image, aspect: 1)
                    input.backdrop = backdrop ? MessageCardBackdrop(media: aside, veil: 0.4) : nil
                    input.webLink = card.webLink(preview: ImagerLinkPreview(title: "Titre", description: nil), place: .below,
                                                 image: MessageCardMedia(id: MessageCardWebLink.mediaID, kind: .image, aspect: 1.9))
                    let layout = MessageCardLayout.make(input) { text, font in Double(text.count) * font.size * 0.5 }
                    #expect(Set(layout.framedMedia.map(\.mediaID)) == Set(card.framable), "\(place) \(form) \(media.count) \(arrangement) \(backdrop)")
                }
            }
        }
    }
}
