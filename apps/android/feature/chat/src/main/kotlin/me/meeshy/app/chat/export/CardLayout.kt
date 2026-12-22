package me.meeshy.app.chat.export

import me.meeshy.sdk.model.imagine.CardFraming
import me.meeshy.sdk.model.imagine.CardMediaArrangement
import me.meeshy.sdk.model.imagine.CardMediaPlace
import me.meeshy.sdk.model.imagine.ImagerTouch

enum class CardAlignment { LEFT, RIGHT, CENTER }

/** Le rayon de chaque coin : un visuel posé contre le bord d'un panneau n'arrondit que les coins qui le touchent. */
data class CardCorners(val topLeft: Double, val topRight: Double, val bottomRight: Double, val bottomLeft: Double)

sealed interface CardOp {
    /** [y] est la ligne de base ; [pinned] : une maquette centrée ne le recentre pas (le texte d'un lien, un en-tête debout). */
    data class Text(
        val text: String, val x: Double, val y: Double, val font: CardFont, val color: CardColor,
        val align: CardAlignment, val direction: CardTextDirection, val pinned: Boolean = false,
    ) : CardOp

    /** Un filet plein, aux bouts arrondis. */
    data class Bar(val x: Double, val y: Double, val width: Double, val height: Double, val radius: Double, val color: CardColor) : CardOp

    /** Un rectangle arrondi : une bulle, le panneau d'un lien ; [corners] l'emporte sur [radius]. */
    data class Panel(
        val x: Double, val y: Double, val width: Double, val height: Double, val radius: Double, val color: CardColor, val corners: CardCorners? = null,
    ) : CardOp

    /** Un trait horizontal — interrompu par un cercle au milieu quand [radius] > 0. */
    data class Separator(
        val x1: Double, val x2: Double, val y: Double, val radius: Double, val color: CardColor,
        val dash: List<Double>, val lineWidth: Double,
    ) : CardOp

    data class Dot(val x: Double, val y: Double, val radius: Double, val color: CardColor) : CardOp

    /** Le glyphe d'une adresse : deux maillons, centrés sur ([x], [y]). */
    data class Chain(val x: Double, val y: Double, val size: Double, val color: CardColor) : CardOp

    /** Un média qui COUVRE sa tuile arrondie sous son [framing] ; [overflow] > 0 y pose « +n ». */
    data class Picture(
        val media: CardMedia, val x: Double, val y: Double, val width: Double, val height: Double, val radius: Double, val overflow: Int = 0,
        val corners: CardCorners? = null, val framing: CardFraming = CardFraming.CENTERED,
    ) : CardOp

    /** Des opérations peintes ensemble, tournées de [rotation] radians autour de (cx, cy). */
    data class Group(val rotation: Double, val cx: Double, val cy: Double, val ops: List<CardOp>) : CardOp
}

/** Les PARTIES d'une carte qu'un geste peut désigner sur l'aperçu. [LINK] est la liaison, [WEB_LINK] une adresse. */
enum class CardPartId(val touch: ImagerTouch) {
    HEADER(ImagerTouch.HEADER),
    QUOTE(ImagerTouch.QUOTE),
    LINK(ImagerTouch.CONNECTOR),
    REPLY(ImagerTouch.REPLY),
    MEDIA(ImagerTouch.MEDIA),
    WEB_LINK(ImagerTouch.LINK),
    BACKGROUND(ImagerTouch.BACKGROUND),
}

data class CardRegion(val part: CardPartId, val x: Double, val y: Double, val width: Double, val height: Double)

