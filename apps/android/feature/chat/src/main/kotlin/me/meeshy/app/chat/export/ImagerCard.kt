package me.meeshy.app.chat.export

import me.meeshy.sdk.model.imagine.CardFraming
import me.meeshy.sdk.model.imagine.CardLinkForm
import me.meeshy.sdk.model.imagine.CardMediaPlace
import me.meeshy.sdk.model.imagine.CardMediaArrangement
import me.meeshy.sdk.model.imagine.CardVisualPick
import me.meeshy.sdk.model.imagine.ImagerFacts
import me.meeshy.sdk.model.imagine.ImagerLink
import me.meeshy.sdk.model.imagine.ImagerPart
import me.meeshy.sdk.model.imagine.ImagerParts

/**
 * Les choix de CETTE ouverture : éléments masqués, visuels retirés, cadrages. Ils tiennent au contenu, jamais au goût — aucun
 * n'entre dans [CardFormat]. Un cadrage suit l'identifiant de son visuel : retirer un voisin ne le déplace pas.
 */
data class ImagerChoices(
    val hidden: List<ImagerPart> = emptyList(),
    val pick: CardVisualPick = CardVisualPick(),
    val framings: Map<String, CardFraming> = emptyMap(),
) {
    fun framingOf(mediaId: String): CardFraming = framings[mediaId] ?: CardFraming.CENTERED

    fun framed(mediaId: String, framing: CardFraming): ImagerChoices =
        copy(framings = if (framing.isCentered) framings - mediaId else framings + (mediaId to framing))
}

data class ImagerVisual(val media: CardMedia, val kept: Boolean)

/** L'adresse que la carte montre : sa [form] peinte (celle voulue si elle s'offre, sinon la carte) et les [forms] offertes. */
data class ImagerCardLink(val link: ImagerLink, val form: CardLinkForm, val forms: List<CardLinkForm>)

/** La carte que l'atelier montre — ce qui se peint, et ce dont la loi des facettes tire les réglages à offrir. */
data class ImagerCard(
    val present: List<ImagerPart>,
    val visible: List<ImagerPart>,
    /** Le contenu tel qu'il se peint : éléments masqués, visuels retirés et adresse peinte à part déjà ôtés. */
    val subject: CardSubject,
    /** `null` : aucune adresse, ou masquée. */
    val link: ImagerCardLink?,
    /** Les visuels posés avec la réponse, gardés ou retirés ; le visuel du support n'en est pas. */
    val visuals: List<ImagerVisual>,
    /** La carte n'en montre qu'un : « une seule », ou en fond. */
    val exclusive: Boolean,
    val featured: String?,
    /** Le visuel qui occupe le fond : celui choisi, le média posé derrière, ou l'image de l'adresse. */
    val background: String?,
    /** Les visuels recadrés, dans l'ordre de la carte. */
    val framable: List<String>,
) {
    fun facts(format: CardFormat, title: String?, languages: Int, scrolls: Boolean): ImagerFacts = ImagerFacts(
        quote = subject.quoted != null,
        header = (format.showConversationTitle && title != null) || format.showDate,
        names = format.showAuthors || format.showTimes,
        visuals = visuals.count { it.kept },
        withdrawn = visuals.count { !it.kept },
        framable = framable.size,
        languages = languages,
        scrolls = scrolls,
        link = link != null,
        mediaPlace = format.mediaPlace,
        arrangement = format.mediaArrangement,
        linkForm = link?.form ?: format.linkForm,
    )

    /** L'entrée du peintre, la même pour l'aperçu, une vignette et l'export : [base] vient du format et de [subject]. */
    fun input(base: CardInput, format: CardFormat, choices: ImagerChoices, preview: CardLinkPreview?, backdrop: CardBackdrop?): CardInput = base.copy(
        backdrop = backdrop,
        featuredMedia = featured,
        framings = choices.framings,
        webLink = link?.takeIf { it.form != CardLinkForm.TEXT }?.let { CardWebLink(it.form, format.linkPlace, it.link, preview) },
    )
}

