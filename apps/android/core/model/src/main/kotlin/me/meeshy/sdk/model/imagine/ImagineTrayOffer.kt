package me.meeshy.sdk.model.imagine

import me.meeshy.sdk.model.scene.export.ImagerLength
import me.meeshy.sdk.model.scene.export.ImagerLengthChoice

/** Les parties de la carte qu'on touche ou qu'on pince sur l'aperçu. */
enum class ImaginePartId { HEADER, QUOTE, LINK, REPLY, MEDIA, TRANSCRIPT, BACKGROUND }

/** Ce que « Imager » peut produire. L'image fixe est toujours offerte, et toujours en tête. */
enum class ImagineOutput(val fileExtension: String) {
    IMAGE("png"),
    GIF("gif"),
    VIDEO("mp4"),
    ;

    companion object {
        /** Une vidéo s'anime en GIF comme en vidéo ; un son n'a de sens qu'avec sa piste, donc en vidéo seulement. */
        fun offered(kinds: Collection<ImagineMediaKind>): List<ImagineOutput> = when {
            ImagineMediaKind.VIDEO in kinds -> listOf(IMAGE, GIF, VIDEO)
            ImagineMediaKind.AUDIO in kinds -> listOf(IMAGE, VIDEO)
            else -> listOf(IMAGE)
        }
    }
}

/** Les durées d'un son tiré en vidéo sous la minute : 15 s, 30 s, une minute. */
enum class ImagineClipLength(val seconds: Double) {
    FIFTEEN_SECONDS(15.0),
    THIRTY_SECONDS(30.0),
    ONE_MINUTE(60.0),
    ;

    /** La durée qu'elle donne à un son de [soundDuration] secondes ; durée inconnue : la sienne. */
    fun bounded(soundDuration: Double?): Double =
        if (soundDuration == null || !soundDuration.isFinite() || soundDuration <= 0) seconds else minOf(seconds, soundDuration)

    /** La durée qu'un choix désigne PARMI celles offertes : un choix plus long que le son se lit sur celle qui le prend en entier. */
    fun selected(offered: List<ImagineClipLength>, soundDuration: Double?): ImagineClipLength? {
        val effective = bounded(soundDuration)
        return offered.firstOrNull { it.bounded(soundDuration) == effective }
    }

    companion object {
        /** Celles qui coupent le son, puis la première qui le prend en entier. Un son plus court que 15 s n'offre rien. */
        fun offered(soundDuration: Double?): List<ImagineClipLength> {
            if (soundDuration == null || !soundDuration.isFinite() || soundDuration <= 0) return entries
            val offered = entries.filter { it.seconds < soundDuration } + listOfNotNull(entries.firstOrNull { it.seconds >= soundDuration })
            return if (offered.size > 1) offered else emptyList()
        }
    }
}

/** Le passage d'un son ou d'une vidéo que la carte animée emporte : ce que la bande d'extrait montre. */
data class ImagineExcerpt(
    val totalSeconds: Double,
    val startSeconds: Double,
    val windowSeconds: Double,
    /** Le son dont la bande montre l'onde — `null` pour une vidéo, qui montre une règle. */
    val soundId: String?,
)

/**
 * **Ce que le son et l'extrait d'une carte offrent à régler** : un réglage n'existe que s'il change la carte (loi 4). Lois
 * pures, miroir de `MessageCardTrayOffer` (iOS). Quelle FACETTE paraît se lit dans [ImagerFacets].
 */
object ImagineTrayOffer {

    /** Le son de la carte : celui dont « Médias » règle la transcription, le minuteur et la durée. */
    fun sound(media: List<ImagineMedia>): ImagineMedia? = media.firstOrNull { it.kind == ImagineMediaKind.AUDIO }

    fun offersTranscript(media: List<ImagineMedia>): Boolean = sound(media)?.transcript != null

    fun offersTimer(media: List<ImagineMedia>): Boolean = sound(media) != null

    /** La police de la transcription ne se choisit que pour une transcription montrée. */
    fun offersTranscriptTypefaces(showsTranscript: Boolean, media: List<ImagineMedia>): Boolean =
        offersTranscript(media) && showsTranscript

    /**
     * Les durées d'une VIDÉO tirée d'un son — rien pour une image fixe, rien quand une vidéo jointe fixe la durée, rien
     * au-delà d'une minute : les quarts les remplacent.
     */
    fun clipLengths(output: ImagineOutput, media: List<ImagineMedia>): List<ImagineClipLength> {
        if (output != ImagineOutput.VIDEO || media.any { it.kind == ImagineMediaKind.VIDEO }) return emptyList()
        val sound = sound(media) ?: return emptyList()
        if (clipQuarters(output, media).isNotEmpty()) return emptyList()
        return ImagineClipLength.offered(sound.durationSeconds)
    }

    /** Au-delà d'une minute, la vidéo rend 1/4 · 2/4 · 3/4 · 4/4 de son média depuis le début (#14332, #13871). */
    fun clipQuarters(output: ImagineOutput, media: List<ImagineMedia>): List<ImagerLengthChoice> {
        if (output != ImagineOutput.VIDEO) return emptyList()
        val source = media.firstOrNull { it.kind == ImagineMediaKind.VIDEO } ?: sound(media) ?: return emptyList()
        val total = source.durationSeconds ?: return emptyList()
        return ImagerLength.choices(Math.round(total * MILLIS_PER_SECOND))
    }

    /**
     * Le passage à exporter se choisit quand la carte s'anime et que son média dure PLUS que l'extrait — sinon il part
     * en entier ; une part en quarts part du début, sans passage à glisser.
     */
    fun excerpt(plan: ImagineMotionPlan?, media: List<ImagineMedia>): ImagineExcerpt? {
        if (plan == null || clipQuarters(plan.output, media).isNotEmpty()) return null
        val source = media.firstOrNull { it.kind == ImagineMediaKind.VIDEO } ?: sound(media) ?: return null
        val total = source.durationSeconds ?: return null
        if (total <= plan.durationSeconds + EXCERPT_TOLERANCE) return null
        return ImagineExcerpt(
            totalSeconds = total,
            startSeconds = plan.startSeconds,
            windowSeconds = plan.durationSeconds,
            soundId = source.id.takeIf { source.kind == ImagineMediaKind.AUDIO },
        )
    }

    private const val MILLIS_PER_SECOND = 1000.0
    private const val EXCERPT_TOLERANCE = 0.25
}
