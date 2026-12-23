import Foundation
import Testing
@testable import MeeshySDK

/// Ce que l'image CONTIENT sous un masque, sa pastille de type et son lecteur en
/// fond — `docs/product/imager-vue-finale.md` § 7, 8 et 9 (#26087).
struct ImagerPaintedCardTests {

    static func measure(_ text: String, _ font: MessageCardFont) -> Double { Double(text.count) * font.size * 0.5 }
    static let anonymous = "Anonyme"
    static let names = ["Awa Diop", "awadiop", "Bob Martin", "bobm", "Zoé Tiers", "zoet"]

    static func subject(thread: Bool = false, media: Bool = true, kind: ImagerKind? = .comment) -> MessageCardSubject {
        let quoted = MessageCardPart(author: "Bob Martin", text: "On part quand ?", handle: "bobm")
        let lines = [
            MessageCardThreadLine(author: "Zoé Tiers", words: "Demain matin", level: 0, handle: "zoet"),
            MessageCardThreadLine(author: "Awa Diop", words: "À huit heures", level: 1, handle: "awadiop", isReply: true),
        ]
        let reply = thread
            ? MessageCardPart(author: "Fil de commentaires", text: lines.map(\.text).joined(separator: "\n"), thread: lines, heading: true)
            : MessageCardPart(author: "Awa Diop", text: "À huit heures", handle: "awadiop")
        let photo = MessageCardSubjectMedia(media: MessageCardMedia(id: "p", kind: .image), fileURL: "p.jpg",
                                            author: MessageCardMediaAuthor(name: "Awa Diop", handle: "awadiop"))
        let cited = MessageCardSubjectMedia(media: MessageCardMedia(id: "q", kind: .image), fileURL: "q.jpg",
                                            author: MessageCardMediaAuthor(name: "Bob Martin", handle: "bobm", isQuoted: true))
        return MessageCardSubject(quoted: quoted, reply: reply, sentAt: Date(timeIntervalSince1970: 0), quotedAt: Date(timeIntervalSince1970: 0),
                                  media: media ? [photo, cited] : [], kind: kind)
    }

    static func input(_ subject: MessageCardSubject, title: String? = nil, _ change: (inout MessageCardFormat) -> Void) -> MessageCardInput {
        var format = MessageCardFormat.initial
        format.disposition.showsMediaAuthor = true
        format.disposition.mediaArrangement = .mosaic
        format.showTimes = true
        format.showConversationTitle = title != nil
        change(&format)
        return .of(subject: subject, format: format, handle: "moi", conversationTitle: title, anonymousLabel: anonymous,
                   formatDate: { _ in "" }, formatTime: { _ in "14:32" }, kindLabel: { _ in "Commentaire" })
    }

    static func layout(_ input: MessageCardInput) -> MessageCardLayout { MessageCardLayout.make(input, measure: measure) }

    static func flat(_ ops: [MessageCardOp]) -> [MessageCardOp] {
        ops.flatMap { op -> [MessageCardOp] in if case let .group(group) = op { return flat(group.ops) } else { return [op] } }
    }

    static func masks(_ layout: MessageCardLayout) -> [MessageCardMaskOp] {
        flat(layout.ops).compactMap { if case let .mask(mask) = $0 { return mask } else { return nil } }
    }

    /// Tout ce que le peintre pourrait écrire : la description de chaque opération, sans rien trier.
    static func everything(_ layout: MessageCardLayout) -> String {
        String(describing: layout.backdrop) + String(describing: layout.ops) + layout.watermark
    }

    static func texts(_ layout: MessageCardLayout) -> [String] {
        flat(layout.backdrop + layout.ops).compactMap { if case let .text(text) = $0 { return text.text } else { return nil } }
    }

    // MARK: - Un nom masqué n'est pas dans l'image

