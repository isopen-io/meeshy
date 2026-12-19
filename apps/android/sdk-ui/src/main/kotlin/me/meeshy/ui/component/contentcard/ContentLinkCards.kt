package me.meeshy.ui.component.contentcard

import androidx.compose.runtime.Composable
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.isSpecified
import androidx.compose.ui.graphics.toArgb
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.sdk.link.LinkPreviewParser
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.YouTubeLinkDetector
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentLinkCardState
import me.meeshy.sdk.model.contentcard.PostTextContentLink
import me.meeshy.sdk.model.deeplink.ContentLinkTarget

/**
 * Ce que savent faire les cartes de contenu (#19331) — la couture que la bulle et le texte d'un post consomment,
 * fournie une fois par l'application, remplaçable par un double en test. Absente, rien ne change : la bulle garde son
 * aperçu de lien, le texte d'un post n'attache rien.
 */
@Stable
public interface ContentLinkCards {
    /** Ce que l'appareil sait déjà de ce lien, sans réseau ni attente : l'état de la première image. */
    public fun initial(target: ContentLinkTarget): ContentLinkCardState

    /** L'état servi du cache d'abord, revalidé en silence ; froid, lancé par son collecteur. */
    public fun states(target: ContentLinkTarget): Flow<ContentLinkCardState>

    /** Ouvre le contenu DANS l'app, à sa place, par le routeur de liens de l'application. */
    public fun open(card: ContentCard, target: ContentLinkTarget)

    /** Les gestes du lecteur (j'aime, favori), partagés par toutes les cartes du même post (#21165). */
    public val gestures: StateFlow<ContentLinkCardGestureMemory> get() = NoGestures

    /** Bascule mon j'aime, de façon optimiste, par la file durable ; un refus définitif revient à l'état servi. */
    public fun toggleLike(card: ContentCard) {}

    /** Bascule mon favori, avec la même mécanique que le j'aime. */
    public fun toggleBookmark(card: ContentCard) {}

    /** L'avatar et le nom de l'auteur ouvrent son PROFIL. */
    public fun openProfile(card: ContentCard) {}

    /** Les vues ouvrent les spectateurs sur MA publication quand la passerelle les sert ; sinon elles ne sont pas une commande. */
    public fun viewsOpenViewers(card: ContentCard): Boolean = false

    /**
     * Le lecteur est l'AUTEUR du contenu lié : lui seul voit son nombre de vues sur la carte (#24747). Par défaut non —
     * un hôte qui ne sait pas qui lit ne le montre à personne.
     */
    public fun showsViews(card: ContentCard): Boolean = false

    /**
     * « Envoyer » (#21338) : la vue d'envoi Meeshy du contenu, d'où l'on partage aussi hors de Meeshy, enregistre et
     * copie. La carte n'a plus de bouton copier.
     */
    public fun send(card: ContentCard) {}
}

private val NoGestures: StateFlow<ContentLinkCardGestureMemory> = MutableStateFlow(ContentLinkCardGestureMemory.Empty)

public val LocalContentLinkCards: ProvidableCompositionLocal<ContentLinkCards?> = staticCompositionLocalOf { null }

/** La feuille des spectateurs de l'application (elle vit hors de ce module) : la publication, l'accent, la fermeture. */
public typealias ContentCardViewersSheet = @Composable (card: ContentCard, accentHex: String, onDismiss: () -> Unit) -> Unit

public val LocalContentCardViewersSheet: ProvidableCompositionLocal<ContentCardViewersSheet?> = staticCompositionLocalOf { null }

/**
 * La carte d'un lien de contenu, à sa place (iOS `ContentLinkCard`) : squelette sur cache vide, la carte, la ligne
 * « plus disponible », ou [fallback] — l'aperçu d'avant — quand rien de plus riche n'est servi. [excludedPostId] : le
 * post qui porte ce lien ne montre jamais sa propre carte. [onLongPress] : l'appui long de l'hôte (le menu du message
 * dans une bulle), que la carte garde au lieu de l'avaler. [textLanguage] : la langue choisie sur les drapeaux du
 * message qui porte la carte, que sa description suit (#21338). [accent] : l'accent de la conversation, dont le liseré de mon
 * état est tiré (assombri à 3:1 contre le blanc) ; sans lui, l'indigo de Meeshy.
 */
