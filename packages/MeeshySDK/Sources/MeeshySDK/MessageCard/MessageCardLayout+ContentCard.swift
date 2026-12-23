import Foundation

/// **UN CONTENU MEESHY, TEL QU'UNE CARTE LE MONTRE** (#26087) — projection PURE
/// de la carte de conversation (`ContentCard`) : son auteur, son type, son texte
/// servi, son visuel et ses deux compteurs. Ni heure relative — elle serait
/// fausse demain —, ni état du lecteur, ni commande.
public struct ImagerContentFace: Equatable, Sendable {
    public enum Visual: Equatable, Sendable {
        case none
        case picture(aspect: Double)
        case video(aspect: Double, seconds: Int?)
        case sound(seconds: Int?)
    }

    public let kind: ImagerKind
    /// Le mot du type, celui de la carte de conversation.
    public let word: String
    /// `nil` : l'auteur est aussi un auteur que la carte tait.
    public let author: String?
    public let text: String?
    public let visual: Visual
    public let likes: Int
    public let bookmarks: Int

    /// Seul un contenu PUBLIC quitte Meeshy sur une image — audience absente ou restreinte : `nil`.
    public init?(_ card: ContentCard, word: String) {
        guard card.isPublic else { return nil }
        let story = card.kind == .reel || card.kind == .story
        kind = ImagerKind(card.kind)
        self.word = word
        author = MessageCardText.nonBlank(card.author.name)
        text = MessageCardText.nonBlank([card.moodEmoji, card.text].compactMap { $0 }.joined(separator: " "))
        visual = Self.visual(of: card, aspect: story ? 2.0 / 3.0 : nil)
        likes = card.stats.likes
        bookmarks = card.stats.bookmarks
    }

    init(kind: ImagerKind, word: String, author: String?, text: String?, visual: Visual, likes: Int, bookmarks: Int) {
        self.kind = kind
        self.word = word
        self.author = author
        self.text = text
        self.visual = visual
        self.likes = likes
        self.bookmarks = bookmarks
    }

    /// L'auteur partage souvent SON contenu : tu sur la carte, il l'est aussi ici.
    public func withholding(_ names: Set<String>) -> ImagerContentFace {
        guard let author, ImagerWithheld.holds(names, in: author) else { return self }
        return ImagerContentFace(kind: kind, word: word, author: nil, text: text, visual: visual, likes: likes, bookmarks: bookmarks)
    }

    private static func visual(of card: ContentCard, aspect: Double?) -> Visual {
        if case .sound(let sound) = card.visual { return .sound(seconds: sound.durationSeconds) }
        guard let media = card.media, media.imageURL != nil else { return .none }
        let shown = aspect ?? min(max(media.aspectRatio, ContentCard.aspectRatioRange.lowerBound), ContentCard.aspectRatioRange.upperBound)
        return media.kind == .video ? .video(aspect: shown, seconds: media.durationSeconds) : .picture(aspect: shown)
    }
}

public extension ImagerKind {
    init(_ type: PostType) {
        switch type {
        case .post: self = .post
        case .reel: self = .reel
        case .story: self = .story
        case .status: self = .mood
        }
    }
}

public extension ContentCard {
    /// Le contenu se lit par n'importe qui : lui seul peut figurer sur une image qui part (fail-closed).
    var isPublic: Bool { PostCommentCardComposition.isPublicAudience(visibility) }
}

