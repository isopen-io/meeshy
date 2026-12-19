package me.meeshy.ui.component.contentcard

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.link.LinkPreviewParser
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.CaptionContentCardPhase
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentTextLink
import me.meeshy.sdk.model.media.DecodeBudget
import me.meeshy.sdk.model.text.LinkDisplay
import me.meeshy.sdk.util.resolveMediaUrl
import me.meeshy.ui.R
import me.meeshy.ui.component.LocalMediaBaseUrl
import me.meeshy.ui.component.MeeshySkeletonBox
import me.meeshy.ui.component.fullscreen.fullscreenTappable
import me.meeshy.ui.component.media.MeeshyAsyncImage
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

private val CompactMaxWidth = 320.dp
private val CompactHeight = CaptionContentCardPhase.HEIGHT_DP.dp
private val ThumbnailSize = CaptionContentCardPhase.THUMBNAIL_DP.dp
private val GlyphSize = 18.dp
private val SkeletonHeadWidth = 120.dp
private val SkeletonLineWidth = 80.dp
private val SkeletonLineHeight = 10.dp
private const val SecondaryInkAlpha = 0.8f
private const val ThumbnailFillAlpha = 0.14f

internal const val CAPTION_CONTENT_CARD_TAG = "caption-content-card"

/**
 * La légende qui porte une carte de contenu (#19363) : [ownerPostId], la story ou le réel qui la porte — sa propre
 * carte ne se montre jamais ; [linkSource], la légende d'ORIGINE quand la légende lue est une traduction (une adresse ne
 * se traduit pas, la traduction a pu l'abîmer).
 */
@Immutable
public data class CaptionContentCardScope(val ownerPostId: String?, val linkSource: String? = null)

/**
 * Le lien de contenu de la légende, élu une fois par texte — seulement quand l'application monte les cartes : sans
 * hôte, rien n'est élu et l'adresse reste dans le texte.
 */
@Composable
internal fun rememberCaptionContentLink(caption: String, scope: CaptionContentCardScope?): ContentTextLink? {
    val hosted = LocalContentLinkCards.current != null
    return remember(caption, scope, hosted) {
        scope?.takeIf { hosted }?.let { owner ->
            val urls = listOfNotNull(owner.linkSource, caption).flatMap(LinkPreviewParser::urls)
            ContentTextLink.first(urls, excludedPostId = owner.ownerPostId)
        }
    }
}

/**
 * **La carte compacte d'un lien de contenu, sous la légende d'une story ou d'un réel** (#19363, décision porteur #21305 :
 * la carte remplace le lien, y compris dans une story). Les mêmes données et le même cache que la carte de la bulle
 * ([ContentLinkCards] : la mémoire d'abord, revalidée en silence) ; la forme est la variante compacte (vignette 40,
 * genre et auteur, une ligne) parce que la carte pleine cacherait la scène qu'on regarde. Toucher la carte ouvre le FLUX
 * du contenu par le routeur de l'application. Elle ne prend le doigt que dans son cadre : à côté, le lecteur garde son
 * toucher, son appui long et son glissé. Ses états tiennent dans un cadre de hauteur fixe. [trackedLinks] : les liens
 * suivis de la légende — l'adresse qui en a un s'ouvre par lui, pour que le clic compte.
 */
@Composable
internal fun CaptionContentCard(
    link: ContentTextLink,
    cards: ContentLinkCards,
    excludedPostId: String?,
    trackedLinks: Map<String, String>?,
    modifier: Modifier = Modifier,
) {
    key(link.target) {
        val state = contentLinkCardState(link.target, cards)
        val phase = remember(state, excludedPostId) { CaptionContentCardPhase.of(state, excludedPostId) }
        val frame = modifier.compactFrame()
        when (phase) {
            is CaptionContentCardPhase.Card -> CompactCard(phase.card, frame) { cards.open(phase.card, link.openedTarget(trackedLinks)) }
            CaptionContentCardPhase.Loading -> CompactSkeleton(frame)
            is CaptionContentCardPhase.Unavailable -> CompactUnavailable(phase.type, frame)
            CaptionContentCardPhase.Link -> CompactLink(remember(link, trackedLinks) { link.display(trackedLinks) }, frame)
        }
    }
}

private fun Modifier.compactFrame(): Modifier = widthIn(max = CompactMaxWidth)
    .fillMaxWidth()
    .height(CompactHeight)
    .testTag(CAPTION_CONTENT_CARD_TAG)
    .clip(RoundedCornerShape(MeeshyRadius.md))
    .background(MeeshyMediaChromeColors.Scrim)

