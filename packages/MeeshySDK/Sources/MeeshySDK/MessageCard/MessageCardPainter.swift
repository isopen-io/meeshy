import Foundation

struct MessageCardBubbleStyle {
    let offset: Double
    let color: MessageCardColor
}

struct MessageCardBlockStyle {
    let size: Double
    let lineHeight: Double
    let font: MessageCardFont
    let ink: MessageCardColor
    let inset: Double
    let bubble: MessageCardBubbleStyle?
    /// L'échelle de la ligne du nom — celle de son bloc, réglée au pincement (#8979).
    var nameScale: Double = 1
    /// La séparation d'une entrée de fil (x de départ, milieu de la ligne, sens, niveau) — `nil` hors fil (#10915).
    var threadSeparator: ((Double, Double, Bool, Int) -> [MessageCardOp])? = nil
    /// Le lien peint contre les lignes du bloc (#25964).
    var webLink: MessageCardPlacedWebLink?
    /// Le texte qui donne le sens de lecture d'un bloc sans lignes — `nil` : le sien.
    var voice: String?
}

/// Ce qu'un bloc peint laisse derrière lui : son haut, son sens, et les cadres qu'on y touche.
struct MessageCardPaintedBlock {
    let top: Double
    let rtl: Bool
    let name: MessageCardFrame?
    let webLink: MessageCardFrame?
}

/// Le curseur vertical et les opérations accumulées.
struct MessageCardPainter {
    let left: Double
    let right: Double
    var y: Double
    let showAuthors: Bool
    let placement: MessageCardAuthorPlacement
    let authorInk: MessageCardColor
    let timeInk: MessageCardColor
    let bubbleWidth: Double
    let measure: MessageCardMeasure
    var ops: [MessageCardOp] = []


    /// Le même pinceau, sur une colonne plus étroite — la réponse à côté d'une colonne de médias (#9235).
    func column(left: Double, right: Double, bubbleWidth: Double) -> MessageCardPainter {
        MessageCardPainter(left: left, right: right, y: y, showAuthors: showAuthors, placement: placement,
                           authorInk: authorInk, timeInk: timeInk, bubbleWidth: bubbleWidth, measure: measure)
    }

    func start(rtl: Bool, inset: Double) -> Double {
        rtl ? right - inset : left + inset
    }

    mutating func text(_ text: String, x: Double, baseline: Double, font: MessageCardFont, color: MessageCardColor, direction: MessageCardTextDirection) {
        ops.append(.text(MessageCardTextOp(
            text: text, x: x, y: baseline, font: font, color: color,
            align: direction == .rtl ? .right : .left, direction: direction
        )))
    }

    /// La ligne du nom (et de l'heure) : au-dessus du texte, le nom au début et
    /// l'heure au bout ; en signature, « — Nom · 14:32 » au bout de la ligne.
    /// Elle suit l'échelle de son bloc (#8979).
    private mutating func nameLine(_ part: MessageCardPart, time: String?, from start: Double, to end: Double, rtl: Bool, scale: Double) -> MessageCardFrame? {
        let named = showAuthors && part.isNamed ? part.author : nil
        guard named != nil || time != nil else { return nil }
        let authorFont = MessageCardFont(face: .system(600), size: MessageCardMetrics.authorSize * scale)
        let timeFont = MessageCardFont(face: .system(500), size: MessageCardMetrics.timeSize * scale)
        let baseline = y + authorFont.size
        let masked = named.flatMap { word in part.mask.map { ImagerPaintedName(text: word, mask: $0) } }.flatMap { name in
            MessageCardMaskedLine(
                before: placement == .after ? "— " : "", name: name, after: placement == .after ? time.map { " · \($0)" } ?? "" : "",
                font: authorFont, color: authorInk, baseline: baseline, lineHeight: MessageCardMetrics.authorLine * scale,
                rtl: placement == .after ? MessageCardText.direction(of: name.text) == .rtl : rtl
            ).op(edge: placement == .after ? end : start, againstRight: placement == .after ? !rtl : rtl, startsTheLine: placement == .above, measure: measure)
        }
        switch placement {
        case .above:
            if let masked {
                ops.append(.mask(masked))
            } else if let named {
                ops.append(.text(MessageCardTextOp(
                    text: named, x: start, y: baseline, font: authorFont, color: authorInk,
                    align: rtl ? .right : .left, direction: MessageCardText.direction(of: named)
                )))
            }
            if let time {
                ops.append(.text(MessageCardTextOp(
                    text: time, x: end, y: baseline, font: timeFont, color: timeInk,
                    align: rtl ? .left : .right, direction: .ltr
                )))
            }
        case .after:
            if let masked {
                ops.append(.mask(masked))
                break
            }
            let signature = [named.map { "— \($0)" }, time].compactMap { $0 }.joined(separator: " · ")
            ops.append(.text(MessageCardTextOp(
                text: signature, x: end, y: baseline, font: authorFont, color: authorInk,
                align: rtl ? .left : .right, direction: MessageCardText.direction(of: signature)
            )))
        }
        let top = y
        y += ((MessageCardMetrics.authorLine + MessageCardMetrics.authorGap) * scale).rounded()
        return named.map { _ in MessageCardFrame(x: min(start, end), y: top, width: abs(end - start), height: MessageCardMetrics.authorLine * scale) }
    }

