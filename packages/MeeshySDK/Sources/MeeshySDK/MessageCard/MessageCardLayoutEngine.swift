import Foundation

/// Les mesures d'une carte, en pixels de la carte.
enum MessageCardMetrics {
    static let padX: Double = 96
    static let padY: Double = 136
    static let quoteIndent: Double = 40
    static let barWidth: Double = 6
    static let authorSize: Double = 30
    static let authorLine: Double = 44
    static let authorGap: Double = 14
    static let timeSize: Double = 26
    static let titleSize: Double = 34
    static let titleLine: Double = 46
    static let dateSize: Double = 26
    static let dateLine: Double = 38
    static let headerGap: Double = 56
    static let replyStart: Double = 68
    static let replyFloor: Double = 36
    static let quoteStart: Double = 40
    static let quoteFloor: Double = 26
    static let replyLeading: Double = 1.3
    static let quoteLeading: Double = 1.38
    static let shrink: Double = 0.92
    static let bubbleOffset: Double = 72
    static let bubblePadX: Double = 40
    static let bubblePadY: Double = 34
    static let bubbleRadius: Double = 36
    /// La colonne d'un en-tête VERTICAL (#8692).
    static let gutter: Double = 84
    static let gutterGap: Double = 28
    static let mediaGap: Double = 40
    static let mediaRadius: Double = 28
    /// La place MINIMALE du texte, à son plancher : deux lignes de citation, trois de réponse (revue #8979).
    static let minimumQuoteLines = 2
    static let minimumReplyLines = 3
    /// Un pas de réduction qui met toute police à son plancher.
    static let floorStep = 64
}

/// La TOILE : sa largeur, sa hauteur fixe éventuelle, ses marges et la colonne d'en-tête.
struct MessageCardCanvas {
    let width: Double
    let fixedHeight: Double?
    let padX: Double
    let padY: Double
    let gutter: Double
    /// Une carte SANS PLAFOND (#18671) : le texte garde sa taille, la vidéo le fait défiler.
    var unbounded = false

    var left: Double { padX + gutter }
    var right: Double { width - padX }
    var textWidth: Double { right - left }
    /// La hauteur du FORMAT — celle que montre l'image, ou la fenêtre d'une vidéo qui défile.
    var viewportHeight: Double { fixedHeight ?? MessageCardLayout.maxHeight }
    var maxHeight: Double { unbounded ? MessageCardLayout.scrollMaxHeight : viewportHeight }
    var budget: Double { maxHeight - 2 * padY }
    /// La place des MÉDIAS : celle du format, même quand le texte, lui, défile.
    var mediaBudget: Double { viewportHeight - 2 * padY }

    /// La hauteur de la carte pour un contenu de `content` pixels.
    func height(content: Double, truncated: Bool) -> Double {
        let natural = 2 * padY + content
        if unbounded { return truncated ? maxHeight : min(maxHeight, max(viewportHeight, natural)) }
        if let fixedHeight { return fixedHeight }
        return truncated ? MessageCardLayout.maxHeight : min(MessageCardLayout.maxHeight, max(MessageCardLayout.minHeight, natural))
    }

    static func of(_ aspect: MessageCardAspect, verticalHeader: Bool, unbounded: Bool = false) -> MessageCardCanvas {
        let padY: Double
        switch aspect {
        case .auto, .story: padY = MessageCardMetrics.padY
        case .portrait: padY = 120
        case .square: padY = 104
        case .landscape: padY = 88
        }
        return MessageCardCanvas(
            width: aspect.width,
            fixedHeight: aspect.fixedHeight,
            padX: aspect == .landscape ? 140 : MessageCardMetrics.padX,
            padY: padY,
            gutter: verticalHeader ? MessageCardMetrics.gutter + MessageCardMetrics.gutterGap : 0,
            unbounded: unbounded
        )
    }
}

/// La géométrie de chaque liaison : la hauteur du bloc qui sépare la citation
/// de la réponse, et ce que la citation porte — son filet vertical, ou une bulle.
struct MessageCardLinkGeometry {
    let block: Double
    let quoteBar: Bool
    let bubbles: Bool

