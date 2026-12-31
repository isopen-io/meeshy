package me.meeshy.ui.component.contentcard

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardPage
import me.meeshy.sdk.model.contentcard.ContentCardStats
import me.meeshy.sdk.model.format.CompactCountFormat
import me.meeshy.sdk.model.scene.SceneContentCard
import me.meeshy.sdk.model.scene.SceneContentFace
import me.meeshy.sdk.model.scene.SceneContentReach
import me.meeshy.sdk.model.scene.SceneContentRef
import me.meeshy.ui.R
import me.meeshy.ui.format.rememberReaderLocale
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.story.canvas.LocalSceneContentNested
import me.meeshy.ui.theme.MeeshyPalette

internal const val SceneContentCardTag: String = "scene-content-card"

private const val PORTRAIT_RATIO = 16f / 9f
private const val KIND_VERTICAL_INSET = 10f
private const val ICON_GAP = 10f
private const val COUNT_SPACING = 32f
private const val SCRIM_HEIGHT = 48f
private const val MARK_SHARE = 0.3f
private const val MARK_ALPHA = 0.85f
private const val KIND_ALPHA = 0.55f
private const val SCRIM_ALPHA = 0.7f
private const val COUNT_ALPHA = 0.72f
private const val NEUTRAL_LINE = "meeshy.me"

/**
 * **La carte d'une publication posée sur une scène (#26806)** : la couverture qui porte la sorte et l'auteur, la description
 * en deux lignes, puis vues · j'aime · commentaires. Aucun bouton : la carte n'a qu'un geste, ouvrir la publication, et c'est
 * l'hôte qui le pose.
 *
 * Tout se mesure en points de la scène de 1080 ([SceneContentCard]), projetés par le côté du sticker : la carte garde les
 * mêmes lignes à toutes les tailles, quels que soient la taille de police de l'appareil et l'état de la carte. Décorative
 * pour TalkBack : l'hôte la dit en une phrase ([sceneContentLabel]).
 */
@Composable
internal fun SceneContentCardArt(ref: SceneContentRef, face: SceneContentFace, side: Dp, modifier: Modifier = Modifier) {
    val unit = side / SceneContentCard.DESIGN_SIDE.toFloat()
    Column(
        modifier
            .size(unit * SceneContentCard.WIDTH.toFloat(), unit * SceneContentCard.HEIGHT.toFloat())
            .clip(RoundedCornerShape(unit * SceneContentCard.CORNER_RADIUS.toFloat()))
            .background(MeeshyPalette.Indigo50)
            .testTag(SceneContentCardTag)
            .clearAndSetSemantics {},
    ) {
        CardCover(ref, face, unit)
        CardDescription(face, unit)
        if (face is SceneContentFace.Ready) CardCounts(face.card.stats, unit)
    }
}

/** Ce que TalkBack dit de la carte : la sorte et l'auteur, la description, les compteurs. */
@Composable
public fun sceneContentLabel(ref: SceneContentRef, face: SceneContentFace): String = when (face) {
    SceneContentFace.Neutral -> stringResource(ref.type.labelRes())
    SceneContentFace.Unavailable -> stringResource(R.string.content_failure_unavailable_title)
    is SceneContentFace.Ready -> {
        val stats = face.card.stats
        val counts = listOf(
            pluralStringResource(R.plurals.content_card_a11y_views, stats.views, stats.views),
            pluralStringResource(R.plurals.content_card_a11y_likes, stats.likes, stats.likes),
            pluralStringResource(R.plurals.content_card_a11y_comments, stats.comments, stats.comments),
        ).joinToString(", ")
        listOf(authorTitle(face.card), SceneContentReach.description(face.card), counts).filter { it.isNotEmpty() }.joinToString(". ")
    }
}

@Composable
private fun CardCover(ref: SceneContentRef, face: SceneContentFace, unit: Dp) {
    val card = (face as? SceneContentFace.Ready)?.card
    Box(Modifier.fillMaxWidth().height(unit * SceneContentCard.COVER_HEIGHT.toFloat()).clipToBounds()) {
        when {
            card != null -> CoverPicture(card, unit)
            face == SceneContentFace.Unavailable -> CoverMark(MeeshyIcons.EyeOffFilled, unit)
            else -> CoverMark(ref.type.icon(), unit)
        }
        CardKind(card?.type ?: ref.type, unit, Modifier.align(Alignment.TopStart))
        card?.author?.name?.takeIf { it.isNotBlank() }?.let { CardAuthor(it, unit, Modifier.align(Alignment.BottomStart)) }
    }
}

/** L'image du premier média, la première scène arrêtée au cadre de la carte, ou le fond que la carte de contenu donne à un texte. */
@Composable
private fun BoxScope.CoverPicture(card: ContentCard, unit: Dp) {
    val width = unit * SceneContentCard.WIDTH.toFloat()
    when (val page = remember(card) { SceneContentReach.cover(card) }) {
        is ContentCardPage.Media -> MediaThumbnail(page.media)
        is ContentCardPage.Scene -> CompositionLocalProvider(LocalSceneContentNested provides true) {
            ScenePicture(card, page.index, Modifier.align(Alignment.Center).requiredSize(width, width * PORTRAIT_RATIO))
        }
        null -> ContentLinkCardImagerFace(card.imagerSeed, text = null, emoji = null, height = unit * SceneContentCard.COVER_HEIGHT.toFloat())
    }
}

