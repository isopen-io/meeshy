package me.meeshy.ui.component.contentcard

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.layout
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.testTag
import me.meeshy.ui.theme.hexColor
import me.meeshy.sdk.model.contentcard.AccentOnMedia
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.ZoneId
import java.util.Locale
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardMedia
import me.meeshy.sdk.model.contentcard.ContentCardStats
import me.meeshy.sdk.model.contentcard.ContentCardVisual
import me.meeshy.sdk.model.format.CompactCountFormat
import me.meeshy.sdk.model.format.LocalizedNumber
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.model.media.DecodeBudget
import me.meeshy.sdk.util.resolveMediaUrl
import me.meeshy.ui.R
import me.meeshy.ui.component.LocalMediaBaseUrl
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.MeeshySkeletonBox
import me.meeshy.ui.component.media.MeeshyAsyncImage
import me.meeshy.ui.format.RelativeTimeFormat
import me.meeshy.ui.format.rememberReaderLocale
import me.meeshy.ui.format.rememberRelativeTimeStrings
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.elasticPress
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.MeeshyThemeTokens

private val CardMaxWidth = 280.dp
private val PlaySize = 36.dp
private val PlayGlyphSize = 22.dp
private val PillIconSize = 12.dp
private val UnavailableIconSize = 16.dp
private val SkeletonLineWidth = 140.dp
private val SkeletonLineHeight = 12.dp
private const val SurfaceAlpha = 0.96f
private const val ScrimAlpha = 0.55f

/** L'accent de repli quand l'hôte ne dit pas celui de sa conversation : l'indigo de Meeshy. */
internal const val DefaultCardAccentHex = "#6366F1"