    static func of(_ link: MessageCardLinkID) -> MessageCardLinkGeometry {
        switch link {
        case .orbite: return MessageCardLinkGeometry(block: 132, quoteBar: true, bubbles: false)
        case .filet: return MessageCardLinkGeometry(block: 104, quoteBar: true, bubbles: false)
        case .guillemets: return MessageCardLinkGeometry(block: 150, quoteBar: false, bubbles: false)
        case .fleche: return MessageCardLinkGeometry(block: 112, quoteBar: true, bubbles: false)
        case .bulles: return MessageCardLinkGeometry(block: 44, quoteBar: false, bubbles: true)
        case .fil: return MessageCardLinkGeometry(block: 120, quoteBar: true, bubbles: false)
        case .silence: return MessageCardLinkGeometry(block: 88, quoteBar: false, bubbles: false)
        case .points: return MessageCardLinkGeometry(block: 96, quoteBar: false, bubbles: false)
        case .losange: return MessageCardLinkGeometry(block: 112, quoteBar: false, bubbles: false)
        case .asterisme: return MessageCardLinkGeometry(block: 130, quoteBar: false, bubbles: false)
        case .double: return MessageCardLinkGeometry(block: 104, quoteBar: false, bubbles: false)
        }
    }
}

private struct Sized {
    var replySize: Double
    var quoteSize: Double
    var replyFont: MessageCardFont
    var quoteFont: MessageCardFont
    var replyLines: [String]
    var quoteLines: [String]
    /// Le niveau d'imbrication de chaque ligne de la réponse — vide hors fil (#10915).
    var replyLevels: [Int] = []
    /// Les lignes qui portent la séparation d'une entrée de fil (texte vide).
    var replySeparators: [Bool] = []
    /// Le nom masqué qui ouvre chaque ligne d'un fil.
    var replyNames: [ImagerPaintedName?] = []
}

private struct Chrome {
    let header: Double
    /// Le hero du support et l'espace qui le sépare de la suite (#10915) — 0 sans hero.
    let hero: Double
    let quoteAuthor: Double
    let replyAuthor: Double
    let quoteBubble: Double
    let replyBubble: Double
    let link: Double
    let mediaAbove: Double
    let mediaBelow: Double
    /// La colonne de médias à côté de la réponse — la rangée prend la plus haute des deux (#9235).
    let mediaBeside: Double
    /// Le lien peint à part, contre les lignes de la réponse (#25964).
    var webLink: MessageCardPlacedWebLink?
}

/// JS `Math.round` — la moitié monte, comme sur le web.
func messageCardRound(_ value: Double) -> Double { (value + 0.5).rounded(.down) }

private func replyLineHeight(_ size: Double) -> Double { messageCardRound(size * MessageCardMetrics.replyLeading) }
private func quoteLineHeight(_ size: Double) -> Double { messageCardRound(size * MessageCardMetrics.quoteLeading) }

struct MessageCardLayoutEngine {
    let input: MessageCardInput
    let measure: MessageCardMeasure

    var palette: MessageCardPalette { input.template.palette.palette }
    private var typeface: MessageCardTypeface { input.template.typeface.typeface }
    private var hasQuote: Bool { MessageCardText.nonBlank(input.quoted?.text) != nil }
    private var hasReplyText: Bool { MessageCardText.nonBlank(input.reply.text) != nil }

    private func contentHeight(_ sized: Sized, chrome: Chrome) -> Double {
        let quote = hasQuote
            ? chrome.quoteAuthor + Double(sized.quoteLines.count) * quoteLineHeight(sized.quoteSize) + chrome.quoteBubble + chrome.link
            : 0
        let reply = chrome.replyAuthor + Double(sized.replyLines.count) * replyLineHeight(sized.replySize) + chrome.replyBubble
            + (chrome.webLink?.block.height ?? 0) + webLinkGap(chrome.webLink)
        return chrome.header + chrome.hero + quote + chrome.mediaAbove + max(reply, chrome.mediaBeside) + chrome.mediaBelow
    }

    private func webLinkGap(_ link: MessageCardPlacedWebLink?) -> Double {
        link != nil && hasReplyText ? MessageCardWebLinkMetrics.gap : 0
    }

    /// **LA PLACE DU LIEN** — ce que la hauteur utile laisse quand le texte est à
    /// son plancher, deux lignes citées et une ligne de réponse : c'est ce qui
    /// empêche le bloc de pousser le texte hors de la carte (#25964).
    private func webLinkRoom(around chrome: Chrome, canvas: MessageCardCanvas) -> Double {
        guard !canvas.unbounded else { return canvas.mediaBudget }
        let scales = input.disposition.scales
        let quoteLines = Double(MessageCardMetrics.minimumQuoteLines) * quoteLineHeight(MessageCardMetrics.quoteFloor * scales[.quote])
        let quote = hasQuote ? chrome.quoteAuthor + quoteLines + chrome.quoteBubble + chrome.link : 0
        let words = hasReplyText
            ? replyLineHeight(MessageCardMetrics.replyFloor * typeface.replyScale * scales[.reply]) + MessageCardWebLinkMetrics.gap
            : 0
        return canvas.budget - chrome.header - chrome.hero - quote - chrome.replyAuthor - words - chrome.mediaAbove - chrome.mediaBelow - chrome.replyBubble
    }

