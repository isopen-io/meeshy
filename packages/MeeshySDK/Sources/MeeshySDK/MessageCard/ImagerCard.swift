import Foundation

/// Les choix de CETTE ouverture (#25966) : les éléments masqués et les visuels
/// retirés. Ils tiennent au contenu, jamais au goût : aucun n'entre dans le
/// format enregistré.
public struct ImagerChoices: Equatable, Sendable {
    public var hidden: Set<ImagerPart>
    public var pick: ImagerVisualPick

    public init(hidden: Set<ImagerPart> = [], pick: ImagerVisualPick = ImagerVisualPick()) {
        self.hidden = hidden
        self.pick = pick
    }

    public static let untouched = ImagerChoices()

    public var key: String {
        (hidden.map(\.rawValue).sorted() + pick.excluded.sorted() + [pick.featured ?? "-"]).joined(separator: "~")
    }
}

public struct ImagerCardLink: Equatable, Sendable {
    public let link: ImagerLink
    /// La forme peinte — celle voulue si elle s'offre, sinon la carte.
    public let form: ImagerLinkForm
    public let forms: [ImagerLinkForm]
}

public struct ImagerVisual: Equatable, Sendable, Identifiable {
    public let id: String
    public let kept: Bool
}

/// **LA CARTE QUE L'ATELIER MONTRE** (#25966) — LOI PURE, miroir de
/// `apps/web/src/lib/export/imager-card.ts`. Du contenu et des choix de cette
/// ouverture elle tire, une seule fois pour l'aperçu, les vignettes et
/// l'export : le contenu à peindre, le lien peint à part, et les FAITS dont
/// `ImagerFacet` tire les réglages à offrir.
public struct ImagerCard: Equatable, Sendable {
    public let present: [ImagerPart]
    public let visible: [ImagerPart]
    /// Le contenu tel qu'il se peint : éléments masqués, visuels retirés et lien peint à part déjà ôtés.
    public let subject: MessageCardSubject
    /// Le lien peint — `nil` : aucun, ou masqué.
    public let link: ImagerCardLink?
    /// Les visuels posés avec la réponse, gardés ou retirés — jamais le média de tête.
    public let visuals: [ImagerVisual]
    /// La carte n'en montre qu'un : « une seule », ou en fond.
    public let isExclusive: Bool
    /// Le visuel montré quand elle n'en montre qu'un.
    public let featured: String?
    /// Les visuels recadrés, dans l'ordre où la carte les peint — un sticker s'inscrit en
    /// entier et ne se cadre pas, sauf en fond, où il couvre la carte.
    public let framable: [String]

    /// - Parameters:
    ///   - linkImage: les pixels de l'aperçu du lien sont là.
    ///   - linkContent: le lien désigne un contenu Meeshy public, déjà lu.
    ///   - backdrop: un fond choisi dans la photothèque couvre la carte.
    public init(_ whole: MessageCardSubject, choices: ImagerChoices, disposition: MessageCardDisposition,
                linkImage: Bool, linkContent: Bool = false, backdrop: Bool) {
        let written = ImagerLink(in: whole.reply.voice)
        let present = Self.parts(of: whole, link: written)
        let visible = ImagerPart.visible(present, hidden: choices.hidden)
        let placed = whole.media.filter { $0.media.kind.isVisual && $0.media.id != whole.heroID }.map(\.media.id)
        let withdrawn = Set(placed).intersection(choices.pick.excluded)
        let shown = visible.contains(.media)
        let media = shown ? whole.media.filter { !withdrawn.contains($0.media.id) } : []
        let behind = shown && disposition.mediaLayout == .backdrop && withdrawn.count < placed.count

        var painting = disposition
        painting.heroMediaID = whole.heroID
        painting.featuredMediaID = choices.pick.featured
        let cards = media.map(\.media)
        let body = painting.bodyVisuals(of: cards)

        let image = linkImage && visible.contains(.link)
        let link = written.flatMap { found -> ImagerCardLink? in
            guard visible.contains(.link) else { return nil }
            let taken = backdrop || behind || painting.soundIsBehind(cards)
            return ImagerCardLink(link: found, form: disposition.linkForm.painted(image: linkImage, backdropTaken: taken, content: linkContent),
                                  forms: ImagerLinkForm.offered(image: linkImage, backdropTaken: taken, content: linkContent))
        }
        let form = link?.form ?? disposition.linkForm

        self.present = present
        self.visible = visible
        self.link = link
        self.visuals = shown ? placed.map { ImagerVisual(id: $0, kept: !withdrawn.contains($0)) } : []
        self.isExclusive = behind || disposition.mediaArrangement == .single
        self.featured = body.first?.id
        self.framable = ((painting.heroVisual(of: cards).map { [$0] } ?? []) + (backdrop && behind ? [] : body))
            .filter { !$0.isSticker || behind }.map(\.id)
            + (backdrop ? [MessageCardBackdrop.mediaID] : [])
            + (image && (form == .content || form == .banner || form == .backdrop) ? [MessageCardWebLink.mediaID] : [])
        self.subject = MessageCardSubject(
            quoted: visible.contains(.quote) ? whole.quoted : nil,
            reply: whole.reply.painted(form: form, textHidden: present.contains(.text) && !visible.contains(.text), linkHidden: link == nil),
            sentAt: whole.sentAt, quotedAt: visible.contains(.quote) ? whole.quotedAt : nil,
            media: media, heroID: shown ? whole.heroID : nil, kind: whole.kind
        )
    }