/**
 * La carte d'un post, d'un réel, d'une story ou d'une humeur dans une bulle ou sous le texte d'un post (#21165, planche
 * `docs/product/planche-carte-publication-en-conversation.html` § 1, revue par le porteur, #21338 ; iOS
 * `ContentLinkCardBody`) : la FACE — le média, ou sans média le visuel Imager tiré de la graine — avec l'auteur posé
 * dessus en haut et les compteurs en bas (👁 · ❤ · Envoyer · 🔖), puis, SEULEMENT si le contenu a un texte, la zone du
 * bas qui porte ce texte. Aucune barre d'action, aucun type, aucun drapeau : la description se lit dans la langue que
 * les drapeaux du MESSAGE ont choisie ([textLanguage]), sinon dans celle que le Prisme a servie.
 *
 * Un toucher FRANC sur la face ouvre le FLUX du contenu ([onOpen]) ; un glissé commencé sur elle part à la bulle, et
 * l'appui long reste celui de l'hôte ([onLongPress]), le menu du message (#21175). L'avatar et le nom ouvrent le
 * profil ; ♥ et 🔖 se basculent ; Envoyer ouvre la vue d'envoi Meeshy ([onSend]) ; 👁 n'ouvre les spectateurs que sur
 * MA publication ([onOpenViewers] présent). Arrêts TalkBack : la carte (une phrase, avec « Voir le profil », « Envoyer »,
 * « Vues » et les pages du diaporama en actions), ♥, Envoyer, 🔖 et le lecteur d'un son.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun ContentLinkCardView(
    card: ContentCard,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
    onLongPress: (() -> Unit)? = null,
    accentHex: String = DefaultCardAccentHex,
    engagement: ContentLinkCardEngagement = ContentLinkCardEngagement.of(card),
    textLanguage: String? = null,
    onOpenProfile: () -> Unit = {},
    onOpenViewers: (() -> Unit)? = null,
    onToggleLike: () -> Unit = {},
    onToggleBookmark: () -> Unit = {},
    onSend: () -> Unit = {},
    showsViews: Boolean = false,
) {
    val tokens = MeeshyTheme.tokens
    val pageCount = (card.visual as? ContentCardVisual.Slideshow)?.pages?.size ?: 0
    val pager = rememberPagerState(pageCount = { pageCount })
    val current = pager.currentPage
    val scope = rememberCoroutineScope()
    val position = if (pageCount > 1) stringResource(R.string.content_card_a11y_slide_position, current + 1, pageCount) else null
    val spoken = listOfNotNull(spokenLabel(card, textLanguage, showsViews), position).joinToString(". ")
    val hint = stringResource(R.string.content_card_a11y_open)
    val nextLabel = stringResource(R.string.feed_carousel_next)
    val previousLabel = stringResource(R.string.feed_carousel_previous)
    val profileLabel = stringResource(R.string.content_card_view_profile)
    val viewersLabel = stringResource(R.string.content_card_viewers)
    val sendLabel = stringResource(R.string.content_card_send)
    val ring = remember(accentHex) { hexColor(AccentOnMedia.hex(accentHex), fallback = MeeshyPalette.White) }
    val turn: (Int) -> Boolean = { target ->
        scope.launch { pager.scrollToPage(target) }
        true
    }
    val opens = Modifier
        .let { surface ->
            if (onLongPress == null) {
                surface.clickable(onClickLabel = hint, onClick = onOpen)
            } else {
                surface.combinedClickable(onClickLabel = hint, onLongClick = onLongPress, onClick = onOpen)
            }
        }
    Column(modifier = modifier.elasticPress().cardSurface(tokens)) {
        Box(Modifier.fillMaxWidth()) {
            Box(
                modifier = opens.clearAndSetSemantics {
                    contentDescription = spoken
                    role = Role.Button
                    onClick(label = hint) { onOpen(); true }
                    customActions = listOfNotNull(
                        CustomAccessibilityAction(profileLabel) { onOpenProfile(); true },
                        CustomAccessibilityAction(sendLabel) { onSend(); true },
                        onOpenViewers?.takeIf { showsViews }?.let { open -> CustomAccessibilityAction(viewersLabel) { open(); true } },
                        CustomAccessibilityAction(nextLabel) { turn(current + 1) }.takeIf { pageCount > 1 && current < pageCount - 1 },
                        CustomAccessibilityAction(previousLabel) { turn(current - 1) }.takeIf { pageCount > 1 && current > 0 },
                    )
                },
            ) {
                ContentLinkCardFace(card, pager)
            }
            ContentLinkCardVeils()
            (card.visual as? ContentCardVisual.Sound)?.let { sound ->
                ContentLinkCardSound(sound, Modifier.align(Alignment.Center).padding(horizontal = MeeshySpacing.smPlus))
            }
            ContentLinkCardAuthorBand(card, relativeDate(card.createdAtIso), onOpenProfile, Modifier.align(Alignment.TopCenter))
            ContentLinkCardStatsBand(
                views = card.stats.views.takeIf { showsViews },
                isViewed = card.stats.isViewedByMe == true,
                engagement = engagement,
                ring = ring,
                likeLabel = stringResource(R.string.content_card_like),
                favoriteLabel = stringResource(R.string.content_card_favorite),
                sendLabel = sendLabel,
                onOpenViewers = onOpenViewers,
                onToggleLike = onToggleLike,
                onSend = onSend,
                onToggleBookmark = onToggleBookmark,
                modifier = Modifier.align(Alignment.BottomCenter),
            )
        }
        ContentLinkCardTextZone(card, textLanguage)
    }
}

/**
 * **La zone du bas : le texte du contenu, et rien d'autre** (#21338, retour du porteur du 2026-12-02) — absente quand le
 * contenu n'a pas de texte. Ni type, ni copier, ni ouvrir, ni drapeau : la langue se choisit sur les drapeaux du message.
 * Le texte ne navigue pas : il se lit, et TalkBack le lit sous la carte quand on veut le relire seul.
 */
@Composable
private fun ContentLinkCardTextZone(card: ContentCard, language: String?) {
    val text = card.textIn(language).takeIf { it.isNotEmpty() } ?: return
    // iOS `ContentLinkCardCaption` : 14 pt, encre indigo 950 sur clair, indigo 100 sur sombre (#21927).
    Text(
        text,
        color = if (MeeshyTheme.isDark) MeeshyPalette.Indigo100 else MeeshyPalette.Indigo950,
        fontSize = MeeshyFontSize.label,
        maxLines = if (card.visual is ContentCardVisual.None) TextLinesWithoutMedia else TextLinesUnderMedia,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.smPlus)
            .testTag(TextZoneTag),
    )
}

internal const val TextZoneTag = "content-link-card-text"
private const val TextLinesWithoutMedia = 6
private const val TextLinesUnderMedia = 3

/** Le squelette, sur cache vide seulement : la forme de la carte, sans roue. */
@Composable
internal fun ContentLinkCardSkeleton(modifier: Modifier = Modifier, type: PostType? = null) {
    val tokens = MeeshyTheme.tokens
    val spoken = stringResource(R.string.skeleton_feed_post_loading)
    Column(modifier = modifier.cardSurface(tokens).semantics { contentDescription = spoken }) {
        MeeshySkeletonBox(Modifier.fillMaxWidth().height(skeletonFaceHeight(type)), shape = RoundedCornerShape(0.dp))
        Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm), modifier = Modifier.padding(MeeshySpacing.md)) {
            MeeshySkeletonBox(Modifier.width(SkeletonLineWidth).height(SkeletonLineHeight))
            MeeshySkeletonBox(Modifier.fillMaxWidth().height(SkeletonLineHeight))
        }
    }
}