    /// Ce que le bloc de médias peut prendre : la pastille du lien garde toujours sa place.
    private func mediaCeiling(around chrome: Chrome, canvas: MessageCardCanvas, gap: Double) -> Double {
        guard input.webLink != nil else { return .infinity }
        return max(MessageCardMediaPlan.floor, webLinkRoom(around: chrome, canvas: canvas) - MessageCardWebLinkMetrics.chipHeight - gap)
    }

    private func placedWebLink(around chrome: Chrome, canvas: MessageCardCanvas, width: Double) -> MessageCardPlacedWebLink? {
        guard let link = input.webLink else { return nil }
        let block = MessageCardWebLinkTypesetter(
            link: link, width: width, room: webLinkRoom(around: chrome, canvas: canvas), budget: canvas.mediaBudget, palette: palette,
            rtl: MessageCardText.direction(of: hasReplyText ? input.reply.text : link.label) == .rtl,
            framing: link.image.flatMap { input.framings[$0.id] } ?? .centered, measure: measure
        ).block()
        return MessageCardPlacedWebLink(block: block, place: link.place, columnWidth: width,
                                        isCentred: input.disposition.decor.alignment == .center)
    }

    func layout() -> MessageCardLayout {
        let disposition = input.disposition
        let scales = disposition.scales
        let geometry = MessageCardLinkGeometry.of(input.template.link)
        let title = MessageCardText.nonBlank(input.title)
        let date = MessageCardText.nonBlank(input.date)
        let verticalHeader = disposition.headerOrientation.isVertical && (title != nil || date != nil)
        let canvas = MessageCardCanvas.of(disposition.aspect, verticalHeader: verticalHeader, unbounded: input.unbounded)
        let width = canvas.width
        let textWidth = canvas.textWidth
        let bubbleWidth = textWidth - MessageCardMetrics.bubbleOffset
        let quoteWidth = geometry.bubbles ? bubbleWidth - 2 * MessageCardMetrics.bubblePadX : textWidth - MessageCardMetrics.quoteIndent
        // À côté d'une colonne de médias, la réponse se resserre (#9235) — la
        // citation, au-dessus, garde toute la largeur.
        let beside = disposition.effectiveMediaLayout(hasVisuals: !disposition.bodyVisuals(of: input.media).isEmpty).isBeside
        let replyColumn: (Double) -> Double = { scale in
            beside ? textWidth - MessageCardMediaPlan.besideWidth(textWidth: textWidth, scale: scale) - MessageCardMediaPlan.besideGap : textWidth
        }
        let fullReplyWidth = geometry.bubbles ? bubbleWidth - 2 * MessageCardMetrics.bubblePadX : textWidth
        let replyWidthAt: (Double) -> Double = { scale in
            geometry.bubbles ? replyColumn(scale) - MessageCardMetrics.bubbleOffset - 2 * MessageCardMetrics.bubblePadX : replyColumn(scale)
        }
        let quoted = hasQuote ? input.quoted : nil
        let budget = canvas.budget
        let showAuthors = input.showAuthors
        let authorLine = MessageCardMetrics.authorLine + MessageCardMetrics.authorGap
        let hasReply = hasReplyText || input.webLink != nil
        let headerScale = scales[.header]
        let mediaGap = hasReply && !beside ? MessageCardMetrics.mediaGap : 0
        // Le HERO du support : pleine largeur, avant tout texte (#10915).
        let hero = disposition.heroVisual(of: input.media)
        let heroSpan = MessageCardHero.span(canvasWidth: width, verticalHeader: verticalHeader, textLeft: canvas.left, textWidth: textWidth)
        let heroHeight = hero.map { MessageCardHero.height(aspect: $0.aspect, aspectKnown: $0.aspectKnown, width: heroSpan.width, budget: canvas.mediaBudget) } ?? 0
        let heroSpace = hero == nil ? 0 : heroHeight + MessageCardHero.gap
        let chromeOf: (MessageCardMediaPlan?) -> Chrome = { media in
            Chrome(
                header: headerHeight(title: title, date: date, isVertical: verticalHeader, scale: headerScale),
                hero: heroSpace,
                quoteAuthor: (showAuthors && quoted?.isNamed == true) || input.quotedTime != nil ? (authorLine * scales[.quote]).rounded() : 0,
                replyAuthor: (showAuthors && input.reply.isNamed) || input.replyTime != nil ? (authorLine * scales[.reply]).rounded() : 0,
                quoteBubble: geometry.bubbles ? 2 * MessageCardMetrics.bubblePadY : 0,
                replyBubble: geometry.bubbles && hasReply ? 2 * MessageCardMetrics.bubblePadY : 0,
                link: geometry.block,
                mediaAbove: media?.above.map { $0.height + mediaGap } ?? 0,
                mediaBelow: media?.below.map { $0.height + mediaGap } ?? 0,
                mediaBeside: media?.beside?.height ?? 0
            )
        }

        // Le pincement règle le corps de départ ET le plancher : une partie
        // agrandie reste plus grande que sa voisine jusqu'au plancher (#8979).
        let replyScale = typeface.replyScale * scales[.reply]
        let quoteScale = scales[.quote]
        let sizeAt: (Int, Double) -> Sized = { step, replyWidth in
            let factor = pow(MessageCardMetrics.shrink, Double(step))
            let replySize = max(MessageCardMetrics.replyFloor * replyScale, MessageCardMetrics.replyStart * replyScale * factor)
            let quoteSize = max(MessageCardMetrics.quoteFloor * quoteScale, MessageCardMetrics.quoteStart * quoteScale * factor)
            let replyFont = MessageCardFont(face: typeface.replyFace, size: replySize)
            let quoteFont = MessageCardFont(face: typeface.quoteFace, size: quoteSize)
            // Un FIL : chaque entrée coupée dans la largeur que son niveau laisse (#10915).
            let threadRows = hasReplyText && !input.reply.thread.isEmpty
                ? MessageCardThread.rows(of: input.reply.thread, width: replyWidth, font: replyFont, measure: measure)
                : []
            return Sized(
                replySize: replySize,
                quoteSize: quoteSize,
                replyFont: replyFont,
                quoteFont: quoteFont,
                replyLines: !threadRows.isEmpty
                    ? threadRows.map(\.text)
                    : (hasReplyText ? MessageCardText.wrap(input.reply.text, maxWidth: replyWidth, font: replyFont, measure: measure) : []),
                quoteLines: quoted.map { MessageCardText.wrap($0.text, maxWidth: quoteWidth, font: quoteFont, measure: measure) } ?? [],
                replyLevels: threadRows.map(\.level),
                replySeparators: threadRows.map(\.separator),
                replyNames: threadRows.map(\.name)
            )
        }

        let atFloor: (Sized) -> Bool = {
            $0.replySize <= MessageCardMetrics.replyFloor * replyScale && $0.quoteSize <= MessageCardMetrics.quoteFloor * quoteScale
        }

        // LA PLACE MINIMALE DU TEXTE, à son plancher : les médias, même pincés,
        // ne la prennent jamais — leur échelle s'arrête avant (revue #8979).
        var textOnly = chromeOf(nil)
        let requestedWidth = replyWidthAt(scales[.media])
        let floorSized = sizeAt(MessageCardMetrics.floorStep, requestedWidth)
        var minimal = floorSized
        minimal.quoteLines = Array(minimal.quoteLines.prefix(MessageCardMetrics.minimumQuoteLines))
        minimal.replyLines = Array(minimal.replyLines.prefix(MessageCardMetrics.minimumReplyLines))
        let mediaRoom = budget - contentHeight(minimal, chrome: textOnly) - mediaGap
        let mediaSpace = MessageCardMediaSpace(columnWidth: textWidth, canvasWidth: width, budget: canvas.mediaBudget,
                                               ceiling: beside ? .infinity : mediaCeiling(around: textOnly, canvas: canvas, gap: mediaGap))
        let mediaLimit = mediaScaleLimit(room: min(mediaRoom, mediaSpace.ceiling), space: mediaSpace)
        let mediaScale = min(scales[.media], mediaLimit)
        let replyWidth = replyWidthAt(mediaScale)
        let chromeWithLink: (MessageCardMediaPlan?) -> Chrome = { media in
            var next = chromeOf(media)
            next.webLink = placedWebLink(around: next, canvas: canvas, width: replyWidth)
            return next
        }
        textOnly = chromeWithLink(nil)

        // LA TRANSCRIPTION CÈDE D'ABORD — 3 → 2 → 1 → masquée — avant que le
        // texte ne rapetisse (revue #8979).
        var transcriptLines = MessageCardAudioMetrics.transcriptLines
        var media = mediaPlan(in: mediaSpace, scale: mediaScale, transcriptLines: transcriptLines)
        var chrome = chromeWithLink(media)
        let natural = sizeAt(0, replyWidth)
        while transcriptLines > 0 && contentHeight(natural, chrome: chrome) > budget {
            transcriptLines -= 1
            media = mediaPlan(in: mediaSpace, scale: mediaScale, transcriptLines: transcriptLines)
            chrome = chromeWithLink(media)
        }

        var step = 0
        var sized = sizeAt(step, replyWidth)
        while contentHeight(sized, chrome: chrome) > budget && !atFloor(sized) {
            step += 1
            sized = sizeAt(step, replyWidth)
        }

        let truncated = contentHeight(sized, chrome: chrome) > budget
        if truncated { sized = cut(sized, budget: budget, chrome: chrome, quoteWidth: quoteWidth, replyWidth: replyWidth) }

        // La VRAIE cause d'une coupe : le texte seul, au plancher, tiendrait-il ?
        let crowdedByMedia = truncated && contentHeight(beside ? sizeAt(MessageCardMetrics.floorStep, fullReplyWidth) : floorSized, chrome: textOnly) <= budget
        let content = contentHeight(sized, chrome: chrome)
        let height = canvas.height(content: content, truncated: truncated)

        var painter = MessageCardPainter(
            left: canvas.left,
            right: canvas.right,
            // Un texte court flotte au milieu de l'espace libre, jamais collé en haut.
            y: canvas.padY + max(0, ((height - 2 * canvas.padY - content) / 2).rounded(.down)),
            showAuthors: showAuthors,
            placement: disposition.authorPlacement,
            authorInk: palette.authorInk,
            timeInk: palette.quoteInk,
            bubbleWidth: bubbleWidth,
            measure: measure
        )

        var regions: [MessageCardRegion] = []
        var nameRegions: [MessageCardRegion] = []
        let region: (MessageCardPartID, Double, Double) -> Void = { part, top, bottom in
            regions.append(MessageCardRegion(part: part, x: canvas.left, y: top, width: textWidth, height: bottom - top))
        }
        // Le bloc de médias a sa propre largeur (agrandi, il déborde dans les
        // marges) ; sa transcription, la colonne du texte.
        let mediaRegions: (MessageCardMediaBlock, Double) -> Void = { block, top in
            regions.append(MessageCardRegion(part: .media, x: canvas.left + block.x, y: top, width: block.width, height: block.mediaHeight))
            if let transcript = block.transcript {
                region(.transcript, top + block.transcriptTop, top + block.transcriptTop + transcript.height)
            }
        }

        regions.append(contentsOf: paintKind(&painter))
        var headerOps = painter.ops
        painter.ops = []
        if verticalHeader {
            headerOps += verticalHeaderOps(title: title, date: date, canvas: canvas, height: height)
            regions.append(MessageCardRegion(part: .header, x: canvas.padX, y: canvas.padY, width: MessageCardMetrics.gutter, height: height - 2 * canvas.padY))
        } else if title != nil || date != nil {
            let headerTop = painter.y
            paintHeader(&painter, title: title, date: date, width: textWidth, scale: headerScale)
            region(.header, headerTop, painter.y)
            painter.y += MessageCardMetrics.headerGap
            headerOps += painter.ops
            painter.ops = []
        }

        let contentTop = painter.y

        if let hero, heroHeight > 0 {
            let frame = MessageCardFrame(x: heroSpan.x, y: painter.y, width: heroSpan.width, height: heroHeight)
            painter.ops.append(contentsOf: heroOps(hero, frame: frame))
            regions.append(MessageCardRegion(part: .media, x: frame.x, y: frame.y, width: frame.width, height: frame.height))
            painter.y += heroHeight + MessageCardHero.gap
        }

        if let quoted {
            let quote = painter.block(quoted, lines: sized.quoteLines, time: input.quotedTime, style: MessageCardBlockStyle(
                size: sized.quoteSize,
                lineHeight: quoteLineHeight(sized.quoteSize),
                font: sized.quoteFont,
                ink: palette.quoteInk,
                inset: geometry.quoteBar ? MessageCardMetrics.quoteIndent : 0,
                bubble: geometry.bubbles ? MessageCardBubbleStyle(offset: 0, color: palette.quotePanel) : nil,
                nameScale: quoteScale
            ))
            if geometry.quoteBar {
                painter.ops.append(.bar(MessageCardRectOp(
                    x: quote.rtl ? canvas.right - MessageCardMetrics.barWidth : canvas.left,
                    y: quote.top,
                    width: MessageCardMetrics.barWidth,
                    height: painter.y - quote.top,
                    radius: MessageCardMetrics.barWidth / 2,
                    color: palette.accent
                )))
            }
            nameRegions += quote.name.map { [MessageCardRegion(part: .quotedAuthor, frame: $0)] } ?? []
            regions.append(contentsOf: blockRegions(quote, part: .quote, left: canvas.left, width: textWidth, bottom: painter.y))
            painter.ops.append(contentsOf: linkOps(input.template.link, y: painter.y, rtl: quote.rtl, canvas: canvas, block: geometry.block))
            region(.link, painter.y, painter.y + geometry.block)
            painter.y += geometry.block
        }

        if let above = media.above {
            painter.ops.append(contentsOf: mediaOps(above, x: canvas.left, y: painter.y, width: textWidth))
            mediaRegions(above, painter.y)
            painter.y += chrome.mediaAbove
        }

        let replyStyle = MessageCardBlockStyle(
            size: sized.replySize,
            lineHeight: replyLineHeight(sized.replySize),
            font: sized.replyFont,
            ink: palette.replyInk,
            inset: 0,
            bubble: geometry.bubbles && hasReply ? MessageCardBubbleStyle(offset: MessageCardMetrics.bubbleOffset, color: palette.replyPanel) : nil,
            nameScale: scales[.reply],
            threadSeparator: sized.replyLevels.contains { $0 > 0 }
                ? { x, y, rtl, level in threadSeparatorOps(input.template.link, x: x, y: y, rtl: rtl, level: level) }
                : nil,
            webLink: chrome.webLink,
            voice: hasReplyText ? nil : input.webLink?.label
        )
        if let side = media.beside {
            // La rangée : la colonne de médias d'un côté, la réponse resserrée de l'autre.
            let rowTop = painter.y
            let column = replyColumn(mediaScale)
            let mediaX = media.besideIsLeft ? canvas.left : canvas.right - side.width
            let textLeft = media.besideIsLeft ? canvas.right - column : canvas.left
            var replyPainter = painter.column(left: textLeft, right: textLeft + column, bubbleWidth: column - MessageCardMetrics.bubbleOffset)
            if hasReply || chrome.replyAuthor > 0 {
                paintReply(&replyPainter, sized, style: replyStyle, left: textLeft, width: column, regions: &regions, names: &nameRegions)
            }
            painter.ops.append(contentsOf: replyPainter.ops)
            painter.ops.append(contentsOf: mediaOps(side, x: mediaX, y: rowTop, width: side.width))
            regions.append(MessageCardRegion(part: .media, x: mediaX, y: rowTop, width: side.width, height: side.mediaHeight))
            if let transcript = side.transcript {
                regions.append(MessageCardRegion(part: .transcript, x: mediaX, y: rowTop + side.transcriptTop, width: side.width, height: transcript.height))
            }
            painter.y = max(replyPainter.y, rowTop + side.height)
        } else if hasReply || chrome.replyAuthor > 0 {
            paintReply(&painter, sized, style: replyStyle, left: canvas.left, width: textWidth, regions: &regions, names: &nameRegions)
        }

        if let below = media.below {
            painter.y += mediaGap
            painter.ops.append(contentsOf: mediaOps(below, x: canvas.left, y: painter.y, width: textWidth))
            mediaRegions(below, painter.y)
            painter.y += below.height
        }

        let tilt = disposition.tilt.radians
        let contentOps: [MessageCardOp] = tilt == 0 || painter.ops.isEmpty
            ? painter.ops
            : [.group(MessageCardGroupOp(rotation: tilt, cx: width / 2, cy: contentTop + (painter.y - contentTop) / 2, ops: painter.ops))]

        return MessageCardLayout(
            width: width,
            height: height,
            backdrop: paintedBackdrop(media, width: width, height: canvas.unbounded ? canvas.viewportHeight : height),
            ops: headerOps + contentOps,
            regions: regions,
            watermark: MessageCardLayout.watermark(handle: input.handle),
            truncated: truncated,
            crowdedByMedia: crowdedByMedia,
            mediaScaleLimit: mediaLimit,
            viewportHeight: canvas.unbounded ? canvas.viewportHeight : nil,
            nameRegions: nameRegions
        )
    }

