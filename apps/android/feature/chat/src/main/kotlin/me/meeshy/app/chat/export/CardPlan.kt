package me.meeshy.app.chat.export

import kotlin.math.floor
import kotlin.math.pow
import me.meeshy.sdk.model.imagine.CardFraming
import me.meeshy.sdk.model.imagine.CardMediaPlace
import me.meeshy.sdk.model.imagine.CardPaintedName

/** Le nom de qui a posté les visuels d'un bloc, joints sans redite, et ce qui les recouvre. */
internal data class CardMediaCredit(val text: String, val masks: List<CardTextMask>) {
    companion object {
        private const val JOINT = " · "

        fun of(shown: List<CardMedia>, credits: Map<String, CardPaintedName>): CardMediaCredit? {
            val names = shown.mapNotNull { credits[it.id] }.distinct()
            if (names.isEmpty()) return null
            val starts = names.runningFold(0) { at, name -> at + name.text.length + JOINT.length }
            return CardMediaCredit(
                names.joinToString(JOINT) { it.text },
                names.mapIndexedNotNull { index, name -> name.mask?.let { CardTextMask(it, starts[index], starts[index] + name.text.length) } },
            )
        }
    }
}

/** La colonne des médias : où commence chaque étage, depuis son sommet. */
internal class CardMediaStack(
    val visuals: CardMediaBlock,
    val visualsTop: Double,
    val visualsBottom: Double,
    val sound: CardSound?,
    private val playerHeight: Double,
    transcriptGap: Double,
    transcriptHeight: Double,
) {
    val playerTop: Double = visualsBottom + if (sound != null && visualsBottom > 0) CardMediaLayout.SOUND_GAP else 0.0
    val playerBottom: Double = if (sound == null) visualsBottom else playerTop + playerHeight
    val transcriptTop: Double = playerBottom + transcriptGap
    val height: Double = if (transcriptHeight > 0) transcriptTop + transcriptHeight else playerBottom
}

/** Un essai de corps de texte : ses tailles, ses polices et les lignes qu'elles donnent. */
internal data class Sized(
    val replySize: Double,
    val quoteSize: Double,
    val replyFont: CardFont,
    val quoteFont: CardFont,
    val reply: BlockLines,
    val quote: List<String>,
)

/**
 * **CE QU'UNE CARTE POSE, ET LA PLACE DE CHAQUE CHOSE** — résolu une fois pour toute la mise en page : les parties présentes,
 * les colonnes, le bloc des médias et celui du lien, la hauteur fixe autour des lignes.
 *
 * L'ORDRE DES CONCESSIONS : le texte réduit ses polices jusqu'à leur plancher ; avant cela, les médias puis le lien se sont
 * déjà bornés à la place que ce texte au plancher leur laisse. Rien ne pousse donc le texte hors de la carte.
 */
internal class CardPlan(val input: CardInput, val measure: CardMeasure) {
    val palette = input.template.palette.palette
    private val nameRoom = CardMetrics.AUTHOR_LINE + CardMetrics.AUTHOR_GAP
    val typeface = input.template.typeface.typeface
    val geometry = CardConnector.geometry(input.template.link)
    val title = CardText.nonBlank(input.title)
    val date = CardText.nonBlank(input.date)
    private val hasHeader = title != null || date != null
    val verticalHeader = hasHeader && input.headerOrientation.isVertical
    val canvas = CardCanvas(input.aspect, verticalHeader, input.unbounded)

    val quoted = input.quoted?.takeIf { CardText.nonBlank(it.text) != null }
    val hasReplyText = CardText.nonBlank(input.reply.text) != null
    val hasReplyBody = hasReplyText || input.webLink != null

    /** Sans texte, le lien donne son sens de lecture à la réponse. */
    val replyRtl = CardText.direction(if (hasReplyText) input.reply.text else input.webLink?.preview?.title.orEmpty()) == CardTextDirection.RTL

    private val shown = CardMediaLayout.shown(input.media, input.mediaPlace, input.mediaArrangement, input.featuredMedia)

    /** Le visuel que « en fond » pose derrière la carte — les autres n'y figurent pas. */
    val behind = shown.firstOrNull().takeIf { input.mediaPlace == CardMediaPlace.BACKDROP }

