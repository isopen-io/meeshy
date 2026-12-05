package me.meeshy.app.chat

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Link
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import me.meeshy.feature.chat.R
import me.meeshy.sdk.link.LinkMetadata
import me.meeshy.sdk.link.LinkPreviewParser
import me.meeshy.sdk.link.LinkPreviewState
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.motion.pressable
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyThemeTokens
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Renders a message's link preview below its bubble — the thin, coverage-exempt Compose glue
 * over the pure [LinkPreviewState] machine (`:sdk-core`). Every decision (is there a link, which
 * URL, which arm) lives in the state machine; this composable only paints one exhaustive arm and
 * forwards the tap.
 *
 * Today the wiring resolves to [LinkPreviewState.BareLink] (the graceful "raw link" fallback iOS
 * shows when OpenGraph is absent) so a link message immediately gains an accent, tappable chip.
 * The [LinkPreviewState.Loading] / [LinkPreviewState.Card] arms are the rich-OpenGraph path a
 * follow-up slice lights up by swapping the fetch outcome — the view is already their renderer.
 */
@Composable
internal fun LinkPreviewCard(
    state: LinkPreviewState,
    isOutgoing: Boolean,
    accentColor: Color,
    onOpenUrl: (String) -> Unit,
    modifier: Modifier = Modifier,
    inBubble: Boolean = false,
    ink: Color? = null,
) {
    if (state is LinkPreviewState.None) return

    Box(
        // Dans la bulle (iOS `BubbleLinkEmbed`), la carte suit le texte à 4 dp sans gouttière.
        modifier = if (inBubble) {
            modifier.padding(top = MeeshySpacing.xs)
        } else {
            modifier
                .fillMaxWidth()
                .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xs)
        },
        contentAlignment = if (isOutgoing) Alignment.CenterEnd else Alignment.CenterStart,
    ) {
        val reduce = LocalReduceMotion.current
        AnimatedContent(
            targetState = state,
            contentKey = { it::class },
            contentAlignment = if (isOutgoing) Alignment.CenterEnd else Alignment.CenterStart,
            transitionSpec = {
                meeshyContentTransform(
                    reduce,
                    fadeIn(MeeshyMotion.springDefault()) togetherWith fadeOut(MeeshyMotion.springDefault()),
                ).using(SizeTransform(clip = false) { _, _ -> MeeshyMotion.springDefault() })
            },
            label = "link-preview",
        ) { shown ->
            when (shown) {
                is LinkPreviewState.None -> Unit
                is LinkPreviewState.Loading -> LinkChip(
                    accentColor = accentColor,
                    host = LinkPreviewParser.hostOf(shown.url) ?: shown.url,
                    subtitle = shown.url,
                    dim = true,
                    ink = ink,
                    onClick = { onOpenUrl(shown.url) },
                )
                is LinkPreviewState.BareLink -> LinkChip(
                    accentColor = accentColor,
                    host = LinkPreviewParser.hostOf(shown.url) ?: shown.url,
                    subtitle = shown.url,
                    dim = false,
                    ink = ink,
                    onClick = { onOpenUrl(shown.url) },
                )
                is LinkPreviewState.Card -> RichLinkCard(
                    metadata = shown.metadata,
                    accentColor = accentColor,
                    ink = ink,
                    onClick = { onOpenUrl(shown.metadata.id) },
                )
            }
        }
    }
}

@Composable
private fun LinkChip(
    accentColor: Color,
    host: String,
    subtitle: String,
    dim: Boolean,
    ink: Color?,
    onClick: () -> Unit,
) {
    val tokens = MeeshyTheme.tokens
    val alpha = if (dim) 0.5f else 1f
    val openLabel = stringResource(R.string.chat_link_open)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
        modifier = Modifier
            .widthIn(max = 280.dp)
            .pressable()
            .clip(RoundedCornerShape(MeeshyRadius.md))
            .background(accentColor.copy(alpha = 0.10f * alpha))
            .clickable(onClickLabel = openLabel, onClick = onClick)
            .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.sm),
    ) {
        Icon(
            imageVector = Icons.Filled.Link,
            contentDescription = null,
            tint = accentColor.copy(alpha = alpha),
            modifier = Modifier.size(16.dp),
        )
        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = host,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.SemiBold,
                color = accentColor.copy(alpha = alpha),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = subtitle,
                style = MaterialTheme.typography.labelSmall,
                color = ink?.copy(alpha = 0.75f) ?: tokens.textSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/**
 * La carte riche, port d'iOS `LinkPreviewCard.populatedCard` (#21927) : HORIZONTALE — une barre d'accent de 3 dp, le
 * site, le titre et la description, puis la vignette og:image de 72 × 72 à droite —, 64 dp de hauteur au moins, rayon
 * 10. Sans image web rendable (absente, `data:`), la vignette s'efface et le texte prend la place.
 */
@Composable
private fun RichLinkCard(
    metadata: LinkMetadata,
    accentColor: Color,
    ink: Color?,
    onClick: () -> Unit,
) {
    val tokens = MeeshyTheme.tokens
    val openLabel = stringResource(R.string.chat_link_open)
    Row(
        modifier = Modifier
            .testTag(LinkCardTag)
            .widthIn(max = 280.dp)
            .heightIn(min = LinkCardMinHeight)
            .height(IntrinsicSize.Min)
            .pressable()
            .clip(RoundedCornerShape(MeeshyRadius.sm))
            .background(accentColor.copy(alpha = 0.10f))
            .clickable(onClickLabel = openLabel, onClick = onClick),
    ) {
        Box(
            Modifier
                .width(LinkAccentBarWidth)
                .fillMaxHeight()
                .clip(RoundedCornerShape(2.dp))
                .background(accentColor),
        )
        RichLinkBody(
            metadata = metadata,
            accentColor = accentColor,
            tokens = tokens,
            ink = ink,
            modifier = Modifier.weight(1f),
        )
        metadata.renderableImageUrl?.let { imageUrl ->
            AsyncImage(
                model = imageUrl,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .testTag(LinkThumbnailTag)
                    .size(LinkThumbnailSide)
                    .background(accentColor.copy(alpha = 0.08f)),
            )
        }
    }
}

private val LinkCardMinHeight = 64.dp
private val LinkAccentBarWidth = 3.dp
private val LinkThumbnailSide = 72.dp

@Composable
private fun RichLinkBody(
    metadata: LinkMetadata,
    accentColor: Color,
    tokens: MeeshyThemeTokens,
    ink: Color?,
    modifier: Modifier = Modifier,
) {
    Column(
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
        modifier = modifier.padding(horizontal = MeeshySpacing.smPlus, vertical = MeeshySpacing.sm),
    ) {
        (metadata.siteName ?: metadata.host)?.let { site ->
            Text(
                text = site.uppercase(),
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.SemiBold,
                color = accentColor,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        metadata.title?.let { title ->
            Text(
                text = title,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.SemiBold,
                color = ink ?: tokens.textPrimary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        metadata.description?.let { description ->
            Text(
                text = description,
                style = MaterialTheme.typography.bodySmall,
                color = ink?.copy(alpha = 0.75f) ?: tokens.textSecondary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

internal const val LinkCardTag = "link-preview-card"
internal const val LinkThumbnailTag = "link-preview-thumbnail"
