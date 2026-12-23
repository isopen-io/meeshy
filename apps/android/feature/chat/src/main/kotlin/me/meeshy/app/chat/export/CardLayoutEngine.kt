package me.meeshy.app.chat.export

import me.meeshy.sdk.model.imagine.CardLinkForm

/**
 * LA MISE EN PAGE D'UNE CARTE — loi pure, miroir de `MessageCardLayoutEngine.swift`. La mesure est injectée. La lecture de haut
 * en bas est celle du fil : le type, l'en-tête, le héros du support, la citation en taille réduite, la LIAISON du template, les médias, la
 * réponse en grand et l'adresse qu'elle porte. Un texte long réduit ses polices pas à pas jusqu'à un plancher ; ce n'est qu'au
 * plancher qu'il est tronqué — la citation d'abord ([CardPlan]).
 */
object CardLayoutEngine {
    fun layout(input: CardInput, measure: CardMeasure): CardLayout = CardComposition(CardPlan(input, measure)).layout()
}

/** La pose d'un [CardPlan], de haut en bas, et les zones touchables de ce qui est peint. */
private class CardComposition(private val plan: CardPlan) {
    private val input = plan.input
    private val palette = plan.palette
    private val canvas = plan.canvas
    private val sized: Sized
    private val truncated: Boolean
    private val height: Double
    private val painter: CardPainter
    private val regions = mutableListOf<CardRegion>()

    init {
        val (fitted, cut) = plan.sized()
        val content = plan.height(fitted)
        sized = fitted
        truncated = cut
        height = canvas.heightFor(content, cut)
        painter = CardPainter(canvas.topFor(content, height), input, palette)
    }

    fun layout(): CardLayout {
        val kindOps = kind()
        val headerOps = kindOps + if (plan.verticalHeader) verticalHeader() else header()
        val contentTop = painter.y
        hero()
        plan.quoted?.let(::quote)
        if (!plan.beside && !plan.mediaBelow) mediaAbove()
        if (plan.beside) row() else reply()
        if (plan.mediaBelow) mediaBelow()
        val tilt = input.tilt.radians
        val content: List<CardOp> = if (tilt == 0.0 || painter.ops.isEmpty()) painter.ops.toList()
        else listOf(CardOp.Group(tilt, canvas.width / 2, contentTop + (painter.y - contentTop) / 2, painter.ops.toList()))
        return CardLayout(
            canvas.width, height, headerOps + content, regions.toList(), CardLayout.watermark(input.handle), truncated,
            backdrop = backdrop(if (canvas.unbounded) canvas.viewportHeight else height),
            viewportHeight = canvas.viewportHeight.takeIf { canvas.unbounded },
        )
    }

    private fun region(part: CardPartId, column: CardColumn, top: Double, bottom: Double) {
        regions.add(CardRegion(part, column.left, top, column.width, bottom - top))
    }

    /** LE FOND, un seul à la fois : celui qu'on a choisi, sinon le visuel posé en fond, sinon l'image du lien, sous un voile de la palette. */
    private fun backdrop(height: Double): List<CardOp> {
        val chosen = input.backdrop
        val media = chosen?.media ?: plan.behind
            ?: input.webLink?.takeIf { it.form == CardLinkForm.BACKDROP && plan.soundBehind == null }?.preview?.image
        val sound = plan.soundBehind
        if (media == null && sound == null) return emptyList()
        val veil = chosen?.veil ?: if (palette.tone == CardTone.DARK) CardBackdrop.DARK_VEIL else CardBackdrop.LIGHT_VEIL
        val base = palette.background.firstOrNull()?.color ?: CardColor.hex("#000000")
        val behind = when {
            media != null -> CardOp.Picture(media.copy(kind = CardMediaKind.IMAGE), 0.0, 0.0, canvas.width, height, 0.0, framing = input.framingOf(media))
            else -> player(checkNotNull(sound)).let { player ->
                CardOp.Live(0.0, 0.0, canvas.width, height) { player.backdrop(input.soundStyle, canvas.width, height, plan.replyRtl, it) }
            }
        }
        return listOf(behind, CardOp.Panel(0.0, 0.0, canvas.width, height, 0.0, base.copy(alpha = veil)))
    }

    private fun player(sound: CardSound) = CardSoundPlayer(sound, input.clip, input.showsTimer, palette, plan.measure)