    /** Sans visuel ni fond choisi, c'est le lecteur du son qui couvre la carte. */
    val soundBehind = input.sound?.takeIf { input.mediaPlace == CardMediaPlace.BACKDROP && behind == null && input.backdrop == null }
    private val columnMedia = if (behind == null) shown else emptyList()
    private val columnSound = input.sound.takeIf { soundBehind == null }
    val beside = columnMedia.isNotEmpty() && input.mediaPlace.isBeside

    /** Un son seul n'a pas de colonne à lui : « à gauche » et « à droite » le posent au-dessus. */
    val mediaBelow = input.mediaPlace == CardMediaPlace.BELOW
    private val besideWidth = CardMediaLayout.besideWidth(canvas.textWidth)

    val fullColumn = CardColumn(canvas.left, canvas.right)
    val replyColumn = when {
        !beside -> fullColumn
        input.mediaPlace == CardMediaPlace.LEFT -> CardColumn(canvas.left + besideWidth + CardMediaLayout.BESIDE_GAP, canvas.right)
        else -> CardColumn(canvas.left, canvas.right - besideWidth - CardMediaLayout.BESIDE_GAP)
    }
    val mediaColumn = when {
        !beside -> fullColumn
        input.mediaPlace == CardMediaPlace.LEFT -> CardColumn(canvas.left, canvas.left + besideWidth)
        else -> CardColumn(canvas.right - besideWidth, canvas.right)
    }
    private val quoteWidth = if (geometry.bubbles) fullColumn.bubbleWidth - 2 * CardMetrics.BUBBLE_PAD_X else fullColumn.width - CardMetrics.QUOTE_INDENT
    private val replyWidth = if (geometry.bubbles) replyColumn.bubbleWidth - 2 * CardMetrics.BUBBLE_PAD_X else replyColumn.width

    val heroColumn = if (verticalHeader) fullColumn else CardColumn(CardHero.MARGIN, canvas.width - CardHero.MARGIN)

    /** La pastille du type, en tête, au départ de la carte. */
    val kind = input.kind?.let { CardKindBlock(it, palette, replyRtl, measure) }
    private val kindHeight = if (kind == null) 0.0 else CardKindBlock.HEIGHT + CardKindBlock.GAP
    private val bubblePadding = if (geometry.bubbles) 2 * CardMetrics.BUBBLE_PAD_Y else 0.0
    private val headerHeight = kindHeight + when {
        !hasHeader || verticalHeader -> 0.0
        else -> (if (title == null) 0.0 else CardMetrics.TITLE_LINE) + (if (date == null) 0.0 else CardMetrics.DATE_LINE) + CardMetrics.HEADER_GAP
    }
    private val quoteChrome = if (quoted == null) 0.0 else (if (quoted.author.isNotBlank() || input.quotedTime != null) nameRoom else 0.0) + bubblePadding + geometry.block
    val hasReplyName = input.reply.author.isNotBlank() || input.replyTime != null
    private val replyChrome = (if (hasReplyName) nameRoom else 0.0) + if (hasReplyBody) bubblePadding else 0.0

    /** La citation et la réponse au plancher de leurs polices : deux lignes citées, une ligne de réponse. */
    private val quoteFloor = if (quoted == null) 0.0 else CardMetrics.MINIMUM_QUOTE_LINES * CardMetrics.quoteLineHeight(CardMetrics.QUOTE_FLOOR)
    private val replyFloor = if (!hasReplyText) 0.0 else CardMetrics.MINIMUM_REPLY_LINES * CardMetrics.replyLineHeight(CardMetrics.REPLY_FLOOR * typeface.replyScale)
    private val linkSpacing = if (input.webLink != null && hasReplyText) CardWebLinkLayout.GAP else 0.0

    /** Ce que le texte, au plancher de ses polices, laisse de la hauteur utile aux visuels et au lien. */
    private val textRoom = canvas.mediaBudget - headerHeight - quoteChrome - quoteFloor - replyChrome - replyFloor - linkSpacing