    /// La coupe : la citation cède d'abord, au plus un tiers de la place et deux
    /// lignes au moins ; le reste va à la réponse, une ligne au moins.
    private func cut(_ sized: Sized, budget: Double, chrome: Chrome, quoteWidth: Double, replyWidth: Double) -> Sized {
        var kept = sized
        kept.quoteLines = []
        kept.replyLines = []
        let quoteLH = quoteLineHeight(sized.quoteSize)
        let room = budget - contentHeight(kept, chrome: chrome)
        let quoteKeep = hasQuote ? min(sized.quoteLines.count, max(2, Int(((room * 0.3) / quoteLH).rounded(.down)))) : 0
        var replyKeep = max(1, Int(((room - Double(quoteKeep) * quoteLH) / replyLineHeight(sized.replySize)).rounded(.down)))
        // Un fil ne se coupe pas sur la séparation d'une entrée : elle n'a pas de texte où poser « … ».
        while replyKeep > 1, replyKeep < sized.replyLines.count, sized.replySeparators.indices.contains(replyKeep - 1), sized.replySeparators[replyKeep - 1] {
            replyKeep -= 1
        }
        let lastLevel = sized.replyLevels.indices.contains(replyKeep - 1) ? sized.replyLevels[replyKeep - 1] : 0
        let lastWidth = lastLevel == 0 ? replyWidth : max(MessageCardThread.minimumWidth, replyWidth - MessageCardThread.shift(level: lastLevel))
        kept.quoteLines = MessageCardText.truncate(sized.quoteLines, count: quoteKeep, maxWidth: quoteWidth, font: sized.quoteFont, measure: measure)
        kept.replyLines = MessageCardText.truncate(sized.replyLines, count: replyKeep, maxWidth: lastWidth, font: sized.replyFont, measure: measure)
        kept.replyLevels = Array(sized.replyLevels.prefix(kept.replyLines.count))
        kept.replySeparators = Array(sized.replySeparators.prefix(kept.replyLines.count))
        kept.replyNames = Array(sized.replyNames.prefix(kept.replyLines.count))
        return kept
    }