/// Un nom tu ne revient pas par un autre chemin : un titre, un aperçu, un contenu lié.
public enum ImagerWithheld {
    static func holds(_ names: Set<String>, in text: String) -> Bool {
        names.contains { !$0.isEmpty && text.range(of: $0, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
    }

    /// L'aperçu d'un lien, sauf s'il porte un nom tu.
    public static func preview(_ preview: ImagerLinkPreview?, names: Set<String>) -> ImagerLinkPreview? {
        guard let preview else { return nil }
        let clean: (String?) -> String? = { text in text.flatMap { holds(names, in: $0) ? nil : $0 } }
        return ImagerLinkPreview(title: clean(preview.title), description: clean(preview.description))
    }
}

enum MessageCardContentMetrics {
    /// Le visuel laisse toujours lire le message qui porte le lien.
    static let pictureShare: Double = 0.62
    static let pictureFloor: Double = 320
    static let avatar: Double = 56
    static let gap: Double = 16
    static let nameFont = MessageCardFont(face: .system(600), size: 28)
    static let pillFont = MessageCardFont(face: .system(600), size: 22)
    static let pillHeight: Double = 40
    static let pillGlyph: Double = 22
    static let pillGap: Double = 8
    static let statFont = MessageCardFont(face: .system(600), size: 24)
    static let statGlyph: Double = 26
    static let player: Double = 88
    static let textLine: Double = 42
    static let topVeil: Double = 128
    static let bottomVeil: Double = 100
    static let onMedia = MessageCardColor.rgba(0, 0, 0, 0.38)
}

/// Où se pose un bandeau, et de quelles encres.
private struct ContentBandInks {
    let name: MessageCardColor
    let pill: MessageCardColor
    let pillInk: MessageCardColor
}

extension MessageCardWebLinkTypesetter {
    private typealias Content = MessageCardContentMetrics

    /// La carte de contenu — `nil` : pas de contenu lu, ou pas la place ; la carte de lien prend le relais.
    func contentCard() -> MessageCardWebLinkBlock? {
        guard let content = link.content else { return nil }
        switch (content.visual, link.image) {
        case let (.picture(aspect), image?): return picture(content, image: image, aspect: aspect, film: nil)
        case let (.video(aspect, seconds), image?): return picture(content, image: image, aspect: aspect, film: .some(seconds))
        default: return written(content)
        }
    }

    private var white: MessageCardColor { MessageCardLayoutEngine.white }
    private var toward: Double { rtl ? -1 : 1 }
    private func start(_ x: Double) -> Double { rtl ? x + width - Metrics.pad : x + Metrics.pad }
    private func end(_ x: Double) -> Double { rtl ? x + Metrics.pad : x + width - Metrics.pad }

    private func words(_ content: ImagerContentFace, count: Int) -> [Line] {
        guard count > 0 else { return [] }
        return lines(content.text, Style(weight: 500, size: 30, height: Content.textLine, color: palette.replyInk, count: count), width: width - 2 * Metrics.pad)
    }

    private func picture(_ content: ImagerContentFace, image: MessageCardMedia, aspect: Double, film: Int??) -> MessageCardWebLinkBlock? {
        let written = words(content, count: 3)
        let below = written.isEmpty ? 0 : Self.height(written) + 2 * Metrics.pad
        let tall = min(messageCardRound(width / aspect), (budget * Content.pictureShare).rounded(.down), (room - below).rounded(.down))
        guard tall >= Content.pictureFloor else { return nil }
        return MessageCardWebLinkBlock(width: width, height: tall + below) { x, y in
            [
                panel(x: x, y: y, width: width, height: tall + below, radius: Metrics.radius, color: palette.quotePanel),
                .media(MessageCardMediaOp(mediaID: image.id, kind: image.kind, x: x, y: y, width: width, height: tall, radius: Metrics.radius,
                                          placeholder: palette.quotePanel, framing: framing, corners: written.isEmpty ? .all : .top)),
            ]
                + veils(content, clock: film ?? nil, x: x, y: y, tall: tall, roundFoot: written.isEmpty)
                + band(content, x: x, y: y, inks: ContentBandInks(name: white, pill: Content.onMedia, pillInk: white))
                + stats(content, x: x, middle: y + tall - 36, ink: white)
                + (film.map { sign(seconds: $0, x: x, y: y, tall: tall) } ?? [])
                + paint(written, x: start(x), y: y + tall + Metrics.pad)
        }
    }

    private func written(_ content: ImagerContentFace) -> MessageCardWebLinkBlock? {
        let head = Content.avatar + 2 * Metrics.pad
        var player: Double = 0
        if case .sound = content.visual { player = Content.player + Metrics.pad }
        let figures = content.likes > 0 || content.bookmarks > 0 ? Content.statGlyph + Metrics.pad : 0
        let fits = Int(((room - head - player - figures - Metrics.pad) / Content.textLine).rounded(.down))
        guard room >= head + player + figures, content.text == nil || fits >= 1 else { return nil }
        let written = words(content, count: min(6, fits))
        let text = written.isEmpty ? 0 : Self.height(written) + Metrics.pad
        let height = head + text + player + figures
        return MessageCardWebLinkBlock(width: width, height: height) { x, y in
            var ops = [panel(x: x, y: y, width: width, height: height, radius: Metrics.radius, color: palette.quotePanel)]
                + band(content, x: x, y: y, inks: ContentBandInks(name: palette.replyInk, pill: palette.replyPanel, pillInk: palette.replyInk))
                + paint(written, x: start(x), y: y + head)
            if case .sound(let seconds) = content.visual { ops += self.player(seconds: seconds, x: x, middle: y + head + text + Content.player / 2) }
            return ops + stats(content, x: x, middle: y + head + text + player + Content.statGlyph / 2, ink: palette.quoteInk)
        }
    }

    // MARK: - Les morceaux

    private func veils(_ content: ImagerContentFace, clock: Int?, x: Double, y: Double, tall: Double, roundFoot: Bool) -> [MessageCardOp] {
        let top = MessageCardFadeOp(rect: MessageCardRectOp(x: x, y: y, width: width, height: Content.topVeil, radius: Metrics.radius,
                                                            color: .rgba(0, 0, 0, 0.6), corners: .top), fromTop: true)
        guard content.likes > 0 || content.bookmarks > 0 || clock != nil else { return [.fade(top)] }
        let foot = MessageCardRectOp(x: x, y: y + tall - Content.bottomVeil, width: width, height: Content.bottomVeil, radius: Metrics.radius,
                                     color: .rgba(0, 0, 0, 0.55), corners: roundFoot ? [.bottomLeft, .bottomRight] : [])
        return [.fade(top), .fade(MessageCardFadeOp(rect: foot, fromTop: false))]
    }

    /// L'avatar et le nom au départ, la pastille du type à la fin.
    private func band(_ content: ImagerContentFace, x: Double, y: Double, inks: ContentBandInks) -> [MessageCardOp] {
        let middle = y + Metrics.pad + Content.avatar / 2
        let word = measure(content.word, Content.pillFont).rounded(.up)
        let pill = Content.pillGlyph + Content.pillGap + word + 2 * Content.gap
        let lead = end(x) - toward * (pill - Content.gap)
        let badge: [MessageCardOp] = [
            panel(x: rtl ? end(x) : end(x) - pill, y: middle - Content.pillHeight / 2, width: pill, height: Content.pillHeight,
                  radius: Content.pillHeight / 2, color: inks.pill),
            .glyph(MessageCardGlyphOp(glyph: content.kind.glyph, x: lead + toward * Content.pillGlyph / 2, y: middle, size: Content.pillGlyph, color: inks.pillInk)),
            line(content.word, x: lead + toward * (Content.pillGlyph + Content.pillGap), middle: middle, font: Content.pillFont, color: inks.pillInk),
        ]
        guard let author = content.author else { return badge }
        let first = start(x)
        let portrait = MessageCardFrame(x: rtl ? first - Content.avatar : first, y: middle - Content.avatar / 2, width: Content.avatar, height: Content.avatar)
        let nameRoom = max(40, width - 2 * Metrics.pad - Content.avatar - 2 * Content.gap - pill)
        let name = MessageCardText.truncate(MessageCardText.wrap(author, maxWidth: nameRoom, font: Content.nameFont, measure: measure), count: 1,
                                            maxWidth: nameRoom, font: Content.nameFont, measure: measure).first ?? author
        return avatar(author, in: portrait)
            + [line(name, x: first + toward * (Content.avatar + Content.gap), middle: middle, font: Content.nameFont, color: inks.name)]
            + badge
    }

    private func avatar(_ author: String, in frame: MessageCardFrame) -> [MessageCardOp] {
        if link.hasAvatar {
            return [.media(MessageCardMediaOp(mediaID: MessageCardWebLink.avatarID, kind: .image, x: frame.x, y: frame.y, width: frame.width, height: frame.height,
                                              radius: frame.width / 2, placeholder: palette.accent, framable: false))]
        }
        let middle = (x: frame.x + frame.width / 2, y: frame.y + frame.height / 2)
        let initial = author.drop { $0 == "@" }.prefix(1).uppercased()
        return [
            .dot(MessageCardDotOp(x: middle.x, y: middle.y, radius: frame.width / 2, color: palette.accent)),
            .text(MessageCardTextOp(text: initial, x: middle.x, y: middle.y + 9, font: MessageCardFont(face: .system(700), size: 24),
                                    color: palette.accent.legibleInk, align: .center, direction: .ltr, pinned: true)),
        ]
    }

    /// Le cœur et les favoris, leurs chiffres seuls — un compteur vide ne se peint pas.
    private func stats(_ content: ImagerContentFace, x: Double, middle: Double, ink: MessageCardColor) -> [MessageCardOp] {
        var cursor = start(x)
        return [(MessageCardGlyph.heart, content.likes), (.bookmark, content.bookmarks)].filter { $0.1 > 0 }.flatMap { glyph, count -> [MessageCardOp] in
            let figure = String(count)
            let ops: [MessageCardOp] = [
                .glyph(MessageCardGlyphOp(glyph: glyph, x: cursor + toward * Content.statGlyph / 2, y: middle, size: Content.statGlyph, color: ink)),
                line(figure, x: cursor + toward * (Content.statGlyph + 10), middle: middle, font: Content.statFont, color: ink),
            ]
            cursor += toward * (Content.statGlyph + 10 + measure(figure, Content.statFont).rounded(.up) + Metrics.pad)
            return ops
        }
    }

    /// Le signe d'une vidéo, et sa durée contre la fin.
    private func sign(seconds: Int?, x: Double, y: Double, tall: Double) -> [MessageCardOp] {
        let center = (x: x + width / 2, y: y + tall / 2)
        let play: [MessageCardOp] = [
            .dot(MessageCardDotOp(x: center.x, y: center.y, radius: 52, color: Content.onMedia)),
            .glyph(MessageCardGlyphOp(glyph: .play, x: center.x, y: center.y, size: 46, color: white)),
        ]
        return play + (seconds.map { [clock($0, x: x, middle: y + tall - 36, ink: white)] } ?? [])
    }

    private func player(seconds: Int?, x: Double, middle: Double) -> [MessageCardOp] {
        let radius = Content.player / 2
        let disc = start(x) + toward * radius
        let from = start(x) + toward * (Content.player + 20)
        let to = end(x) - toward * (seconds == nil ? 0 : 110)
        let count = 32
        let step = max(1, abs(to - from)) / Double(count)
        let bars = MessageCardMedia.syntheticSamples(seed: link.face.title, count: count).enumerated().map { index, level -> MessageCardOp in
            let tall = max(8, level * 56)
            return .bar(MessageCardRectOp(x: min(from, to) + step * Double(index), y: middle - tall / 2, width: step * 0.5, height: tall, radius: step * 0.25, color: palette.replyInk))
        }
        return [
            .dot(MessageCardDotOp(x: disc, y: middle, radius: radius, color: palette.accent)),
            .glyph(MessageCardGlyphOp(glyph: .play, x: disc, y: middle, size: 36, color: palette.accent.legibleInk)),
        ] + bars + (seconds.map { [clock($0, x: x, middle: middle, ink: palette.replyInk)] } ?? [])
    }

    private func clock(_ seconds: Int, x: Double, middle: Double, ink: MessageCardColor) -> MessageCardOp {
        .text(MessageCardTextOp(text: MediaFormat.duration(Double(seconds)), x: end(x), y: middle + 9, font: Content.statFont, color: ink,
                                align: rtl ? .left : .right, direction: .ltr, pinned: true))
    }

    private func line(_ text: String, x: Double, middle: Double, font: MessageCardFont, color: MessageCardColor) -> MessageCardOp {
        .text(MessageCardTextOp(text: text, x: x, y: middle + font.size * 0.36, font: font, color: color, align: rtl ? .right : .left,
                                direction: MessageCardText.direction(of: text), pinned: true))
    }
}