    /** La pastille du type, au départ de la carte — au milieu d'une maquette centrée. */
    private fun kind(): List<CardOp> {
        val kind = plan.kind ?: return emptyList()
        val x = when {
            input.decor.alignment == CardDecor.Alignment.CENTER -> plan.fullColumn.centre - kind.width / 2
            plan.replyRtl -> plan.fullColumn.right - kind.width
            else -> plan.fullColumn.left
        }
        val top = painter.y
        regions.add(CardRegion(CardPartId.KIND, x, top, kind.width, CardKindBlock.HEIGHT))
        painter.y += CardKindBlock.HEIGHT + CardKindBlock.GAP
        return kind.ops(x, top)
    }

    private fun verticalHeader(): List<CardOp> {
        regions.add(CardRegion(CardPartId.HEADER, canvas.padX, canvas.padY, CardMetrics.GUTTER, height - 2 * canvas.padY))
        return CardVerticalHeader(plan.title, plan.date, canvas, palette, plan.measure).ops(input.headerOrientation, height)
    }

    private fun header(): List<CardOp> {
        if (plan.title == null && plan.date == null) return emptyList()
        val top = painter.y
        plan.title?.let { title ->
            headerLine(title, CardFont(CardFace.system(800), CardMetrics.TITLE_SIZE), palette.replyInk, CardMetrics.TITLE_LINE)
        }
        plan.date?.let { date ->
            headerLine(date, CardFont(CardFace.system(500), CardMetrics.DATE_SIZE), palette.quoteInk, CardMetrics.DATE_LINE)
        }
        region(CardPartId.HEADER, plan.fullColumn, top, painter.y)
        painter.y += CardMetrics.HEADER_GAP
        return painter.ops.toList().also { painter.ops.clear() }
    }

    private fun headerLine(text: String, font: CardFont, ink: CardColor, height: Double) {
        val direction = CardText.direction(text)
        val room = plan.fullColumn.width
        val line = CardText.truncate(CardText.wrap(text, room, font, plan.measure), 1, room, font, plan.measure).firstOrNull() ?: text
        painter.text(line, plan.fullColumn.start(direction == CardTextDirection.RTL), painter.y + font.size, font, ink, direction)
        painter.y += height
    }

    /** Le visuel du support, pleine largeur avant tout texte ([CardHero]). */
    private fun hero() {
        val hero = input.hero ?: return
        if (plan.heroHeight <= 0) return
        val column = plan.heroColumn
        painter.ops.add(
            CardOp.Picture(hero, column.left, painter.y, column.width, plan.heroHeight, CardMediaLayout.RADIUS, framing = input.framingOf(hero)),
        )
        region(CardPartId.MEDIA, column, painter.y, painter.y + plan.heroHeight)
        painter.y += plan.heroHeight + CardHero.GAP
    }

    private fun quote(quoted: CardPart) {
        val geometry = plan.geometry
        val column = plan.fullColumn
        val quote = painter.block(
            quoted, BlockLines(sized.quote), input.quotedTime,
            BlockStyle(
                column, size = sized.quoteSize, lineHeight = CardMetrics.quoteLineHeight(sized.quoteSize), font = sized.quoteFont, ink = palette.quoteInk,
                inset = if (geometry.quoteBar) CardMetrics.QUOTE_INDENT else 0.0,
                bubble = if (geometry.bubbles) BubbleStyle(0.0, palette.quotePanel) else null,
            ),
            rtl = CardText.direction(quoted.text) == CardTextDirection.RTL,
        )
        if (geometry.quoteBar) {
            painter.ops.add(
                CardOp.Bar(
                    x = if (quote.rtl) column.right - CardMetrics.BAR_WIDTH else column.left, y = quote.top, width = CardMetrics.BAR_WIDTH,
                    height = painter.y - quote.top, radius = CardMetrics.BAR_WIDTH / 2, color = palette.accent,
                ),
            )
        }
        region(CardPartId.QUOTE, column, quote.top, painter.y)
        quote.name?.let { regions.add(it.copy(part = CardPartId.QUOTED_AUTHOR)) }
        painter.ops.addAll(CardConnector.ops(input.template.link, palette.accent, column.left, column.right, painter.y, quote.rtl))
        region(CardPartId.LINK, column, painter.y, painter.y + geometry.block)
        painter.y += geometry.block
    }