    /// La pastille du type, puis l'en-tête en ligne et l'espace qui le sépare de la suite.
    private func headerHeight(title: String?, date: String?, isVertical: Bool, scale: Double) -> Double {
        let badge = input.kind == nil ? 0 : MessageCardKindMetrics.span
        guard !isVertical, title != nil || date != nil else { return badge }
        let lines = (title == nil ? 0 : MessageCardMetrics.titleLine) + (date == nil ? 0 : MessageCardMetrics.dateLine)
        return badge + lines * scale + MessageCardMetrics.headerGap
    }

    private func paintKind(_ painter: inout MessageCardPainter) -> [MessageCardRegion] {
        guard let mark = input.kind else { return [] }
        let rtl = MessageCardText.direction(of: MessageCardText.nonBlank(input.reply.text) ?? input.quoted?.text ?? mark.word ?? "") == .rtl
        let badge = kindBadge(mark, left: painter.left, right: painter.right, y: painter.y, rtl: rtl)
        painter.ops.append(contentsOf: badge.ops)
        painter.y += MessageCardKindMetrics.span
        return [badge.region]
    }

    /// La réponse, dans sa colonne, avec les zones qu'on y touche.
    private func paintReply(_ painter: inout MessageCardPainter, _ sized: Sized, style: MessageCardBlockStyle, left: Double, width: Double,
                            regions: inout [MessageCardRegion], names: inout [MessageCardRegion]) {
        let reply = painter.block(input.reply, lines: sized.replyLines, levels: sized.replyLevels, separators: sized.replySeparators,
                                  names: sized.replyNames, time: input.replyTime, style: style)
        names += reply.name.map { [MessageCardRegion(part: .author, frame: $0)] } ?? []
        regions.append(contentsOf: blockRegions(reply, part: .reply, left: left, width: width, bottom: painter.y))
    }

