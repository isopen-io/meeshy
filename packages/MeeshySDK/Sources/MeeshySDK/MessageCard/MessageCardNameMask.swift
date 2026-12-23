import Foundation

/// **UN NOM MASQUÉ, SUR SA LIGNE** (#26087) — contrat
/// `docs/product/imager-vue-finale.md` § 7. Le peintre n'y trouve que le mot
/// « Anonyme » du catalogue, et seulement quand il doit le flouter : une barre
/// et un semis n'ont pas besoin de mot.
public struct MessageCardMaskOp: Equatable, Sendable {
    public let mask: ImagerNameMask
    /// Le mot à flouter — `nil` : la barre et les grains ne l'écrivent pas.
    public let word: String?
    /// Le cadre du mot : sa largeur, et la hauteur de ligne du nom.
    public let x: Double
    public let y: Double
    public let width: Double
    public let height: Double
    public let baseline: Double
    public let font: MessageCardFont
    public let color: MessageCardColor
    /// Ce que la même ligne écrit en clair autour du nom : un tiret, l'heure, les mots d'un commentaire.
    public let trail: [MessageCardTextOp]
    /// Les bords de la ligne entière, qu'une maquette centrée déplace d'un bloc.
    public let lineStart: Double
    public let lineEnd: Double
    /// La ligne part du début de la colonne — une signature posée au bout n'est pas recentrée.
    public let startsTheLine: Bool

    public static let barRatio = 0.72
    public static let barRadius = 6.0
    public static let blurRatio = 0.28
    public static let overflowRatio = 0.3

    public var barHeight: Double { height * Self.barRatio }
    public var barY: Double { y + (height - barHeight) / 2 }
    public var blurRadius: Double { height * Self.blurRatio }
    public var overflow: Double { height * Self.overflowRatio }

    /// Les grains du masque, posés dans la carte.
    public var grains: [ImagerGrain] {
        guard mask == .particles else { return [] }
        return ImagerGrain.scattered(width: width, height: height).map {
            ImagerGrain(x: x + $0.x, y: y + $0.y, radius: $0.radius, alpha: $0.alpha)
        }
    }

    func centred(on middle: Double) -> MessageCardMaskOp {
        guard startsTheLine else { return self }
        let shift = middle - (lineStart + lineEnd) / 2
        return MessageCardMaskOp(
            mask: mask, word: word, x: x + shift, y: y, width: width, height: height, baseline: baseline, font: font, color: color,
            trail: trail.map { $0.shifted(by: shift) }, lineStart: lineStart + shift, lineEnd: lineEnd + shift, startsTheLine: startsTheLine
        )
    }
}

extension MessageCardTextOp {
    func shifted(by dx: Double) -> MessageCardTextOp {
        MessageCardTextOp(text: text, x: x + dx, y: y, font: font, color: color, align: align, direction: direction, rotation: rotation, pinned: pinned)
    }
}

/// Une ligne dont le nom est masqué : ce qui le précède, le nom, ce qui le suit.
struct MessageCardMaskedLine {
    let before: String
    let name: ImagerPaintedName
    let after: String
    let font: MessageCardFont
    let color: MessageCardColor
    var afterColor: MessageCardColor?
    let baseline: Double
    let lineHeight: Double
    let rtl: Bool

    /// - Parameters:
    ///   - edge: le bord de la colonne contre lequel la ligne se pose ; `againstRight` : le bord droit.
    ///   - startsTheLine: ce bord est le début de la colonne — sinon sa fin.
    func op(edge: Double, againstRight: Bool, startsTheLine: Bool, measure: MessageCardMeasure) -> MessageCardMaskOp? {
        guard let mask = name.mask else { return nil }
        let widths = [before, name.text, after].map { $0.isEmpty ? 0 : measure($0, font) }
        let total = widths.reduce(0, +)
        let toward: Double = rtl ? -1 : 1
        let left = againstRight ? edge - total : edge
        let origin = rtl ? left + total : left
        let place: (Int) -> Double = { index in origin + toward * widths.prefix(index).reduce(0, +) }
        let write: (String, Int, MessageCardColor) -> [MessageCardTextOp] = { text, index, ink in
            text.isEmpty ? [] : [MessageCardTextOp(text: text, x: place(index), y: baseline, font: font, color: ink,
                                                   align: rtl ? .right : .left, direction: rtl ? .rtl : .ltr, pinned: true)]
        }
        let nameStart = place(1)
        return MessageCardMaskOp(
            mask: mask, word: mask == .blur ? name.text : nil,
            x: rtl ? nameStart - widths[1] : nameStart, y: baseline - font.size * 0.35 - lineHeight / 2, width: widths[1], height: lineHeight,
            baseline: baseline, font: font, color: color,
            trail: write(before, 0, color) + write(after, 2, afterColor ?? color),
            lineStart: left, lineEnd: left + total, startsTheLine: startsTheLine
        )
    }
}

extension MessageCardThreadLine {
    /// La ligne sous le traitement de son bloc : la réponse visée sous celui de
    /// la réponse, tout le reste du fil sous celui de la citation.
    func named(reply: ImagerIdentity, quoted: ImagerIdentity, anonymousLabel: String) -> MessageCardThreadLine {
        guard let author else { return self }
        let painted = (isReply ? reply : quoted).painted(name: author, handle: handle, anonymousLabel: anonymousLabel)
        return MessageCardThreadLine(author: painted?.text, words: words, level: level, isReply: isReply, mask: painted?.mask)
    }
}

extension MessageCardPart {
    /// Le bloc tel que la carte le reçoit : un nom que son traitement laisse
    /// passer, ou le mot du catalogue — jamais le nom ni le pseudo sous un masque.
    func named(_ identity: ImagerIdentity, reply: ImagerIdentity, quoted: ImagerIdentity, anonymousLabel: String) -> MessageCardPart {
        // Le titre d'une conversation à deux EST le nom de l'autre : tu dans le fil, il l'est aussi ici.
        let silenced = Set(thread.filter { !($0.isReply ? reply : quoted).reveals }.flatMap { [$0.author, $0.handle].compactMap { $0 } })
        let painted = heading && identity != .hidden
            ? (ImagerWithheld.holds(silenced, in: author) ? nil : ImagerPaintedName(text: author))
            : identity.painted(name: author, handle: handle, anonymousLabel: anonymousLabel)
        let lines = thread.map { $0.named(reply: reply, quoted: quoted, anonymousLabel: anonymousLabel) }
        return MessageCardPart(author: painted?.text ?? "", text: lines.isEmpty ? text : lines.map(\.text).joined(separator: "\n"), thread: lines,
                               heading: heading, mask: painted?.mask)
    }
}