    /// Un bloc : son nom, ses lignes — et, pour la liaison « bulles », la bulle qui les porte.
    mutating func block(_ part: MessageCardPart, lines: [String], levels: [Int] = [], separators: [Bool] = [], names: [ImagerPaintedName?] = [], time: String?, style: MessageCardBlockStyle) -> MessageCardPaintedBlock {
        let direction = MessageCardText.direction(of: style.voice ?? part.text)
        let rtl = direction == .rtl
        let top = y
        let panelIndex = ops.count
        let inset = style.bubble.map { $0.offset + MessageCardMetrics.bubblePadX } ?? style.inset
        let startX = start(rtl: rtl, inset: inset)
        let endX: Double
        if let bubble = style.bubble {
            let far = bubble.offset + bubbleWidth - MessageCardMetrics.bubblePadX
            endX = rtl ? right - far : left + far
        } else {
            endX = rtl ? left : right
        }
        if style.bubble != nil { y += MessageCardMetrics.bubblePadY }
        var nameFrame: MessageCardFrame?
        if placement == .above { nameFrame = nameLine(part, time: time, from: startX, to: endX, rtl: rtl, scale: style.nameScale) }
        let linkGap = lines.isEmpty ? 0 : MessageCardWebLinkMetrics.gap
        var linkFrame: MessageCardFrame?
        if let link = style.webLink, link.place == .above {
            linkFrame = place(link, start: startX, rtl: rtl)
            y += linkGap
        }
        for (index, line) in lines.enumerated() {
            let level = levels.indices.contains(index) ? levels[index] : 0
            let shift = MessageCardThread.shift(level: level)
            let x = rtl ? startX - shift : startX + shift
            if separators.indices.contains(index), separators[index] {
                if let separate = style.threadSeparator { ops.append(contentsOf: separate(x, y + style.lineHeight / 2, rtl, level)) }
            } else if names.indices.contains(index), let name = names[index], line.hasPrefix(name.text),
                      let masked = maskedLine(line, name: name, edge: x, rtl: rtl, style: style) {
                ops.append(.mask(masked))
            } else {
                text(line, x: x, baseline: y + messageCardRound(style.size), font: style.font, color: style.ink, direction: direction)
            }
            y += style.lineHeight
        }
        if let link = style.webLink, link.place == .below {
            y += linkGap
            linkFrame = place(link, start: startX, rtl: rtl)
        }
        if placement == .after { nameFrame = nameLine(part, time: time, from: startX, to: endX, rtl: rtl, scale: style.nameScale) }
        if let bubble = style.bubble {
            y += MessageCardMetrics.bubblePadY
            let x = rtl ? right - bubble.offset - bubbleWidth : left + bubble.offset
            ops.insert(.panel(MessageCardRectOp(x: x, y: top, width: bubbleWidth, height: y - top, radius: MessageCardMetrics.bubbleRadius, color: bubble.color)), at: panelIndex)
        }
        return MessageCardPaintedBlock(top: top, rtl: rtl, name: nameFrame, webLink: linkFrame)
    }

    /// Une ligne de fil dont le nom est masqué : les mots du commentaire, eux, restent en clair.
    private func maskedLine(_ line: String, name: ImagerPaintedName, edge: Double, rtl: Bool, style: MessageCardBlockStyle) -> MessageCardMaskOp? {
        MessageCardMaskedLine(before: "", name: name, after: String(line.dropFirst(name.text.count)), font: style.font, color: style.ink,
                              baseline: y + messageCardRound(style.size), lineHeight: style.lineHeight, rtl: rtl)
            .op(edge: edge, againstRight: rtl, startsTheLine: true, measure: measure)
    }

    private mutating func place(_ link: MessageCardPlacedWebLink, start: Double, rtl: Bool) -> MessageCardFrame {
        let x = link.x(start: start, middle: (left + right) / 2, rtl: rtl)
        let frame = MessageCardFrame(x: x, y: y, width: link.block.width, height: link.block.height)
        ops.append(contentsOf: link.block.paint(x, y))
        y += link.block.height
        return frame
    }
}