    /// Les zones d'un bloc peint : la sienne, puis celle de son lien, qu'on touche en premier.
    private func blockRegions(_ block: MessageCardPaintedBlock, part: MessageCardPartID, left: Double, width: Double, bottom: Double) -> [MessageCardRegion] {
        [MessageCardRegion(part: part, x: left, y: block.top, width: width, height: bottom - block.top)]
            + (block.webLink.map { [MessageCardRegion(part: .webLink, frame: $0)] } ?? [])
    }

    /// L'en-tête en ligne : le titre sur une ligne, puis la date.
    private func paintHeader(_ painter: inout MessageCardPainter, title: String?, date: String?, width: Double, scale: Double) {
        if let title {
            let direction = MessageCardText.direction(of: title)
            let font = MessageCardFont(face: .system(800), size: MessageCardMetrics.titleSize * scale)
            let wrapped = MessageCardText.wrap(title, maxWidth: width, font: font, measure: measure)
            let line = MessageCardText.truncate(wrapped, count: 1, maxWidth: width, font: font, measure: measure).first ?? title
            painter.text(line, x: painter.start(rtl: direction == .rtl, inset: 0), baseline: painter.y + font.size, font: font, color: palette.replyInk, direction: direction)
            painter.y += MessageCardMetrics.titleLine * scale
        }
        if let date {
            let direction = MessageCardText.direction(of: date)
            let font = MessageCardFont(face: .system(500), size: MessageCardMetrics.dateSize * scale)
            painter.text(date, x: painter.start(rtl: direction == .rtl, inset: 0), baseline: painter.y + font.size, font: font, color: palette.quoteInk, direction: direction)
            painter.y += MessageCardMetrics.dateLine * scale
        }
    }