@Composable
public fun ContentLinkCard(
    target: ContentLinkTarget,
    cards: ContentLinkCards,
    modifier: Modifier = Modifier,
    excludedPostId: String? = null,
    onLongPress: (() -> Unit)? = null,
    accent: Color? = null,
    textLanguage: String? = null,
    fallback: @Composable () -> Unit = {},
) {
    key(target) {
        val state = contentLinkCardState(target, cards)
        val accentHex = remember(accent) { accent?.takeIf { it.isSpecified }?.toOpaqueHex() ?: DefaultCardAccentHex }
        when (val shown = state) {
            is ContentLinkCardState.Card -> if (!shown.card.postId.equals(excludedPostId, ignoreCase = true)) {
                LiveContentLinkCard(shown.card, target, cards, accentHex, onLongPress, textLanguage, modifier)
            }
            else -> ContentLinkCardPhase(shown, (target as? ContentLinkTarget.Content)?.type, modifier, fallback)
        }
    }
}

/**
 * L'état d'une carte, servi du cache d'abord : ce que l'appareil sait à la première image, puis les mises à jour. À
 * appeler sous un `key(target)` : la carte d'un autre lien repart de sa propre mémoire. Le lire dans la carte elle-même
 * garde ses chargements hors de l'hôte (la liste des réels ne se recompose pas quand une carte arrive).
 */
@Composable
internal fun contentLinkCardState(target: ContentLinkTarget, cards: ContentLinkCards): ContentLinkCardState {
    val initial = remember(cards) { cards.initial(target) }
    val updates = remember(cards) { cards.states(target) }
    val state by updates.collectAsStateWithLifecycle(initialValue = initial)
    return state
}

/** La carte montrée : mon état lu dans la mémoire des gestes, les commandes de la face, la feuille des spectateurs. */
@Composable
private fun LiveContentLinkCard(
    card: ContentCard,
    target: ContentLinkTarget,
    cards: ContentLinkCards,
    accentHex: String,
    onLongPress: (() -> Unit)?,
    textLanguage: String?,
    modifier: Modifier,
) {
    val memory by cards.gestures.collectAsStateWithLifecycle()
    var showsViewers by rememberSaveable(card.postId) { mutableStateOf(false) }
    val viewersSheet = LocalContentCardViewersSheet.current
    val showsViews = cards.showsViews(card)
    val opensViewers = showsViews && viewersSheet != null && cards.viewsOpenViewers(card)
    ContentLinkCardView(
        card = card,
        onOpen = { cards.open(card, target) },
        modifier = modifier,
        onLongPress = onLongPress,
        accentHex = accentHex,
        engagement = memory.shown(card),
        textLanguage = textLanguage,
        onOpenProfile = { cards.openProfile(card) },
        onOpenViewers = if (opensViewers) ({ showsViewers = true }) else null,
        onToggleLike = { cards.toggleLike(card) },
        onToggleBookmark = { cards.toggleBookmark(card) },
        onSend = { cards.send(card) },
        showsViews = showsViews,
    )
    if (showsViewers && viewersSheet != null) viewersSheet(card, accentHex) { showsViewers = false }
}

@Composable
private fun ContentLinkCardPhase(
    state: ContentLinkCardState,
    announcedType: PostType?,
    modifier: Modifier,
    fallback: @Composable () -> Unit,
) {
    when (state) {
        ContentLinkCardState.Loading -> ContentLinkCardSkeleton(modifier, announcedType)
        is ContentLinkCardState.Card -> Unit
        is ContentLinkCardState.Unavailable -> ContentLinkCardUnavailable(type = state.type, modifier = modifier)
        ContentLinkCardState.Failed, ContentLinkCardState.NotContent -> fallback()
    }
}

/**
 * Le premier lien de contenu du TEXTE d'un post, déplié en carte sous ce texte (contrat § 5.2) : jamais le post
 * lui-même, et pas quand une vidéo intégrée tient déjà la place. Sans hôte des cartes, ou sans tel lien : rien.
 */
@Composable
public fun PostTextContentCard(text: String, postId: String, modifier: Modifier = Modifier) {
    val cards = LocalContentLinkCards.current ?: return
    val target = remember(text, postId) {
        PostTextContentLink.target(LinkPreviewParser.urls(text), embedsVideo = YouTubeLinkDetector.detect(text) != null, postId = postId)
    } ?: return
    ContentLinkCard(target = target, cards = cards, modifier = modifier, excludedPostId = postId)
}

/** `#RRGGBB` de la couleur, sans son alpha : la forme que lit `AccentOnMedia`. */
internal fun Color.toOpaqueHex(): String = "#%06X".format(toArgb() and 0xFFFFFF)