/**
 * **DU CONTENU ET DES CHOIX DE L'OUVERTURE À LA CARTE** (#25967) — loi pure, miroir de `imager-card.ts`. [linkImage] : les
 * pixels de l'image d'aperçu sont là ; [backdrop] : un fond est choisi.
 */
object ImagerCards {

    private val DANGLING_AUTHOR = Regex("\\s*:\\s*$")

    /** L'adresse que ce contenu porte, dans la voix que la carte met en avant. */
    fun linkOf(subject: CardSubject): ImagerLink? = ImagerLink.of(voice(subject.reply))

    fun of(subject: CardSubject, choices: ImagerChoices, format: CardFormat, linkImage: Boolean, backdrop: Boolean): ImagerCard {
        val written = linkOf(subject)
        val present = present(subject, written)
        val visible = ImagerParts.visible(present, choices.hidden)
        val showsMedia = ImagerPart.MEDIA in visible
        val visuals = if (showsMedia) subject.media.map { ImagerVisual(it, kept = it.id !in choices.pick.excluded) } else emptyList()
        val media = visuals.filter { it.kept }.map { it.media }
        val hero = subject.hero.takeIf { showsMedia }
        val behind = format.mediaPlace == CardMediaPlace.BACKDROP && media.isNotEmpty()
        val shown = CardMediaLayout.shown(media, format.mediaPlace, format.mediaArrangement, choices.pick.featured)
        val link = written?.takeIf { ImagerPart.LINK in visible }?.let {
            ImagerCardLink(it, format.linkForm.painted(linkImage, backdrop || behind), CardLinkForm.offered(linkImage, backdrop || behind))
        }
        val cropsLink = linkImage && (link?.form == CardLinkForm.BANNER || link?.form == CardLinkForm.BACKDROP)
        return ImagerCard(
            present = present,
            visible = visible,
            subject = subject.copy(
                quoted = subject.quoted.takeIf { ImagerPart.QUOTE in visible },
                reply = shownReply(subject.reply, link, format.linkForm, textHidden = ImagerPart.TEXT in present && ImagerPart.TEXT !in visible),
                media = media,
                hero = hero,
            ),
            link = link,
            visuals = visuals,
            exclusive = behind || format.mediaArrangement == CardMediaArrangement.SINGLE,
            featured = shown.firstOrNull()?.id,
            background = when {
                backdrop -> CardBackdrop.MEDIA_ID
                behind -> shown.first().id
                linkImage && link?.form == CardLinkForm.BACKDROP -> CardWebLink.MEDIA_ID
                else -> null
            },
            framable = listOfNotNull(hero?.id) + shown.map { it.id } +
                listOfNotNull(CardBackdrop.MEDIA_ID.takeIf { backdrop }, CardWebLink.MEDIA_ID.takeIf { cropsLink }),
        )
    }

    private fun present(subject: CardSubject, link: ImagerLink?): List<ImagerPart> = buildList {
        if (subject.quoted != null) add(ImagerPart.QUOTE)
        if (subject.reply.thread.size > 1 || (link?.words ?: voice(subject.reply)).isNotBlank()) add(ImagerPart.TEXT)
        if (subject.media.isNotEmpty() || subject.hero != null) add(ImagerPart.MEDIA)
        if (link != null) add(ImagerPart.LINK)
    }

    /** Là où l'adresse se lit : la réponse visée d'un fil de commentaires, toujours la dernière, sinon la réponse. */
    private fun voice(reply: CardPart): String = reply.thread.lastOrNull()?.text ?: reply.text

    private fun shownReply(reply: CardPart, link: ImagerCardLink?, wanted: CardLinkForm, textHidden: Boolean): CardPart {
        val words = ImagerLink.paintedText(voice(reply), link?.form ?: wanted, textHidden, linkHidden = link == null).orEmpty()
        if (reply.thread.isEmpty()) return reply.copy(text = words)
        if (textHidden) return reply.copy(text = words, thread = emptyList())
        val last = reply.thread.last()
        val said = if (words == last.text) words else words.replace(DANGLING_AUTHOR, "")
        return reply.copy(thread = reply.thread.dropLast(1) + last.copy(text = said))
    }
}