    /// **L'échelle la plus grande des médias** qui tient dans `room` — la place
    /// que le texte leur laisse à son minimum. Transcription masquée : elle
    /// cède d'elle-même. Un bloc qui ne tient même pas réduit de moitié s'y
    /// arrête ; une carte sans média ne borne rien.
    private func mediaScaleLimit(room: Double, space: MessageCardMediaSpace) -> Double {
        let range = MessageCardScales.range
        let height: (Double) -> Double = { scale in
            let plan = mediaPlan(in: space, scale: scale, transcriptLines: 0)
            return (plan.above?.height ?? 0) + (plan.below?.height ?? 0) + (plan.beside?.height ?? 0)
        }
        let largest = height(range.upperBound)
        guard largest > 0, largest > room else { return range.upperBound }
        guard height(range.lowerBound) <= room else { return range.lowerBound }
        var fits = range.lowerBound
        var overflows = range.upperBound
        for _ in 0..<16 {
            let middle = (fits + overflows) / 2
            if height(middle) <= room { fits = middle } else { overflows = middle }
        }
        return (fits * 100).rounded(.down) / 100
    }

    /// Ce que la liaison peint dans son bloc, entre le bas de la citation (`y`) et la réponse.
    private func linkOps(_ link: MessageCardLinkID, y: Double, rtl: Bool, canvas: MessageCardCanvas, block: Double) -> [MessageCardOp] {
        let accent = palette.accent
        let edge = rtl ? canvas.right : canvas.left
        let toward: Double = rtl ? -1 : 1
        switch link {
        case .orbite:
            return [.separator(MessageCardSeparatorOp(x1: canvas.left, x2: canvas.right, y: y + block / 2, radius: 11, color: accent, dash: [2, 14], lineWidth: 3))]
        case .filet:
            let ends = [edge, edge + toward * 160].sorted()
            return [.separator(MessageCardSeparatorOp(x1: ends[0], x2: ends[1], y: y + block / 2, radius: 0, color: accent, dash: [], lineWidth: 5))]
        case .guillemets:
            return [.text(MessageCardTextOp(
                text: "“", x: edge - toward * 6, y: y + block - 8,
                font: MessageCardFont(face: MessageCardTemplates.guillemetFace, size: 190),
                color: accent, align: rtl ? .right : .left, direction: .ltr
            ))]
        case .fleche:
            return [.text(MessageCardTextOp(
                text: rtl ? "↲" : "↳", x: edge + toward * MessageCardMetrics.quoteIndent, y: y + messageCardRound(block * 0.7),
                font: MessageCardFont(face: .system(700), size: 60),
                color: accent, align: rtl ? .right : .left, direction: .ltr
            ))]
        case .fil:
            let x = rtl ? canvas.right - MessageCardMetrics.barWidth / 2 : canvas.left + MessageCardMetrics.barWidth / 2
            return [
                .bar(MessageCardRectOp(x: x - 1.5, y: y + 10, width: 3, height: block - 44, radius: 1.5, color: accent)),
                .dot(MessageCardDotOp(x: x, y: y + block - 26, radius: 10, color: accent)),
            ]
        case .bulles, .silence:
            return []
        case .points, .losange, .asterisme, .double:
            return centredLinkOps(link, middle: y + block / 2, canvas: canvas)
        }
    }

