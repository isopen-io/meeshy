import Foundation

/// **UN LIEN PEINT À PART** (#25964) — ce que la carte sait de l'ADRESSE que la
/// réponse porte : la forme voulue, sa place contre le texte, les mots de son
/// aperçu et, quand il en a une, son image. Une adresse laissée dans le texte
/// (`ImagerLinkForm.text`) n'en a pas.
public struct MessageCardWebLink: Equatable, Sendable {
    /// L'identifiant sous lequel l'application remet les pixels de l'aperçu (`MessageCardPictures`).
    public static let mediaID = "meeshy.link"
    /// Celui de l'avatar d'un contenu Meeshy.
    public static let avatarID = "meeshy.link.avatar"

    public let form: ImagerLinkForm
    public let place: ImagerLinkPlace
    public let face: ImagerLinkFace
    /// Ce que la pastille écrit : le titre de l'aperçu, sinon l'adresse.
    public let label: String
    public let image: MessageCardMedia?
    /// Le contenu Meeshy que l'adresse désigne — `nil` : un site, ou un contenu qu'on n'a pas pu lire.
    public let content: ImagerContentFace?
    public let hasAvatar: Bool

    public init?(_ link: ImagerLink, preview: ImagerLinkPreview?, form: ImagerLinkForm, place: ImagerLinkPlace, image: MessageCardMedia?,
                 content: ImagerContentFace? = nil, hasAvatar: Bool = false) {
        guard form != .text else { return nil }
        let face = link.face(preview)
        self.form = form
        self.place = place
        self.face = face
        self.label = MessageCardText.nonBlank(preview?.title) == nil ? link.address : face.title
        self.image = image
        self.content = content
        self.hasAvatar = hasAvatar && content?.author != nil
    }

    /// L'image qui couvre la carte — le lien « en fond ».
    var backdrop: MessageCardMedia? { form == .backdrop ? image : nil }
}

enum MessageCardWebLinkMetrics {
    /// L'espace entre le bloc et le texte de la réponse.
    static let gap: Double = 28
    static let chipHeight: Double = 76
    static let chipGlyph: Double = 34
    static let chipGap: Double = 16
    static let cardHeight: Double = 184
    static let radius: Double = 32
    static let pad: Double = 28
    static let bannerRatio: Double = 0.525
    static let bannerShare: Double = 0.42
    /// Sous cette hauteur, une bannière ne montre plus son image : elle cède à la carte.
    static let bannerImageFloor: Double = 120
}

/// Le bloc calculé : sa taille, et ses opérations une fois son coin posé.
struct MessageCardWebLinkBlock {
    let width: Double
    let height: Double
    let paint: (_ x: Double, _ y: Double) -> [MessageCardOp]
}

/// Le bloc du lien, posé contre les lignes d'une réponse.
struct MessageCardPlacedWebLink {
    let block: MessageCardWebLinkBlock
    let place: ImagerLinkPlace
    /// La largeur de la colonne qui le porte.
    let columnWidth: Double
    let isCentred: Bool

    /// Le bord gauche du bloc dans une colonne dont le texte part de `start` ;
    /// `middle` est l'axe où la maquette centre ses lignes.
    func x(start: Double, middle: Double, rtl: Bool) -> Double {
        let left = rtl ? start - columnWidth : start
        let slack = columnWidth - block.width
        guard isCentred else { return rtl ? left + slack : left }
        return min(left + slack, max(left, middle - block.width / 2))
    }
}

/// **LA MISE EN PAGE DU BLOC D'UN LIEN** — LOI PURE, jumelle de
/// `message-card-link-block.ts` (web), cotes de `docs/product/imager-vue-finale.md` § 4.
///
/// Le bloc tient dans la place qu'on lui laisse (`room`) : l'image de la
/// bannière rétrécit d'abord, puis la bannière cède à la carte, et la carte à
/// la pastille. Le texte de la réponse n'est jamais poussé hors de la carte.
struct MessageCardWebLinkTypesetter {
    let link: MessageCardWebLink
    let width: Double
    let room: Double
    /// La hauteur utile de la carte.
    let budget: Double
    let palette: MessageCardPalette
    let rtl: Bool
    let framing: MessageCardFraming
    let measure: MessageCardMeasure

    typealias Metrics = MessageCardWebLinkMetrics

    struct Line {
        let text: String
        let font: MessageCardFont
        let height: Double
        let color: MessageCardColor
    }

    struct Style {
        let weight: Int
        let size: Double
        let height: Double
        let color: MessageCardColor
        let count: Int
    }

    func block() -> MessageCardWebLinkBlock {
        if link.form == .content, let content = contentCard() { return content }
        if link.form == .banner, let banner = banner() { return banner }
        let isPanel = link.form != .chip && link.form != .backdrop
        return isPanel && room >= Metrics.cardHeight ? card() : chip()
    }

    // MARK: - Les trois formes

    private func chip() -> MessageCardWebLinkBlock {
        let chrome = 2 * Metrics.pad + Metrics.chipGlyph + Metrics.chipGap
        let style = Style(weight: 600, size: 30, height: Metrics.chipHeight, color: palette.replyInk, count: 1)
        let line = lines(link.label, style, width: width - chrome)
        let written = line.first.map { measure($0.text, $0.font) } ?? 0
        let wide = min(width, written.rounded(.up) + chrome)
        return MessageCardWebLinkBlock(width: wide, height: Metrics.chipHeight) { x, y in
            let toward: Double = rtl ? -1 : 1
            let start = rtl ? x + wide - Metrics.pad : x + Metrics.pad
            return [
                panel(x: x, y: y, width: wide, height: Metrics.chipHeight, radius: Metrics.chipHeight / 2, color: palette.quotePanel),
                .glyph(MessageCardGlyphOp(glyph: .chain, x: start + toward * Metrics.chipGlyph / 2, y: y + Metrics.chipHeight / 2,
                                          size: Metrics.chipGlyph, color: palette.accent)),
            ] + paint(line, x: start + toward * (Metrics.chipGlyph + Metrics.chipGap), y: y)
        }
    }