@Composable
private fun CoverMark(icon: ImageVector, unit: Dp) {
    Box(
        Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(MeeshyPalette.Indigo500, MeeshyPalette.Indigo900))),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            icon,
            contentDescription = null,
            tint = Color.White.copy(alpha = MARK_ALPHA),
            modifier = Modifier.size(unit * (SceneContentCard.COVER_HEIGHT.toFloat() * MARK_SHARE)),
        )
    }
}

@Composable
private fun CardKind(type: PostType, unit: Dp, modifier: Modifier) {
    val size = SceneContentCard.COUNT_FONT_SIZE.toFloat()
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(unit * ICON_GAP),
        modifier = modifier
            .padding(unit * SceneContentCard.PADDING.toFloat())
            .background(Color.Black.copy(alpha = KIND_ALPHA), RoundedCornerShape(percent = 50))
            .padding(horizontal = unit * size, vertical = unit * KIND_VERTICAL_INSET),
    ) {
        Icon(type.icon(), contentDescription = null, tint = Color.White, modifier = Modifier.size(unit * size))
        CardText(stringResource(type.labelRes()), Color.White, unit, size, SceneContentCard.COUNT_LINE_HEIGHT.toFloat(), FontWeight.Bold)
    }
}

@Composable
private fun CardAuthor(name: String, unit: Dp, modifier: Modifier) {
    val inset = unit * SceneContentCard.PADDING.toFloat()
    Box(
        modifier
            .fillMaxWidth()
            .background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = SCRIM_ALPHA))))
            .padding(start = inset, end = inset, top = unit * SCRIM_HEIGHT, bottom = inset),
    ) {
        CardText(name, Color.White, unit, SceneContentCard.DESCRIPTION_FONT_SIZE.toFloat(), SceneContentCard.DESCRIPTION_LINE_HEIGHT.toFloat(), FontWeight.Bold)
    }
}

/** Une carte indisponible le DIT ; une carte qui charge nomme sa source. Deux lignes réservées, remplies ou non. */
@Composable
private fun CardDescription(face: SceneContentFace, unit: Dp) {
    val line = SceneContentCard.DESCRIPTION_LINE_HEIGHT.toFloat()
    val inset = unit * SceneContentCard.PADDING.toFloat()
    val text = when (face) {
        SceneContentFace.Neutral -> NEUTRAL_LINE
        SceneContentFace.Unavailable -> stringResource(R.string.content_failure_unavailable_title)
        is SceneContentFace.Ready -> SceneContentReach.description(face.card)
    }
    Box(Modifier.fillMaxWidth().padding(start = inset, end = inset, top = inset).height(unit * (line * SceneContentCard.DESCRIPTION_LINES))) {
        CardText(text, MeeshyPalette.Indigo900, unit, SceneContentCard.DESCRIPTION_FONT_SIZE.toFloat(), line, FontWeight.Medium, SceneContentCard.DESCRIPTION_LINES)
    }
}

/** Les trois compteurs, montrés à tout le monde : une carte posée est une citation, pas la publication. */
@Composable
private fun CardCounts(stats: ContentCardStats, unit: Dp) {
    val inset = unit * SceneContentCard.PADDING.toFloat()
    val line = SceneContentCard.COUNT_LINE_HEIGHT.toFloat()
    val ink = MeeshyPalette.Indigo900.copy(alpha = COUNT_ALPHA)
    val locale = rememberReaderLocale()
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(unit * COUNT_SPACING),
        modifier = Modifier.padding(start = inset, end = inset, top = unit * SceneContentCard.ROW_GAP.toFloat()).height(unit * line),
    ) {
        listOf(MeeshyIcons.Eye to stats.views, MeeshyIcons.HeartFilled to stats.likes, MeeshyIcons.ChatBubble to stats.comments).forEach { (icon, count) ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(unit * ICON_GAP)) {
                Icon(icon, contentDescription = null, tint = ink, modifier = Modifier.size(unit * SceneContentCard.COUNT_FONT_SIZE.toFloat()))
                CardText(CompactCountFormat.text(count, locale), ink, unit, SceneContentCard.COUNT_FONT_SIZE.toFloat(), line, FontWeight.SemiBold)
            }
        }
    }
}

/** Un texte mesuré en points de scène : il suit la carte, jamais la taille de police de l'appareil. */
@Composable
private fun CardText(text: String, color: Color, unit: Dp, size: Float, line: Float, weight: FontWeight, maxLines: Int = 1) {
    val style = with(LocalDensity.current) {
        TextStyle(fontSize = (unit * size).toSp(), lineHeight = (unit * line).toSp(), fontWeight = weight, letterSpacing = 0.sp)
    }
    Text(text, color = color, style = style, maxLines = maxLines, overflow = TextOverflow.Ellipsis)
}