    @Test(arguments: [ImagerIdentity.anonymous, .blur, .strike, .particles, .hidden], [MessageCardAuthorPlacement.above, .after])
    func aucuneOperationNePorteLeNomLePseudoNiLAuteurDuMedia(_ identity: ImagerIdentity, _ placement: MessageCardAuthorPlacement) {
        for thread in [false, true] {
            let input = Self.input(Self.subject(thread: thread), title: "Bob Martin") {
                $0.replyIdentity = identity
                $0.quotedIdentity = identity
                $0.disposition.authorPlacement = placement
            }
            let received = String(describing: input) + Self.everything(Self.layout(input))
            for name in Self.names { #expect(!received.contains(name), "\(name) sous \(identity)") }
        }
    }

    /// Une discussion à deux porte pour titre le nom de l'autre, et chaque ligne nomme son auteur.
    static func discussion(title: String) -> MessageCardSubject {
        let lines = [
            MessageCardThreadLine(author: "Bob Martin", words: "Vois https://exemple.org/plage pour le lieu", level: 0, handle: "bobm", isReply: true),
            MessageCardThreadLine(author: "Awa Diop", words: "Parfait", level: 0, handle: "awadiop", isReply: true),
        ]
        return MessageCardSubject(quoted: nil, reply: MessageCardPart(author: title, text: lines.map(\.text).joined(separator: "\n"), thread: lines, heading: true),
                                  sentAt: Date(timeIntervalSince1970: 0))
    }

    @Test(arguments: [ImagerIdentity.anonymous, .blur, .strike, .particles, .hidden])
    func uneDiscussionNeRendAucunNom_niParSesLignesNiParSonTitre(_ identity: ImagerIdentity) {
        let input = Self.input(Self.discussion(title: "Bob Martin")) { $0.replyIdentity = identity }
        let received = String(describing: input) + Self.everything(Self.layout(input))
        for name in Self.names { #expect(!received.contains(name), "\(name) sous \(identity)") }
        #expect(received.contains("Parfait"))
    }

    @Test func unFilSansCitationOffreQuandMemeDeNommerLesAutres() {
        let thread = Self.subject(thread: true)
        let alone = MessageCardSubject(quoted: nil, reply: thread.reply, sentAt: thread.sentAt)
        let card = ImagerCard(alone, choices: .untouched, disposition: .init(), linkImage: false, backdrop: false)
        let facts = card.facts(format: .initial, hasTitle: false, composes: true, languages: 1, moving: false, scrolls: false)
        #expect(ImagerFacet.quotedName.isOffered(for: facts))
        #expect(alone.replyHandle == "awadiop")
        #expect(alone.quotedHandle == "zoet")
        #expect(!Self.discussion(title: "Équipe").namesAnother)
    }

    @Test func leTitreDUnGroupeResteSousUnMasque_etLesNomsRevelesSeLisent() {
        let masked = Self.input(Self.discussion(title: "Équipe")) { $0.replyIdentity = .strike }
        #expect(masked.reply.author == "Équipe")
        let plain = Self.input(Self.discussion(title: "Bob Martin")) { _ in }
        #expect(plain.reply.author == "Bob Martin")
        #expect(plain.reply.text.hasPrefix("Bob Martin : Vois"))
    }

    @Test func leLienDUneDiscussionSeLitSurLaLigneQuiLePorte() throws {
        let card = ImagerCard(Self.discussion(title: "Équipe"), choices: .untouched, disposition: .init(), linkImage: false, backdrop: false)
        #expect(card.link?.link.host == "exemple.org")
        #expect(!card.subject.reply.text.contains("https://exemple.org"))
        #expect(card.subject.reply.thread.map(\.author) == ["Bob Martin", "Awa Diop"])
        #expect(card.subject.reply.thread.last?.words == "Parfait")
    }

    @Test func chaqueBlocSuitSonTraitement() {
        let card = Self.layout(Self.input(Self.subject()) { $0.quotedIdentity = .strike })
        let painted = Self.everything(card)
        #expect(!painted.contains("Bob Martin") && !painted.contains("bobm"))
        #expect(painted.contains("Awa Diop"))
        #expect(Self.masks(card).count == 1)
    }

    @Test func leFilSuitLaCitationEtLaReponseViseeLeSien() {
        let card = Self.layout(Self.input(Self.subject(thread: true)) { $0.quotedIdentity = .blur })
        let painted = Self.everything(card)
        #expect(!painted.contains("Zoé Tiers") && !painted.contains("Bob Martin"))
        #expect(painted.contains("Awa Diop : À huit heures"))
        #expect(painted.contains("Fil de commentaires"))
        let line = Self.masks(card).first { $0.trail.contains { $0.text.contains("Demain matin") } }
        #expect(line?.word == Self.anonymous, "les mots du commentaire restent en clair après le nom flouté")
    }

    @Test func lePseudoRemplaceLeNomSansLeLaisserPasser() {
        let card = Self.layout(Self.input(Self.subject()) { $0.replyIdentity = .handle; $0.quotedIdentity = .handle })
        let painted = Self.everything(card)
        #expect(painted.contains("@awadiop") && painted.contains("@bobm"))
        #expect(!painted.contains("Awa Diop") && !painted.contains("Bob Martin"))
    }

    @Test func unFormatSansMasqueGardeLeTitreDeLaConversation() {
        #expect(Self.input(Self.subject(), title: "Bob Martin") { _ in }.title == "Bob Martin")
        #expect(Self.input(Self.subject(), title: "Les voisins") { $0.quotedIdentity = .blur }.title == "Les voisins")
    }

    // MARK: - Les dessins

    @Test func leMotNEstEcritQuePourEtreFloute() throws {
        let of = { (identity: ImagerIdentity) in
            try #require(Self.masks(Self.layout(Self.input(Self.subject(media: false)) { $0.replyIdentity = identity })).first)
        }
        let blur = try of(.blur)
        #expect(blur.word == Self.anonymous && blur.height == 44)
        #expect(abs(blur.blurRadius - 44 * 0.28) < 0.001 && abs(blur.overflow - 44 * 0.3) < 0.001)
        let strike = try of(.strike)
        #expect(strike.word == nil && abs(strike.barHeight - 44 * 0.72) < 0.001)
        #expect(strike.width == Self.measure(Self.anonymous, strike.font), "la barre a la largeur du mot, jamais celle du nom")
        let particles = try of(.particles)
        #expect(particles.word == nil)
        #expect(particles.grains.count == ImagerGrain.scattered(width: particles.width, height: particles.height).count)
        #expect(particles.grains.allSatisfy { $0.x >= particles.x && $0.x <= particles.x + particles.width })
    }

    @Test func uneMaquetteCentreeCentreLaLigneMasqueeEntiere() throws {
        let card = Self.layout(Self.input(Self.subject(media: false)) {
            $0.replyIdentity = .strike
            $0.disposition.decor.alignment = .center
        })
        let mask = try #require(Self.masks(card).first)
        let zone = try #require(card.regions.first { $0.part == .reply })
        #expect(abs((mask.lineStart + mask.lineEnd) / 2 - (zone.x + zone.width / 2)) < 0.01)
    }

    @Test func uneSignatureMasqueeResteDansLaCarte() {
        for label in ["Anonyme", "مجهول"] {
            var format = MessageCardFormat.initial
            format.replyIdentity = .strike
            format.showTimes = true
            format.disposition.authorPlacement = .after
            let input = MessageCardInput.of(subject: Self.subject(media: false), format: format, handle: nil, conversationTitle: nil, anonymousLabel: label,
                                            formatDate: { _ in "" }, formatTime: { _ in "14:32" })
            let card = Self.layout(input)
            #expect(Self.masks(card).allSatisfy { $0.lineStart >= 0 && $0.lineEnd <= card.width && $0.x >= $0.lineStart && $0.x + $0.width <= $0.lineEnd + 0.01 })
        }
    }

    @Test func leNomEtLaPastilleSeTouchent() {
        let card = Self.layout(Self.input(Self.subject()) { $0.kindBadge = .full })
        #expect(Set((card.regions + card.nameRegions).map(\.part)).isSuperset(of: [.author, .quotedAuthor, .kind]))
        let hidden = Self.layout(Self.input(Self.subject()) { $0.replyIdentity = .hidden })
        #expect(hidden.nameRegions.map(\.part) == [.quotedAuthor])
    }

    // MARK: - Le type

    @Test func laPastilleOuvreLaCarteAVingtHuitDeLaSuite() throws {
        let card = Self.layout(Self.input(Self.subject(), title: "Les voisins") { $0.kindBadge = .full })
        let kind = try #require(card.regions.first { $0.part == .kind })
        let header = try #require(card.regions.first { $0.part == .header })
        #expect(kind.height == 52 && header.y == kind.y + 80)
        #expect(Self.texts(card).contains("Commentaire"))
        #expect(card.regions.map(\.y).min() == kind.y)
    }

    @Test func laPastilleNExisteNiParDefautNiSurUnMessage() {
        #expect(Self.input(Self.subject()) { _ in }.kind == nil)
        #expect(Self.input(Self.subject(kind: nil)) { $0.kindBadge = .full }.kind == nil)
        let icon = Self.input(Self.subject()) { $0.kindBadge = .icon }.kind
        #expect(icon?.word == nil && icon?.glyph == .comment)
    }

    // MARK: - Le format

    @Test func lesTraitementsLeTypeEtLExtraitSEnregistrent() throws {
        var format = MessageCardFormat.initial
        format.replyIdentity = .particles
        format.quotedIdentity = .hidden
        format.kindBadge = .icon
        format.disposition.clip = .q2
        #expect(MessageCardFormat.parse(format.serialized) == format)
    }

    @Test func unFormatDAvantSeRelit() throws {
        let raw = { (authors: Bool, quoted: Bool, reply: Bool, handles: Bool) in
            """
            {"template":"neige.systeme.bulles","showConversationTitle":false,"showAuthors":\(authors),"showDate":false,\
            "anonymizeQuoted":\(quoted),"anonymizeReply":\(reply),"useHandles":\(handles),"clipLength":30}
            """
        }
        let named = try #require(MessageCardFormat.parse(raw(true, false, false, false)))
        #expect(named.replyIdentity == .name && named.quotedIdentity == .name && named.disposition.clip == .s30 && named.kindBadge == .none)
        let mixed = try #require(MessageCardFormat.parse(raw(true, true, false, true)))
        #expect(mixed.replyIdentity == .handle && mixed.quotedIdentity == .anonymous)
        let bare = try #require(MessageCardFormat.parse(raw(false, true, true, true)))
        #expect(bare.replyIdentity == .hidden && bare.quotedIdentity == .hidden)
    }

    // MARK: - Le son en fond

    static func voice(_ style: MessageCardAudioStyle, time: Double? = nil, backdrop: MessageCardBackdrop? = nil, visual: Bool = false) -> MessageCardLayout {
        var disposition = MessageCardDisposition.standard
        disposition.mediaLayout = .backdrop
        disposition.audioStyle = style
        let sound = MessageCardMedia(id: "s", kind: .audio, duration: 40, name: "Répétition générale")
        var input = MessageCardInput(quoted: nil, reply: MessageCardPart(author: "Awa", text: "Écoute ça"), template: MessageCardTemplates.defaultID, handle: nil,
                                     media: visual ? [MessageCardMedia(id: "p", kind: .image), sound] : [sound], disposition: disposition,
                                     clip: time.map { _ in MessageCardClip(start: 0, duration: 40) }, time: time)
        input.backdrop = backdrop
        return layout(input)
    }

    @Test(arguments: MessageCardAudioStyle.allCases)
    func leLecteurCouvreLaCarteSousLeVoile(_ style: MessageCardAudioStyle) throws {
        let card = Self.voice(style)
        guard case let .panel(veil)? = card.backdrop.last else { Issue.record("pas de voile"); return }
        #expect(veil.width == card.width && veil.height == card.height)
        #expect(!card.regions.contains { $0.part == .media }, "rien ne reste dans la colonne")
        #expect(Self.texts(card).contains("0:40") && Self.texts(card).contains("Écoute ça"))
        let bars = card.backdrop.compactMap { if case let .bar(bar) = $0 { return bar } else { return nil } }
        switch style {
        case .wave:
            #expect(bars.allSatisfy { abs($0.y + $0.height / 2 - card.height / 2) < 0.01 && $0.height <= card.height * 0.5 + 0.01 })
        case .spectrum:
            #expect(bars.allSatisfy { abs($0.y + $0.height - card.height) < 0.01 && $0.height <= card.height * 0.6 + 0.01 })
        case .pill:
            #expect(card.backdrop.contains { if case let .dot(dot) = $0 { return abs(dot.radius - 0.34 * min(card.width, card.height)) < 0.01 } else { return false } })
        case .ticket:
            #expect(Self.flat(card.backdrop).contains { if case let .text(text) = $0 { return abs(text.font.size - card.width * 0.12) < 1 } else { return false } })
        }
    }

    @Test func lesBarresJoueesPrennentLAccentPendantLExport() {
        let accent = MessageCardTemplates.defaultID.palette.palette.accent
        let bars = Self.voice(.wave, time: 20).backdrop.compactMap { if case let .bar(bar) = $0 { return bar.color } else { return nil } }
        #expect(abs(bars.filter { $0 == accent }.count - bars.count / 2) <= 1)
    }

    @Test func unFondChoisiOuUnVisuelLaissentLeLecteurDansLaColonne() {
        #expect(Self.voice(.wave, visual: true).regions.contains { $0.part == .media })
        let chosen = Self.voice(.wave, backdrop: MessageCardBackdrop(media: MessageCardMedia(id: MessageCardBackdrop.mediaID, kind: .image), veil: 0.4))
        #expect(chosen.regions.contains { $0.part == .media })
    }
}