    private fun mediaAbove() {
        if (plan.column.height <= 0) return
        media()
        painter.y += plan.column.height + plan.mediaGap
    }

    private fun mediaBelow() {
        if (plan.column.height <= 0) return
        painter.y += plan.mediaGap
        media()
        painter.y += plan.column.height
    }

    /** La réponse et sa colonne de médias partent du même sommet ; la plus haute des deux ferme la rangée. */
    private fun row() {
        val top = painter.y
        media()
        reply()
        painter.y = maxOf(painter.y, top + plan.column.height)
    }

    private fun media() {
        val column = plan.mediaColumn
        val stack = plan.column
        val top = painter.y
        stack.visuals.tiles.forEach { tile ->
            painter.ops.add(
                CardOp.Picture(
                    tile.media, column.left + tile.x, top + stack.visualsTop + tile.y, tile.width, tile.height, CardMediaLayout.RADIUS, tile.overflow,
                    framing = input.framingOf(tile.media),
                ),
            )
        }
        plan.credit?.let { credit(it, column, top) }
        stack.sound?.let { sound ->
            val player = player(sound)
            painter.ops.add(
                CardOp.Live(column.left, top + stack.playerTop, column.width, stack.playerBottom - stack.playerTop) {
                    player.ops(input.soundStyle, column.left, top + stack.playerTop, column.width, it)
                },
            )
        }
        if (stack.playerBottom > 0) region(CardPartId.MEDIA, column, top, top + stack.playerBottom)
        plan.transcript?.let { transcript ->
            val y = top + stack.transcriptTop
            painter.ops.add(CardOp.Live(column.left, y, column.width, transcript.height) { transcript.ops(column.left, y, column.width, it) })
            region(CardPartId.TRANSCRIPT, column, y, y + transcript.height)
        }
    }

    /** Qui a posté les visuels : au-dessus d'eux, ou « — Nom » en signature dessous. */
    private fun credit(credit: CardMediaCredit, column: CardColumn, top: Double) {
        val above = input.authorPlacement == CardAuthorPlacement.ABOVE
        val whole = if (above) credit.text else "— ${credit.text}"
        val shift = if (above) 0 else 2
        val font = CardFont(CardFace.system(600), CardMetrics.AUTHOR_SIZE)
        val text = CardText.truncate(CardText.wrap(whole, column.width, font, plan.measure), 1, column.width, font, plan.measure).firstOrNull() ?: whole
        val direction = CardText.direction(text)
        val atStart = above == (direction == CardTextDirection.LTR)
        val y = if (above) top else top + plan.column.visualsBottom - CardMetrics.AUTHOR_LINE - CardMetrics.AUTHOR_GAP
        painter.ops.add(
            CardOp.Text(
                text, if (atStart) column.left else column.right, y + font.size, font, palette.authorInk,
                if (atStart) CardAlignment.LEFT else CardAlignment.RIGHT, direction, pinned = plan.beside,
                masks = credit.masks.mapNotNull { mask ->
                    mask.copy(from = mask.from + shift, to = minOf(mask.to + shift, text.length)).takeIf { it.from < it.to }
                },
            ),
        )
    }

    private fun reply() {
        if (!plan.hasReplyBody && !plan.hasReplyName) return
        val threaded = sized.reply.levels.any { it > 0 }
        val placed = painter.block(
            input.reply, sized.reply, input.replyTime,
            BlockStyle(
                plan.replyColumn, size = sized.replySize, lineHeight = CardMetrics.replyLineHeight(sized.replySize), font = sized.replyFont,
                ink = palette.replyInk, inset = 0.0,
                bubble = if (plan.geometry.bubbles && plan.hasReplyBody) BubbleStyle(CardMetrics.BUBBLE_OFFSET, palette.replyPanel) else null,
                threadSeparator = if (threaded) {
                    { x, y, rtl, level -> CardConnector.threadOps(input.template.link, palette.accent, x, y, rtl, level) }
                } else {
                    null
                },
            ),
            rtl = plan.replyRtl, link = plan.link,
        )
        region(CardPartId.REPLY, plan.replyColumn, placed.top, painter.y)
        placed.name?.let(regions::add)
        placed.link?.let(regions::add)
    }
}
