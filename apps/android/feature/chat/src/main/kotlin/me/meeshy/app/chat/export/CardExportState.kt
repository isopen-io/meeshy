package me.meeshy.app.chat.export

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.platform.LocalContext
import java.text.DateFormat
import java.util.Date
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.sdk.model.imagine.CardBox
import me.meeshy.sdk.model.imagine.CardFraming
import me.meeshy.sdk.model.imagine.CardFramingMove
import me.meeshy.sdk.model.imagine.CardPixels
import me.meeshy.sdk.model.imagine.ImagerFacet
import me.meeshy.sdk.model.imagine.ImagerFacets
import me.meeshy.sdk.model.imagine.ImagerFacts
import me.meeshy.sdk.model.imagine.ImagerLink
import me.meeshy.sdk.model.imagine.ImagerPart
import me.meeshy.sdk.model.imagine.ImagerParts
import me.meeshy.sdk.model.imagine.ImagerSection
import me.meeshy.ui.component.export.ExportAnnouncement

internal enum class CardOutcome { GALLERY, SHARED, DENIED, FAILED }

/**
 * L'état de l'atelier : ce que l'utilisateur a choisi et ce que la peinture en a fait. Le FORMAT se garde d'une carte à
 * l'autre ; les [choices] (éléments masqués, visuels retirés, cadrages) ne valent que pour cette ouverture. L'aperçu précédent
 * reste affiché pendant que le suivant se peint.
 */