    /// Les liaisons centrées sur la carte : elles ne dépendent pas du sens de lecture.
    private func centredLinkOps(_ link: MessageCardLinkID, middle: Double, canvas: MessageCardCanvas) -> [MessageCardOp] {
        let accent = palette.accent
        let centre = (canvas.left + canvas.right) / 2
        func mark(_ text: String, size: Double, lift: Double) -> MessageCardOp {
            .text(MessageCardTextOp(
                text: text, x: centre, y: middle + lift, font: MessageCardFont(face: .system(700), size: size),
                color: accent, align: .center, direction: .ltr
            ))
        }
        func rule(_ x1: Double, _ x2: Double, _ y: Double) -> MessageCardOp {
            .separator(MessageCardSeparatorOp(x1: x1, x2: x2, y: y, radius: 0, color: accent, dash: [], lineWidth: 3))
        }
        switch link {
        case .points:
            return [-36.0, 0, 36].map { .dot(MessageCardDotOp(x: centre + $0, y: middle, radius: 7, color: accent)) }
        case .losange:
            return [rule(centre - 170, centre - 40, middle), mark("◆", size: 44, lift: 15), rule(centre + 40, centre + 170, middle)]
        case .asterisme:
            return [mark("⁂", size: 72, lift: 26)]
        case .double:
            return [rule(canvas.left, canvas.right, middle - 7), rule(canvas.left, canvas.right, middle + 7)]
        default:
            return []
        }
    }
}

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