    private static func parts(of whole: MessageCardSubject, link: ImagerLink?) -> [ImagerPart] {
        let says = whole.reply.thread.count > 1 || MessageCardText.nonBlank(link?.words ?? whole.reply.voice) != nil
        return [whole.quoted == nil ? nil : .quote, says ? .text : nil, whole.media.isEmpty ? nil : .media, link == nil ? nil : .link]
            .compactMap { $0 }
    }

    /// La disposition telle que la carte la peint : le visuel choisi est celui qui se montre.
    public func disposition(_ wanted: MessageCardDisposition) -> MessageCardDisposition {
        var painted = wanted
        painted.featuredMediaID = isExclusive ? featured : nil
        return painted
    }

    /// Le bloc du lien, prêt à peindre — `nil` : aucun, ou laissé dans le texte.
    /// - Parameter withheld: les noms que la carte tait (`maskedNames`) — ni l'aperçu ni le contenu lié ne les rend.
    public func webLink(preview: ImagerLinkPreview?, place: ImagerLinkPlace, image: MessageCardMedia?, content: ImagerContentFace? = nil,
                        hasAvatar: Bool = false, withheld: Set<String> = []) -> MessageCardWebLink? {
        link.flatMap {
            MessageCardWebLink($0.link, preview: ImagerWithheld.preview(preview, names: withheld), form: $0.form, place: place, image: image,
                               content: content?.withholding(withheld), hasAvatar: hasAvatar)
        }
    }

    /// Le visuel qui occupe le FOND — le fond choisi, le média « en fond », ou l'image du lien.
    public func backgroundVisual(_ disposition: MessageCardDisposition) -> String? {
        if framable.contains(MessageCardBackdrop.mediaID) { return MessageCardBackdrop.mediaID }
        if disposition.mediaLayout == .backdrop, let featured, framable.contains(featured) { return featured }
        return link?.form == .backdrop && framable.contains(MessageCardWebLink.mediaID) ? MessageCardWebLink.mediaID : nil
    }

    public func facts(format: MessageCardFormat, hasTitle: Bool, composes: Bool, languages: Int,
                      moving: Bool, scrolls: Bool) -> ImagerFacts {
        ImagerFacts(
            composes: composes,
            publication: subject.kind != nil,
            quote: subject.namesAnother,
            header: (format.showConversationTitle && hasTitle) || format.showDate,
            names: format.replyIdentity != .hidden || (subject.namesAnother && format.quotedIdentity != .hidden) || format.showTimes,
            visuals: visuals.filter(\.kept).count,
            withdrawn: visuals.filter { !$0.kept }.count,
            framable: framable.count,
            audio: subject.media.filter { $0.media.kind == .audio }.count,
            languages: languages,
            moving: moving,
            scrolls: scrolls,
            link: link != nil,
            mediaPlace: format.disposition.mediaLayout,
            arrangement: format.disposition.mediaArrangement,
            linkForm: link?.form ?? format.disposition.linkForm
        )
    }
}

extension MessageCardPart {
    /// La ligne où le lien se lit : la première, parmi celles visées, qui en porte un — sinon la dernière.
    private var voiceIndex: Int? {
        thread.firstIndex { $0.isReply && ImagerLink(in: $0.words) != nil } ?? thread.indices.last
    }

    /// Là où le lien se lit : la ligne visée d'un fil, sinon le texte.
    var voice: String { voiceIndex.map { thread[$0].words } ?? text }

    func painted(form: ImagerLinkForm, textHidden: Bool, linkHidden: Bool) -> MessageCardPart {
        let words = ImagerLink.paintedText(voice, form: form, textHidden: textHidden, linkHidden: linkHidden) ?? ""
        guard words != voice || textHidden else { return self }
        guard let index = voiceIndex, !textHidden else { return MessageCardPart(author: author, text: words, handle: handle, heading: heading) }
        var lines = thread
        lines[index] = lines[index].saying(words)
        return MessageCardPart(author: author, text: lines.map(\.text).joined(separator: "\n"), handle: handle, thread: lines, heading: heading)
    }
}

public extension ImagerTouch {
    /// Le peintre nomme `link` la liaison entre la citation et la réponse, et `webLink` l'adresse.
    init(_ part: MessageCardPartID) {
        switch part {
        case .header: self = .header
        case .quote: self = .quote
        case .link: self = .connector
        case .reply: self = .reply
        case .media: self = .media
        case .transcript: self = .transcript
        case .webLink: self = .link
        case .kind: self = .kind
        case .author: self = .author
        case .quotedAuthor: self = .quotedAuthor
        case .background: self = .background
        }
    }
}