    /** La hauteur du héros : sa part habituelle, sans prendre au texte ni à un lien leur place minimale. */
    val heroHeight = input.hero?.let {
        val room = if (canvas.unbounded) Double.POSITIVE_INFINITY else textRoom - CardHero.GAP - if (input.webLink == null) 0.0 else CardWebLinkLayout.CHIP_HEIGHT
        minOf(CardHero.height(it.aspect, heroColumn.width, canvas.mediaBudget), maxOf(CardMediaLayout.MIN_HEIGHT, room))
    } ?: 0.0
    private val heroSpace = if (heroHeight > 0) heroHeight + CardHero.GAP else 0.0

    /** Le nom de qui a posté les visuels peints : une ligne au-dessus d'eux, ou en signature dessous. */
    val credit: CardMediaCredit? = CardMediaCredit.of(columnMedia, input.credits)
    private val creditHeight = when {
        credit == null -> 0.0
        input.authorPlacement == CardAuthorPlacement.ABOVE -> nameRoom
        else -> CardMediaLayout.GAP + nameRoom
    }
    private val playerHeight = if (columnSound == null) 0.0 else CardSoundPlayer.height(input.soundStyle, input.showsTimer)
    private val hasColumnBlock = columnMedia.isNotEmpty() || input.sound != null

    /** L'espace entre les médias et la réponse, quand il y a une réponse à en séparer. */
    val mediaGap = when {
        !hasColumnBlock || beside -> 0.0
        hasReplyBody || (hasReplyName && !mediaBelow) -> CardMediaLayout.BLOCK_GAP
        else -> 0.0
    }
    /** Ce que la colonne des médias peut prendre en tout : ses visuels, leur crédit, le lecteur et sa transcription. */
    private val mediaRoom = when {
        canvas.unbounded -> Double.POSITIVE_INFINITY
        beside -> canvas.mediaBudget - headerHeight - heroSpace - quoteChrome - quoteFloor
        else -> textRoom - heroSpace - mediaGap - if (input.webLink == null) 0.0 else CardWebLinkLayout.CHIP_HEIGHT
    }

    /** La transcription cède ses lignes une à une avant qu'un visuel descende sous sa plus petite taille. */
    val transcript: CardTranscriptBlock? = (CardTranscriptBlock.MAX_LINES downTo 1)
        .mapNotNull { CardTranscriptBlock.of(input, mediaColumn.width, palette, measure, it) }
        .firstOrNull { it.height + transcriptGap + aroundVisuals + (if (columnMedia.isEmpty()) 0.0 else CardMediaLayout.MIN_HEIGHT) <= mediaRoom }
    private val transcriptGap get() = if (playerHeight > 0 || columnMedia.isNotEmpty()) CardTranscriptBlock.GAP else 0.0
    private val aroundVisuals get() = creditHeight + playerHeight + if (playerHeight > 0 && columnMedia.isNotEmpty()) CardMediaLayout.SOUND_GAP else 0.0
    private val transcriptHeight = transcript?.let { it.height + transcriptGap } ?: 0.0

    private val visuals = CardMediaLayout.plan(
        columnMedia, mediaColumn.width, canvas.mediaBudget, input.mediaArrangement, beside,
        CardMediaLayout.cap(canvas.mediaBudget, beside, mediaRoom - aroundVisuals - transcriptHeight),
    )

    /** La colonne des médias, de haut en bas : crédit, visuels, lecteur, transcription. */
    val column = CardMediaStack(
        visuals = visuals,
        visualsTop = if (credit != null && input.authorPlacement == CardAuthorPlacement.ABOVE) nameRoom else 0.0,
        visualsBottom = if (columnMedia.isEmpty()) 0.0 else visuals.height + creditHeight,
        sound = columnSound,
        playerHeight = playerHeight,
        transcriptGap = transcriptGap,
        transcriptHeight = transcript?.height ?: 0.0,
    )
    private val stackedMedia = if (beside || column.height <= 0) 0.0 else column.height + mediaGap

    val link: BlockLink? = input.webLink?.let { webLink ->
        val room = if (canvas.unbounded) canvas.mediaBudget else textRoom - heroSpace - stackedMedia
        val framing = webLink.preview?.image?.let(input::framingOf) ?: CardFraming.CENTERED
        BlockLink(CardWebLinkLayout(webLink, replyWidth, room, canvas.mediaBudget, palette, replyRtl, framing, measure).block(), webLink.place, linkSpacing)
    }
    private val linkHeight = link?.let { it.block.height + it.spacing } ?: 0.0