@Stable
internal class CardExportState(
    private val source: CardSource,
    val viewer: CardViewer,
    conversationTitle: String?,
    val store: CardPreferenceStore,
    private val dateFormat: DateFormat,
    private val timeFormat: DateFormat,
    initialFormat: CardFormat,
) {
    var anonymousLabel: String = "Anonyme"

    var format by mutableStateOf(initialFormat)
    var choices by mutableStateOf(ImagerChoices())
    var exportLanguage by mutableStateOf<String?>(null)
    private var navigation by mutableStateOf(ImagerNavigation())
    private var aimed by mutableStateOf<String?>(null)
    var focus by mutableStateOf<CardPartId?>(null)
    var touched by mutableStateOf(false)
    var galleryOpen by mutableStateOf(false)
    var rendered by mutableStateOf<CardImage?>(null)
    var failed by mutableStateOf(false)
    var pending by mutableStateOf<CardOutcome?>(null)
    var outcome by mutableStateOf<CardOutcome?>(null)
    var savedDefault by mutableStateOf(CardFormat.readDefault(store))
    var usage by mutableStateOf(CardUsage.read(store))
    private var renderedKey by mutableStateOf<String?>(null)

    /** La carte peinte, cadrages mis à part : tant qu'elle vaut [layoutKey], un cadrage se repeint sans remesurer. */
    var renderedLayoutKey by mutableStateOf<String?>(null)
        private set

    /** L'image de chaque média du contenu ENTIER, par identifiant : masquer ou remettre un visuel ne recharge rien. */
    var pictures by mutableStateOf<Map<String, Bitmap>>(emptyMap())

    /** La mémoire a été lue : la première peinture peut partir. */
    var seeded by mutableStateOf(false)
        private set

    /** Chaque image a répondu, arrivée ou manquante : un export n'emporte pas de cadre encore en route. */
    var picturesSettled by mutableStateOf(false)
        private set

    /** Le fond choisi dans la galerie (#18672) et ses pixels, remis à la peinture sous [CardBackdrop.MEDIA_ID]. */
    var backdrop by mutableStateOf<CardBackdrop?>(null)
    var backdropPicture by mutableStateOf<Bitmap?>(null)
    var backdropFailed by mutableStateOf(false)

    /** Ce que l'adresse du contenu dit d'elle ; `null` tant que rien n'est arrivé, ou si rien n'est à en dire. */
    var linkPreview by mutableStateOf<CardLinkPreview?>(null)
        private set
    private var linkPicture by mutableStateOf<Bitmap?>(null)
    private var linkAnswered by mutableStateOf(false)

    /** Ce que la peinture reçoit : les médias de la carte, le fond choisi, l'image de l'adresse. */
    val painted: Map<String, Bitmap>
        get() = pictures + listOfNotNull(
            backdropPicture?.let { CardBackdrop.MEDIA_ID to it },
            linkPicture?.let { CardWebLink.MEDIA_ID to it },
        )

    /** La vidéo qui défile (#18671) : choisie, sa vitesse, son avancement pendant l'encodage. */
    var video by mutableStateOf(false)
        private set
    var speed by mutableStateOf(CardScrollSpeed.standard)
    var progress by mutableStateOf<Double?>(null)

    /** La hauteur de la carte sans plafond et celle de sa fenêtre — `null` : elle tient dans son format, rien ne défile. */
    private var scroll by mutableStateOf<Pair<Double, Double>?>(null)
    private var scrollKey by mutableStateOf<String?>(null)

    val scrollPlan: CardScrollPlan? get() = scroll?.let { (content, window) -> CardScrollPlan.of(content, window, speed) }

    val title: String? = CardText.nonBlank(conversationTitle)
    val languages: List<CardLanguage> = source.languages

    /** Le contenu entier, dans la langue choisie. */
    val subject: CardSubject? get() = source.subject(exportLanguage)
    val link: ImagerLink? get() = subject?.let(ImagerCards::linkOf)

    val preparing: Boolean get() = source.preparing

    fun cardOf(from: CardSubject, shown: CardFormat = format): ImagerCard =
        ImagerCards.of(from, choices, shown, linkImage = linkPicture != null, backdrop = backdrop != null)

    fun factsOf(card: ImagerCard): ImagerFacts = card.facts(format, title, languages.size + 1, scrolls = video && scrollPlan != null)

    private val contentKey: String
        get() = listOf(
            exportLanguage.orEmpty(), choices.hidden, choices.pick, painted.keys.sorted(), subject?.hero?.id.orEmpty(),
            linkPreview?.title.orEmpty(), linkPreview?.description.orEmpty(), backdrop?.media?.url.orEmpty(), backdrop?.veil ?: 0.0,
        ).joinToString("|")
    private val layoutKey: String get() = "${format.serialized}|$contentKey"
    val renderKey: String get() = "$layoutKey|${choices.framings}"

    /** L'aperçu montre la carte telle qu'elle partira. */
    val ready: Boolean
        get() = rendered != null && renderedKey == renderKey && picturesSettled && !preparing && (!video || scrollKey == layoutKey)
    val isDefault: Boolean get() = savedDefault == format

    /** L'aperçu peint ne diffère de la carte voulue que par un cadrage : il se repeint au doigt, sur place. */
    val livesFraming: Boolean get() = renderedLayoutKey == layoutKey && renderedKey != renderKey && rendered?.scene != null

    fun inputFor(next: CardFormat, from: CardSubject = checkNotNull(subject)): CardInput {
        val card = cardOf(from, next)
        val base = CardInput.of(
            card.subject, next, handle = viewer.username, conversationTitle = title, anonymousLabel = anonymousLabel,
            formatDate = { dateFormat.format(Date(it)) }, formatTime = { timeFormat.format(Date(it)) },
        )
        return card.input(base, next, choices, linkPreview, backdrop)
    }

    /** Peint l'aperçu hors du thread principal ; un résultat périmé par un nouveau choix est écarté. */
    suspend fun renderPreview() {
        if (!seeded) return
        if (livesFraming) delay(FRAMING_REST_MILLIS)
        val key = renderKey
        val layoutOnly = layoutKey
        val input = inputFor(format)
        val shown = painted
        failed = false
        val card = runCatching { withContext(Dispatchers.Default) { CardRenderer.render(input, PREVIEW_WIDTH, shown) } }.getOrNull()
        if (key != renderKey) return
        if (card == null) {
            failed = true
            return
        }
        rendered = card
        renderedKey = key
        renderedLayoutKey = layoutOnly
        val tall = runCatching {
            withContext(Dispatchers.Default) {
                CardRenderer.layout(input.copy(unbounded = true)).let { layout -> layout.viewportHeight?.let { layout.height to it } }
            }
        }.getOrNull()
        if (layoutOnly != layoutKey) return
        scroll = tall?.takeIf { (content, window) -> content - window > 1 }
        scrollKey = layoutOnly
    }

    /** La mémoire d'abord, puis chaque image à son arrivée : la première peinture n'attend aucun média. */
    suspend fun loadPictures(media: List<CardMedia>, inMemory: suspend (List<CardMedia>) -> Map<String, Bitmap>, each: suspend (List<CardMedia>, (String, Bitmap) -> Unit) -> Unit) {
        picturesSettled = false
        val missing = media.filter { it.id !in pictures }
        pictures = pictures + inMemory(missing)
        seeded = true
        each(missing.filter { it.id !in pictures }) { id, bitmap -> pictures = pictures + (id to bitmap) }
        picturesSettled = true
    }

    fun dressBackdrop(media: CardMedia, picture: Bitmap?) {
        backdropFailed = picture == null
        if (picture == null) return
        backdropPicture = picture
        backdrop = CardBackdrop(media, backdrop?.veil ?: CardBackdrop.DEFAULT_VEIL)
        choices = choices.framed(CardBackdrop.MEDIA_ID, CardFraming.CENTERED)
    }

    fun removeBackdrop() {
        backdrop = null
        backdropPicture = null
        choices = choices.framed(CardBackdrop.MEDIA_ID, CardFraming.CENTERED)
    }

    /** [settled] faux : le texte est là, son image arrive encore. */
    fun answerLink(preview: CardLinkPreview?, picture: Bitmap?, settled: Boolean = true) {
        linkPreview = preview
        linkPicture = picture
        linkAnswered = settled
    }

    fun forgetLink() {
        linkPreview = null
        linkPicture = null
        linkAnswered = false
    }

    /**
     * Attend que la carte puisse partir : son adresse a répondu, ou [LINK_PATIENCE_MILLIS] ont passé, puis l'aperçu montre
     * l'état voulu. Faux : elle ne s'est pas peinte.
     */
    suspend fun awaitSendable(): Boolean {
        withTimeoutOrNull(LINK_PATIENCE_MILLIS) { snapshotFlow { link == null || linkAnswered }.first { it } }
        return snapshotFlow { if (failed) false else if (ready) true else null }.first { it != null } == true
    }

    fun facetShown(facts: ImagerFacts): ImagerFacet = navigation.shown(facts)

    fun open(facet: ImagerFacet) {
        focus = null
        navigation = navigation.opened(facet)
    }

    fun enter(section: ImagerSection, facts: ImagerFacts) {
        focus = null
        navigation = navigation.entered(section, facts)
    }

    /** Toucher une partie de la carte ouvre la facette qui la règle ; toucher le fond cadre le visuel qui l'occupe. */
    fun pick(part: CardPartId, card: ImagerCard) {
        touched = true
        focus = part
        val facet = ImagerFacets.facetOf(part.touch, factsOf(card))
        navigation = navigation.opened(facet)
        if (facet == ImagerFacet.FRAMING && part == CardPartId.BACKGROUND) aimed = card.background
    }

    /** Une carte plus longue que son cadre défile en vidéo : sa vitesse et sa durée se règlent au moment où on la demande. */
    fun chooseVideo(chosen: Boolean) {
        video = chosen
        if (chosen && scrollPlan != null) open(ImagerFacet.SCROLL)
    }

    fun togglePart(card: ImagerCard, part: ImagerPart) {
        choices = choices.copy(hidden = ImagerParts.toggled(card.present, choices.hidden, part))
    }

    fun tapVisual(card: ImagerCard, id: String) {
        choices = choices.copy(pick = choices.pick.tapped(id, card.visuals.map { it.media.id }, card.exclusive))
    }

    /** Le visuel que la facette Cadrage règle : le dernier désigné s'il est encore peint, sinon le premier. */
    fun framedId(card: ImagerCard): String? = aimed?.takeIf { it in card.framable } ?: card.framable.firstOrNull()

    fun aim(id: String) {
        aimed = id
    }

    fun frame(id: String) {
        aimed = id
        open(ImagerFacet.FRAMING)
    }

    /** Applique [move] au cadrage de [id] tel que la carte le peint ; vrai quand le visuel touche son bord. */
    fun reframe(id: String, move: (CardFraming, CardPixels, CardBox) -> CardFramingMove): Boolean {
        val picture = painted[id] ?: return false
        val frame = rendered?.scene?.layout?.pictureFrames()?.lastOrNull { it.mediaId == id } ?: return false
        val moved = move(choices.framingOf(id), CardPixels(picture.width.toDouble(), picture.height.toDouble()), frame.box)
        choices = choices.framed(id, moved.framing)
        return moved.hitEdge
    }

    fun saveAsDefault() {
        CardFormat.writeDefault(format, store)
        savedDefault = format
    }

    fun recordUse() {
        CardUsage.record(format.template, store)
        usage = CardUsage.read(store)
    }

    /** Ce dont dépend une vignette, son template mis à part : elle montre la même carte que l'aperçu, choix compris. */
    fun thumbContext(neutral: CardFormat): String = "${neutral.serialized}|$contentKey|${choices.framings}"

    fun thumbSource(store: CardThumbnailStore, subject: CardSubject): CardThumbSource {
        val context = thumbContext(format.copy(template = CardTemplates.defaultId))
        return CardThumbSource(
            store = store,
            keyOf = { id -> "${id.rawValue}|$context" },
            inputOf = { id -> inputFor(format.copy(template = id), subject) },
            pictures = painted,
        )
    }

    /** Les maquettes : chacune peinte sur le contenu courant, habillée de ce qu'elle impose (#18673). */
    fun modelThumbSource(store: CardThumbnailStore, subject: CardSubject): CardModelThumbSource {
        val context = thumbContext(neutralModel)
        return CardModelThumbSource(
            store = store,
            keyOf = { model -> "model:${model.id}|$context" },
            inputOf = { model -> inputFor(model.applied(format), subject) },
            pictures = painted,
        )
    }

    val neutralModel: CardFormat get() = CardModels.model(CardModels.DEFAULT_ID)?.applied(format) ?: format

    companion object {
        const val PREVIEW_WIDTH = 720

        /** Un export demandé avant l'aperçu de l'adresse l'attend jusque-là, pas plus. */
        const val LINK_PATIENCE_MILLIS = 2_000L

        /** Le doigt posé : l'image se repeint nette quand le cadrage se repose. */
        const val FRAMING_REST_MILLIS = 180L
    }
}

/** L'atelier tel qu'il s'ouvre : ce qu'on image tel qu'il était à l'ouverture, le format par défaut de l'appareil. */
@Composable
internal fun rememberCardExportState(source: CardSource, viewer: CardViewer, conversationTitle: String?): CardExportState {
    val context = LocalContext.current
    return remember(source.key) {
        val store = AndroidCardPreferenceStore(context)
        CardExportState(
            source, viewer, conversationTitle, store,
            android.text.format.DateFormat.getLongDateFormat(context), android.text.format.DateFormat.getTimeFormat(context),
            initialFormat = CardFormat.readDefault(store) ?: CardFormat.initial,
        )
    }
}

/** Ce que la fin d'un export annonce une fois la feuille fermée ; un refus ou un échec reste dit DANS la feuille, ouverte. */
internal fun cardExportAnnouncement(outcome: CardOutcome, saved: String, shared: String): ExportAnnouncement? = when (outcome) {
    CardOutcome.GALLERY -> ExportAnnouncement(saved)
    CardOutcome.SHARED -> ExportAnnouncement(shared)
    CardOutcome.DENIED, CardOutcome.FAILED -> null
}