data class CardInput(
    val quoted: CardPart?,
    val reply: CardPart,
    val template: CardTemplateId,
    /** Le pseudo de qui exporte — il signe le filigrane ; `null` : la marque seule. */
    val handle: String?,
    val title: String? = null,
    val date: String? = null,
    val showAuthors: Boolean = true,
    val aspect: CardAspect = CardAspect.AUTO,
    val authorPlacement: CardAuthorPlacement = CardAuthorPlacement.ABOVE,
    val tilt: CardTilt = CardTilt.NONE,
    val quotedTime: String? = null,
    val replyTime: String? = null,
    val media: List<CardMedia> = emptyList(),
    /** Le visuel du support, pleine largeur avant tout texte ([CardHero]). */
    val hero: CardMedia? = null,
    /** Le décor de la maquette, posé après la mise en page commune ([CardDecorator]). */
    val decor: CardDecor = CardDecor.NONE,
    /** Une carte SANS PLAFOND (#18671) : le texte garde sa taille, la vidéo le fait défiler sous la fenêtre du format. */
    val unbounded: Boolean = false,
    /** Le fond choisi (#18672) — sinon le visuel posé en fond, sinon l'image du lien, sinon le dégradé de la palette. */
    val backdrop: CardBackdrop? = null,
    val headerOrientation: CardHeaderOrientation = CardHeaderOrientation.HORIZONTAL,
    val mediaPlace: CardMediaPlace = CardMediaPlace.ABOVE,
    val mediaArrangement: CardMediaArrangement = CardMediaArrangement.MOSAIC,
    /** Le visuel que « une seule » et « en fond » montrent — `null` : le premier. */
    val featuredMedia: String? = null,
    /** Le cadrage de chaque visuel qui n'est pas centré, par identifiant de média. */
    val framings: Map<String, CardFraming> = emptyMap(),
    val webLink: CardWebLink? = null,
) {
    fun framingOf(media: CardMedia): CardFraming = framings[media.id] ?: CardFraming.CENTERED

    companion object {
        /**
         * La carte telle que le format la demande — un titre absent ou vide n'est jamais « affiché »,
         * un auteur anonymisé cède son nom à [anonymousLabel], « pseudo » peint `@pseudo` quand on le
         * connaît. Le filigrane, lui, garde toujours le pseudo de qui exporte.
         */
        fun of(
            subject: CardSubject,
            format: CardFormat,
            handle: String?,
            conversationTitle: String?,
            anonymousLabel: String,
            formatDate: (Long) -> String,
            formatTime: (Long) -> String = { "" },
        ): CardInput {
            val named: (CardPart) -> CardPart = { part ->
                val h = part.handle
                if (format.useHandles && h != null) part.copy(author = "@$h") else part
            }
            val quoted = subject.quoted?.let { if (format.anonymizeQuoted) CardPart(anonymousLabel, it.text) else named(it) }
            val reply = if (format.anonymizeReply) CardPart(anonymousLabel, subject.reply.text, thread = subject.reply.thread) else named(subject.reply)
            return CardInput(
                quoted = quoted,
                reply = reply,
                template = format.template,
                handle = handle,
                title = if (format.showConversationTitle) conversationTitle else null,
                date = if (format.showDate) formatDate(subject.sentAtMillis) else null,
                showAuthors = format.showAuthors,
                aspect = format.aspect,
                authorPlacement = format.authorPlacement,
                tilt = format.tilt,
                quotedTime = if (format.showTimes) subject.quotedAtMillis?.let(formatTime) else null,
                replyTime = if (format.showTimes) formatTime(subject.sentAtMillis) else null,
                media = subject.media,
                hero = subject.hero,
                decor = format.decor,
                headerOrientation = format.headerOrientation,
                mediaPlace = format.mediaPlace,
                mediaArrangement = format.mediaArrangement,
            )
        }
    }
}

data class CardLayout(
    val width: Double,
    val height: Double,
    val ops: List<CardOp>,
    /** Les zones touchables, de haut en bas ; celle d'un lien vient après la réponse qui le porte. Seules les parties PEINTES en ont une. */
    val regions: List<CardRegion>,
    val watermark: String,
    /** Vrai quand, au plancher des polices, un texte a dû être coupé. */
    val truncated: Boolean,
    /** Ce qui reste FIXE sous la fenêtre quand la carte défile : le fond choisi, le cadre. */
    val backdrop: List<CardOp> = emptyList(),
    /** La hauteur de la fenêtre d'une carte sans plafond — `null` : la carte entière est l'image. */
    val viewportHeight: Double? = null,
) {
    /**
     * La même carte, LISIBLE à petite échelle : les traits, filets et points sont portés à
     * [minimumPoints] une fois réduits ; tout le reste est celui de l'image exportée.
     */
    fun legible(atScale: Double, minimumPoints: Double = 1.5): CardLayout {
        if (atScale <= 0 || atScale >= 1) return this
        val floor = minimumPoints / atScale
        return copy(ops = ops.map { legible(it, floor) })
    }

    private fun legible(op: CardOp, floor: Double): CardOp = when (op) {
        is CardOp.Separator -> {
            val lineWidth = maxOf(op.lineWidth, floor)
            val stretch = lineWidth / maxOf(op.lineWidth, 0.001)
            op.copy(
                radius = if (op.radius == 0.0) 0.0 else maxOf(op.radius, floor * 3),
                dash = op.dash.map { it * stretch },
                lineWidth = lineWidth,
            )
        }
        is CardOp.Bar -> if (op.width < floor || op.height < floor) {
            val w = maxOf(op.width, floor)
            val h = maxOf(op.height, floor)
            op.copy(x = op.x - (w - op.width) / 2, y = op.y - (h - op.height) / 2, width = w, height = h, radius = minOf(w, h) / 2)
        } else {
            op
        }
        is CardOp.Dot -> op.copy(radius = maxOf(op.radius, floor * 1.5))
        is CardOp.Group -> op.copy(ops = op.ops.map { legible(it, floor) })
        else -> op
    }

    companion object {
        const val CARD_WIDTH = 1080.0
        const val MIN_HEIGHT = 1080.0
        const val MAX_HEIGHT = 1920.0
        /** La plus haute carte qu'on fait défiler. */
        const val SCROLL_MAX_HEIGHT = 40_000.0

        /** « Meeshy @pseudo » — le pseudo sans son éventuel « @ », la marque seule quand il manque. */
        fun watermark(handle: String?): String {
            val name = CardText.nonBlank(handle?.trimStart('@'))
            return if (name == null) "Meeshy" else "Meeshy @$name"
        }
    }
}