    /** Le plus grand corps qui tient ; au plancher, le texte se coupe. Rend aussi si la carte coupe quelque chose. */
    fun sized(): Pair<Sized, Boolean> {
        val first = generateSequence(0) { it + 1 }.map(::sizeAt).first { height(it) <= canvas.budget || atFloor(it) }
        return if (height(first) <= canvas.budget) first to false else truncated(first) to true
    }

    fun height(sized: Sized): Double {
        val quote = quoteChrome + sized.quote.size * CardMetrics.quoteLineHeight(sized.quoteSize)
        val reply = replyChrome + sized.reply.lines.size * CardMetrics.replyLineHeight(sized.replySize) + linkHeight
        return headerHeight + heroSpace + quote + if (beside) maxOf(reply, column.height) else reply + stackedMedia
    }

    private fun sizeAt(step: Int): Sized {
        val factor = CardMetrics.SHRINK.pow(step)
        val replySize = maxOf(CardMetrics.REPLY_FLOOR * typeface.replyScale, CardMetrics.REPLY_START * typeface.replyScale * factor)
        val quoteSize = maxOf(CardMetrics.QUOTE_FLOOR, CardMetrics.QUOTE_START * factor)
        val replyFont = CardFont(typeface.replyFace, cardRound(replySize))
        val quoteFont = CardFont(typeface.quoteFace, cardRound(quoteSize))
        return Sized(
            replySize, quoteSize, replyFont, quoteFont, replyLines(replyFont),
            quoted?.let { CardText.wrap(it.text, quoteWidth, quoteFont, measure) }.orEmpty(),
        )
    }

    private fun replyLines(font: CardFont): BlockLines {
        if (!hasReplyText) return BlockLines(emptyList())
        if (input.reply.thread.isEmpty()) return BlockLines(CardText.wrap(input.reply.text, replyWidth, font, measure))
        val rows = CardThread.rows(input.reply.thread, replyWidth, font, measure)
        return BlockLines(rows.map { it.text }, rows.map { it.level }, rows.map { it.separator }, rows.map { it.masks })
    }

    private fun atFloor(sized: Sized) =
        sized.replySize <= CardMetrics.REPLY_FLOOR * typeface.replyScale && sized.quoteSize <= CardMetrics.QUOTE_FLOOR

    /** La citation cède d'abord : au plus un tiers de la place, deux lignes au moins, et jamais celle d'une colonne de médias. */
    private fun truncated(sized: Sized): Sized {
        val quoteLh = CardMetrics.quoteLineHeight(sized.quoteSize)
        val replyLh = CardMetrics.replyLineHeight(sized.replySize)
        val around = canvas.budget - headerHeight - heroSpace - quoteChrome
        val room = around - replyChrome - linkHeight - stackedMedia
        val quoteShare = minOf(floor(room * 0.3 / quoteLh), if (beside) floor((around - column.height) / quoteLh) else Double.MAX_VALUE)
        val quoteKeep = minOf(sized.quote.size, maxOf(CardMetrics.MINIMUM_QUOTE_LINES, quoteShare.toInt()))
        val fits = maxOf(CardMetrics.MINIMUM_REPLY_LINES, floor((room - quoteKeep * quoteLh) / replyLh).toInt())
        return sized.copy(
            quote = CardText.truncate(sized.quote, quoteKeep, quoteWidth, sized.quoteFont, measure),
            reply = truncated(sized.reply, fits, sized.replyFont),
        )
    }

    /** Un fil ne se coupe pas sur la séparation d'une entrée : elle n'a pas de texte où poser « … ». */
    private fun truncated(reply: BlockLines, fits: Int, font: CardFont): BlockLines {
        if (reply.lines.size <= fits) return reply
        val keep = generateSequence(fits) { it - 1 }.first { it <= 1 || !reply.separators.getOrElse(it - 1) { false } }
        val level = reply.levels.getOrElse(keep - 1) { 0 }
        val width = if (level == 0) replyWidth else CardThread.roomAt(level, replyWidth)
        return BlockLines(CardText.truncate(reply.lines, keep, width, font, measure), reply.levels.take(keep), reply.separators.take(keep), reply.masks.take(keep))
    }
}