    private func card() -> MessageCardWebLinkBlock {
        let side = Metrics.cardHeight
        let room = width - side - 2 * Metrics.pad
        let face = link.face
        let written = lines(face.title, Style(weight: 700, size: 34, height: 44, color: palette.replyInk, count: 2), width: room)
            + lines(face.detail, Style(weight: 400, size: 26, height: 36, color: palette.quoteInk, count: 1), width: room)
            + lines(face.host == face.title ? nil : face.host, Style(weight: 600, size: 26, height: 36, color: palette.quoteInk, count: 1), width: room)
        return MessageCardWebLinkBlock(width: width, height: side) { x, y in
            let lead = rtl ? x + width - side : x
            return [panel(x: x, y: y, width: width, height: side, radius: Metrics.radius, color: palette.quotePanel)]
                + self.lead(x: lead, y: y, side: side)
                + paint(written, x: rtl ? lead - Metrics.pad : lead + side + Metrics.pad, y: y + (side - Self.height(written)) / 2)
        }
    }

    /// `nil` quand le lien n'a pas d'image, ou pas la place d'en montrer une.
    private func banner() -> MessageCardWebLinkBlock? {
        guard let image = link.image else { return nil }
        let room = width - 2 * Metrics.pad
        let face = link.face
        let written = lines(face.host == face.title ? nil : face.host, Style(weight: 600, size: 26, height: 38, color: palette.quoteInk, count: 1), width: room)
            + lines(face.title, Style(weight: 700, size: 36, height: 46, color: palette.replyInk, count: 2), width: room)
            + lines(face.detail, Style(weight: 400, size: 28, height: 38, color: palette.quoteInk, count: 2), width: room)
        let below = Self.height(written) + 2 * Metrics.pad
        let picture = min(messageCardRound(width * Metrics.bannerRatio), messageCardRound(budget * Metrics.bannerShare), (self.room - below).rounded(.down))
        guard picture >= Metrics.bannerImageFloor else { return nil }
        return MessageCardWebLinkBlock(width: width, height: picture + below) { x, y in
            [
                panel(x: x, y: y, width: width, height: picture + below, radius: Metrics.radius, color: palette.quotePanel),
                .media(MessageCardMediaOp(mediaID: image.id, kind: image.kind, x: x, y: y, width: width, height: picture, radius: Metrics.radius,
                                          placeholder: palette.quotePanel, framing: framing, corners: .top)),
            ] + paint(written, x: rtl ? x + width - Metrics.pad : x + Metrics.pad, y: y + picture + Metrics.pad)
        }
    }

    /// Le carré de tête d'une carte : l'image de l'aperçu, sinon le monogramme de l'hôte.
    private func lead(x: Double, y: Double, side: Double) -> [MessageCardOp] {
        let corners: MessageCardCorners = rtl ? .right : .left
        if let image = link.image {
            return [.media(MessageCardMediaOp(mediaID: image.id, kind: image.kind, x: x, y: y, width: side, height: side, radius: Metrics.radius,
                                              placeholder: palette.accent, corners: corners, framable: false))]
        }
        return [
            .panel(MessageCardRectOp(x: x, y: y, width: side, height: side, radius: Metrics.radius, color: palette.accent, corners: corners)),
            .text(MessageCardTextOp(text: link.face.monogram, x: x + side / 2, y: y + side / 2 + 26, font: MessageCardFont(face: .system(800), size: 72),
                                    color: palette.accent.legibleInk, align: .center, direction: .ltr)),
        ]
    }

    // MARK: - Les lignes

    func lines(_ text: String?, _ style: Style, width: Double) -> [Line] {
        guard let text else { return [] }
        let font = MessageCardFont(face: .system(style.weight), size: style.size)
        let wrapped = MessageCardText.wrap(text, maxWidth: width, font: font, measure: measure)
        return MessageCardText.truncate(wrapped, count: style.count, maxWidth: width, font: font, measure: measure)
            .map { Line(text: $0, font: font, height: style.height, color: style.color) }
    }

    static func height(_ lines: [Line]) -> Double { lines.reduce(0) { $0 + $1.height } }

    func paint(_ lines: [Line], x: Double, y: Double) -> [MessageCardOp] {
        var top = y
        return lines.map { line in
            let baseline = top + messageCardRound((line.height + line.font.size * 0.72) / 2)
            top += line.height
            return .text(MessageCardTextOp(text: line.text, x: x, y: baseline, font: line.font, color: line.color, align: rtl ? .right : .left,
                                           direction: MessageCardText.direction(of: line.text), pinned: true))
        }
    }

    func panel(x: Double, y: Double, width: Double, height: Double, radius: Double, color: MessageCardColor) -> MessageCardOp {
        .panel(MessageCardRectOp(x: x, y: y, width: width, height: height, radius: radius, color: color))
    }
}

extension MessageCardColor {
    /// L'encre qui se lit SUR cette couleur : blanche, ou sombre sur une couleur claire.
    var legibleInk: MessageCardColor {
        let channel: (Double) -> Double = { $0 <= 0.03928 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
        let luminance = 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue)
        return luminance > 0.4 ? .hex("#0F172A") : .hex("#FFFFFF")
    }
}