/** La hauteur de la face attendue, devinée d'après le lien (planche § 7.5) : 420 pour un réel ou une story, sinon 210 (#22421). */
internal fun skeletonFaceHeight(type: PostType?): Dp = if (type == PostType.REEL || type == PostType.STORY) 420.dp else 210.dp

/** Le contenu n'est plus servi au lecteur : une ligne atténuée, sans porte, qui ne répète jamais le lien. */
@Composable
internal fun ContentLinkCardUnavailable(type: PostType?, modifier: Modifier = Modifier) {
    val tokens = MeeshyTheme.tokens
    val message = stringResource(R.string.content_failure_unavailable_title)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        modifier = modifier
            .cardSurface(tokens)
            .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.smPlus)
            .clearAndSetSemantics { contentDescription = message },
    ) {
        Icon(type?.icon() ?: MeeshyIcons.Block, contentDescription = null, tint = tokens.textMuted, modifier = Modifier.size(UnavailableIconSize))
        Text(message, color = tokens.textSecondary, fontSize = MeeshyFontSize.subhead, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

private fun Modifier.cardSurface(tokens: MeeshyThemeTokens): Modifier {
    val shape = RoundedCornerShape(MeeshyRadius.lg)
    // iOS `BubbleLinkEmbed` pose la carte à 4 sous ce qui la précède (`MeeshySpacing.xs`, #21927).
    return padding(top = MeeshySpacing.xs)
        .widthIn(max = CardMaxWidth)
        .fillMaxWidth()
        .clip(shape)
        .background(tokens.backgroundPrimary.copy(alpha = SurfaceAlpha))
        .border(BorderStroke(1.dp, tokens.hairline), shape)
}

@Composable
internal fun MediaBlock(media: ContentCardMedia) {
    val locale = rememberReaderLocale()
    Box(Modifier.fillMaxWidth().mediaFrame(media.aspectRatio, media.maxHeightDp.dp)) {
        MediaPicture(media)
        if (media.extraCount > 0) {
            ScrimPill("+" + LocalizedNumber.exact(media.extraCount, locale), Modifier.align(Alignment.TopEnd).padding(top = FaceLayout.bandHeight, end = MeeshySpacing.sm))
        }
    }
}

/** La vignette d'un média, qui remplit son cadre. */
@Composable
internal fun MediaThumbnail(media: ContentCardMedia) {
    val baseUrl = LocalMediaBaseUrl.current
    val url = remember(media.imageUrl, baseUrl) { media.imageUrl?.let { resolveMediaUrl(it, baseUrl) } }
    MeeshyAsyncImage(
        url = url,
        contentDescription = null,
        modifier = Modifier.fillMaxSize(),
        surface = DecodeBudget.Surface.Fitting(CardMaxWidth.value, media.maxHeightDp.toFloat()),
        thumbHash = media.thumbHash,
        showsStatusOverlays = false,
    )
}

/** L'image de garde d'une vidéo : le signe lecture au centre, la durée en bas. */
@Composable
internal fun BoxScope.VideoSigns(media: ContentCardMedia) {
    val locale = rememberReaderLocale()
    PlayGlyph(Modifier.align(Alignment.Center))
    media.durationSeconds?.let { seconds ->
        ScrimPill(LocalizedNumber.duration(seconds, locale = locale), Modifier.align(Alignment.BottomEnd).padding(bottom = FaceLayout.bandHeight, end = MeeshySpacing.sm))
    }
}

/** Le cadre du média : toute la largeur, la hauteur du rapport donné, bornée par [maxHeight]. */
internal fun Modifier.mediaFrame(aspectRatio: Float, maxHeight: Dp): Modifier = layout { measurable, constraints ->
    val width = if (constraints.hasBoundedWidth) constraints.maxWidth else CardMaxWidth.roundToPx()
    val height = min((width / aspectRatio).roundToInt(), maxHeight.roundToPx())
        .coerceIn(constraints.minHeight, constraints.maxHeight)
    val placeable = measurable.measure(Constraints.fixed(width, height))
    layout(width, height) { placeable.placeRelative(0, 0) }
}

@Composable
private fun relativeDate(iso: String?): String? {
    val strings = rememberRelativeTimeStrings()
    return remember(iso, strings) {
        isoToEpochMillisOrNull(iso)?.let { millis ->
            RelativeTimeFormat.short(millis, System.currentTimeMillis(), ZoneId.systemDefault(), Locale.getDefault(), strings)
        }
    }
}

/** La pastille du genre : sur le média (voile sombre) ou devant le nom quand le contenu n'en a pas. */
@Composable
internal fun KindPill(type: PostType, overMedia: Boolean, modifier: Modifier = Modifier) {
    val tokens = MeeshyTheme.tokens
    val ink = if (overMedia) MeeshyPalette.White else tokens.textSecondary
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs),
        modifier = modifier
            .clip(RoundedCornerShape(MeeshyRadius.pill))
            .background(if (overMedia) Color.Black.copy(alpha = ScrimAlpha) else tokens.controlFill)
            .padding(horizontal = MeeshySpacing.xsPlus, vertical = MeeshySpacing.xxs),
    ) {
        Icon(type.icon(), contentDescription = null, tint = ink, modifier = Modifier.size(PillIconSize))
        Text(stringResource(type.labelRes()), color = ink, fontSize = MeeshyFontSize.caption, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

@Composable
internal fun ScrimPill(label: String, modifier: Modifier) {
    Text(
        label,
        color = MeeshyPalette.White,
        fontSize = MeeshyFontSize.footnote,
        fontWeight = FontWeight.Bold,
        maxLines = 1,
        modifier = modifier
            .clip(RoundedCornerShape(MeeshyRadius.xs))
            .background(Color.Black.copy(alpha = ScrimAlpha))
            .padding(horizontal = MeeshySpacing.xsPlus, vertical = MeeshySpacing.xxs),
    )
}

@Composable
private fun PlayGlyph(modifier: Modifier) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier.size(PlaySize).clip(CircleShape).background(Color.Black.copy(alpha = ScrimAlpha)),
    ) {
        Icon(MeeshyIcons.Play, contentDescription = null, tint = MeeshyPalette.White, modifier = Modifier.size(PlayGlyphSize))
    }
}

/** « {Genre} de {Auteur} » : la tête de la phrase que TalkBack dit. */
@Composable
internal fun authorTitle(card: ContentCard): String = when (card.type) {
    PostType.POST -> stringResource(R.string.content_card_a11y_post_by, card.author.name)
    PostType.REEL -> stringResource(R.string.content_card_a11y_reel_by, card.author.name)
    PostType.STORY -> stringResource(R.string.content_card_a11y_story_by, card.author.name)
    PostType.STATUS -> stringResource(R.string.content_card_a11y_mood_by, card.author.name)
}

/**
 * « {Genre} de {Auteur}. {texte}. {n} vues[, Vu] » — le libellé UNIQUE de la carte ; ♥ et 🔖 se disent sur leurs boutons.
 * Le nombre de vues ne se dit qu'à l'auteur ([showsViews], #24747), comme il ne se montre qu'à lui.
 */
@Composable
private fun spokenLabel(card: ContentCard, language: String?, showsViews: Boolean): String {
    val byAuthor = authorTitle(card)
    val text = listOfNotNull(card.moodEmoji, card.textIn(language).takeIf { it.isNotEmpty() }).joinToString(" ").takeIf { it.isNotEmpty() }
    val counts = listOfNotNull(
        pluralStringResource(R.plurals.content_card_a11y_views, card.stats.views, card.stats.views).takeIf { showsViews },
        stringResource(R.string.content_card_a11y_viewed_by_you).takeIf { card.stats.isViewedByMe == true },
    ).joinToString(", ").takeIf { it.isNotEmpty() }
    return listOfNotNull(byAuthor, text, counts).joinToString(". ")
}

internal fun PostType.icon(): ImageVector = when (this) {
    PostType.POST -> MeeshyIcons.GridViewFilled
    PostType.REEL -> MeeshyIcons.Movie
    PostType.STORY -> MeeshyIcons.Slideshow
    PostType.STATUS -> MeeshyIcons.EmojiFilled
}

internal fun PostType.labelRes(): Int = when (this) {
    PostType.POST -> R.string.content_card_kind_post
    PostType.REEL -> R.string.content_card_kind_reel
    PostType.STORY -> R.string.content_card_kind_story
    PostType.STATUS -> R.string.content_card_kind_mood
}