@Composable
private fun CompactRow(modifier: Modifier, content: @Composable RowScope.() -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        modifier = modifier.padding(horizontal = MeeshySpacing.sm),
        content = content,
    )
}

@Composable
private fun CompactCard(card: ContentCard, frame: Modifier, onOpen: () -> Unit) {
    val hint = stringResource(R.string.content_card_a11y_open)
    val line = listOfNotNull(card.moodEmoji, card.textIn(null).takeIf { it.isNotBlank() }).joinToString(" ")
    val title = authorTitle(card)
    val spoken = listOf(title, line).filter { it.isNotEmpty() }.joinToString(". ")
    val headline = stringResource(card.type.labelRes()) + " · " + card.author.name
    CompactRow(
        frame
            .fullscreenTappable(onClickLabel = hint, onClick = onOpen)
            .clearAndSetSemantics {
                contentDescription = spoken
                role = Role.Button
                onClick(label = hint) { onOpen(); true }
            },
    ) {
        CompactThumbnail(card)
        Column(Modifier.weight(1f)) {
            CompactText(headline, bold = true)
            if (line.isNotEmpty()) CompactText(line, bold = false)
        }
    }
}

@Composable
private fun CompactThumbnail(card: ContentCard) {
    val baseUrl = LocalMediaBaseUrl.current
    val media = card.media
    val url = remember(media?.imageUrl, baseUrl) { media?.imageUrl?.let { resolveMediaUrl(it, baseUrl) } }
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .size(ThumbnailSize)
            .clip(RoundedCornerShape(MeeshyRadius.sm))
            .background(MeeshyPalette.White.copy(alpha = ThumbnailFillAlpha)),
    ) {
        if (url == null) {
            CompactGlyph(card.type.icon())
        } else {
            MeeshyAsyncImage(
                url = url,
                contentDescription = null,
                modifier = Modifier.fillMaxSize(),
                surface = DecodeBudget.Surface.Fitting(ThumbnailSize.value, ThumbnailSize.value),
                thumbHash = media?.thumbHash,
                showsStatusOverlays = false,
            )
        }
    }
}

@Composable
private fun CompactGlyph(icon: ImageVector) {
    Icon(icon, contentDescription = null, tint = MeeshyPalette.White, modifier = Modifier.size(GlyphSize))
}

@Composable
private fun CompactText(text: String, bold: Boolean) {
    Text(
        text,
        color = if (bold) MeeshyPalette.White else MeeshyPalette.White.copy(alpha = SecondaryInkAlpha),
        fontSize = if (bold) MeeshyFontSize.subhead else MeeshyFontSize.footnote,
        fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Normal,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

/** Mémoire vide : la forme du cadre, sans roue (jamais sur une carte déjà connue). */
@Composable
private fun CompactSkeleton(frame: Modifier) {
    val spoken = stringResource(R.string.skeleton_feed_post_loading)
    CompactRow(frame.clearAndSetSemantics { contentDescription = spoken }) {
        MeeshySkeletonBox(Modifier.size(ThumbnailSize))
        Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
            MeeshySkeletonBox(Modifier.width(SkeletonHeadWidth).height(SkeletonLineHeight))
            MeeshySkeletonBox(Modifier.width(SkeletonLineWidth).height(SkeletonLineHeight))
        }
    }
}

/** Le contenu n'est plus servi au lecteur : une ligne atténuée, sans porte, qui ne répète jamais le lien. */
@Composable
private fun CompactUnavailable(type: PostType?, frame: Modifier) {
    val message = stringResource(R.string.content_failure_unavailable_title)
    CompactRow(frame.clearAndSetSemantics { contentDescription = message }) {
        CompactGlyph(type?.icon() ?: MeeshyIcons.Block)
        Text(
            message,
            color = MeeshyPalette.White.copy(alpha = SecondaryInkAlpha),
            fontSize = MeeshyFontSize.subhead,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * L'adresse que la carte ne remplace pas : lue et ouverte comme le texte l'aurait fait ([LinkDisplay] — une adresse
 * suivie se lit `m+<jeton>` et s'ouvre par son lien suivi, qui compte le clic).
 */
@Composable
private fun CompactLink(link: LinkDisplay, frame: Modifier) {
    val uris = LocalUriHandler.current
    CompactRow(frame.fullscreenTappable(onClickLabel = stringResource(R.string.content_card_a11y_open)) { uris.openUri(link.url) }) {
        CompactGlyph(MeeshyIcons.Link)
        Text(
            link.text,
            color = MeeshyPalette.White,
            fontSize = MeeshyFontSize.subhead,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
    }
}
