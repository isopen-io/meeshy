package me.meeshy.ui.component.contentcard

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.res.stringResource
import me.meeshy.ui.R
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.format.CompactCountFormat
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.format.rememberReaderLocale
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing

/**
 * **La surimpression de la face** (#21165, planche `docs/product/planche-carte-publication-en-conversation.html` § 1,
 * § 3, § 7 ; iOS `ContentLinkCardFaceOverlay`) : deux voiles noirs, l'auteur en haut, les trois compteurs en bas. Le
 * blanc sur le voile est la seule encre de la face, quelle que soit la palette dessous.
 */
internal object FaceLayout {
    /** La bande qui porte du texte et les commandes : 48 dp, la cible tactile d'Android, sous un voile plein. */
    val bandHeight: Dp = 48.dp
    /** Le voile du haut s'efface jusqu'à 92 dp, celui du bas jusqu'à 100 dp. */
    val topVeilHeight: Dp = 92.dp
    val bottomVeilHeight: Dp = 100.dp
    /** Noir à 60 % en haut (5,7:1 au pire), à 64 % en bas (6,7:1) — jamais 50 %, qui tombe à 3,95:1. */
    const val TOP_VEIL_ALPHA: Float = 0.60f
    const val BOTTOM_VEIL_ALPHA: Float = 0.64f
    /**
     * La rangée des compteurs est DISCRÈTE (#22629) : glyphe de 14 dp, liseré de 18 dp, chiffre en légende (10 sp) — la
     * cible tactile, elle, reste [tapTarget].
     */
    val statGlyph: Dp = MeeshyIconSize.sm
    val ringGlyph: Dp = MeeshyIconSize.lg
    val countSize: TextUnit = MeeshyFontSize.caption
    val tapTarget: Dp = 48.dp
    val avatar: Dp = 20.dp
    /** L'impulsion qui lève le doute : 1 → 1,18 → 1 en 180 ms. */
    const val PULSE_SCALE: Float = 1.18f
    const val PULSE_MILLIS: Int = 90
}

private val InkShadow = Shadow(color = Color.Black.copy(alpha = 0.45f), offset = androidx.compose.ui.geometry.Offset(0f, 1f), blurRadius = 2f)

/** Les deux voiles, qui ne prennent aucun toucher et que TalkBack ne voit pas. */
@Composable
internal fun BoxScope.ContentLinkCardVeils() {
    Veil(FaceLayout.TOP_VEIL_ALPHA, FaceLayout.topVeilHeight, fromTop = true, modifier = Modifier.align(Alignment.TopCenter))
    Veil(FaceLayout.BOTTOM_VEIL_ALPHA, FaceLayout.bottomVeilHeight, fromTop = false, modifier = Modifier.align(Alignment.BottomCenter))
}

@Composable
private fun Veil(alpha: Float, height: Dp, fromTop: Boolean, modifier: Modifier) {
    val solid = FaceLayout.bandHeight / height
    val stops = arrayOf(0f to Color.Black.copy(alpha = alpha), solid to Color.Black.copy(alpha = alpha), 1f to Color.Transparent)
    Box(
        modifier
            .fillMaxWidth()
            .height(height)
            .background(if (fromTop) Brush.verticalGradient(colorStops = stops) else Brush.verticalGradient(colorStops = stops, startY = Float.POSITIVE_INFINITY, endY = 0f)),
    )
}

/**
 * Avatar de 20 dp, nom affiché, date relative — qui ouvrent le PROFIL de l'auteur — puis la pastille du type. TalkBack
 * l'entend par l'action « Voir le profil » de la carte : la bande n'est pas un arrêt de plus.
 */
@Composable
internal fun ContentLinkCardAuthorBand(card: ContentCard, date: String?, onOpenProfile: () -> Unit, modifier: Modifier = Modifier) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = modifier
            .fillMaxWidth()
            .height(FaceLayout.bandHeight)
            .padding(horizontal = MeeshySpacing.smPlus)
            .clearAndSetSemantics {},
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus),
            modifier = Modifier
                .weight(1f, fill = false)
                .heightIn(min = FaceLayout.tapTarget)
                .testTag(AuthorTag)
                .clickable(onClick = onOpenProfile),
        ) {
            MeeshyAvatar(name = card.author.name, size = FaceLayout.avatar, imageUrl = card.author.avatarUrl)
            Text(
                card.author.name,
                style = TextStyle(shadow = InkShadow),
                color = MeeshyPalette.White,
                fontSize = MeeshyFontSize.subhead,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
            )
            date?.let { Text("· $it", style = TextStyle(shadow = InkShadow), color = MeeshyPalette.White, fontSize = MeeshyFontSize.small, maxLines = 1) }
        }
        Spacer(Modifier.weight(0.01f))
        KindPill(card.type, overMedia = true)
    }
}

/**
 * 👁 vues · ♥ j'aime · Envoyer · 🔖 favori (#21338, iOS #21306) — 👁 absent ([views] nul) quand le lecteur n'est pas
 * l'auteur (#24747), chacun dans une cible de 48 × 48 ; Envoyer, juste avant
 * le favori, ouvre la vue d'envoi Meeshy — d'où l'on partage aussi hors de Meeshy, enregistre et copie. Mon état se lit au LISERÉ [ring] (l'accent de la
 * conversation assombri à 3:1, `AccentOnMedia`) autour du glyphe blanc : il change la forme du glyphe, pas seulement sa
 * couleur, et le chiffre ne prend aucune couleur. Plus de compteur de commentaires (décision du porteur).
 */
@Composable
internal fun ContentLinkCardStatsBand(
    views: Int?,
    isViewed: Boolean,
    engagement: ContentLinkCardEngagement,
    ring: Color,
    likeLabel: String,
    favoriteLabel: String,
    sendLabel: String,
    onOpenViewers: (() -> Unit)?,
    onToggleLike: () -> Unit,
    onSend: () -> Unit,
    onToggleBookmark: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = modifier.fillMaxWidth().height(FaceLayout.bandHeight).padding(horizontal = MeeshySpacing.xxs),
    ) {
        if (views != null) {
            val viewsFigure = Modifier.sizeIn(minWidth = FaceLayout.tapTarget, minHeight = FaceLayout.tapTarget).testTag(ViewsTag)
            Box(
                contentAlignment = Alignment.Center,
                modifier = if (onOpenViewers != null) viewsFigure.clearAndSetSemantics {}.clickable(onClick = onOpenViewers) else viewsFigure.clearAndSetSemantics {},
            ) {
                StatFigure(MeeshyIcons.Eye, views, isOn = isViewed, ring = ring, scale = 1f, tag = "views")
            }
        }
        ToggleStat(MeeshyIcons.HeartFilled, engagement.likes, engagement.isLiked, ring, likeLabel, LikeTag, onToggleLike)
        Spacer(Modifier.weight(1f))
        SendButton(sendLabel, onSend)
        ToggleStat(MeeshyIcons.BookmarkFilled, engagement.bookmarks, engagement.isBookmarked, ring, favoriteLabel, BookmarkTag, onToggleBookmark)
    }
}

/** « Transférer » sur la face (#25759) : la flèche du transfert d'un message, blanche, sans chiffre. */
@Composable
private fun SendButton(label: String, onSend: () -> Unit) {
    val haptics = rememberMeeshyHaptics()
    val send: () -> Unit = {
        haptics.light()
        onSend()
    }
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .sizeIn(minWidth = FaceLayout.tapTarget, minHeight = FaceLayout.tapTarget)
            .testTag(SendTag)
            .clearAndSetSemantics {
                contentDescription = label
                role = Role.Button
                onClick { send(); true }
            }
            .clickable(onClick = send),
    ) {
        Icon(MeeshyIcons.ForwardMessage, contentDescription = null, tint = MeeshyPalette.White, modifier = Modifier.size(FaceLayout.statGlyph))
    }
}

/** Une commande à bascule de la face : son glyphe, son chiffre, son état dit à TalkBack (« J'aime », « 56 », activé). */
@Composable
private fun ToggleStat(icon: ImageVector, count: Int, isOn: Boolean, ring: Color, label: String, tag: String, onToggle: () -> Unit) {
    val haptics = rememberMeeshyHaptics()
    val reduceMotion = LocalReduceMotion.current
    val scope = rememberCoroutineScope()
    val pulse = remember { Animatable(1f) }
    val locale = rememberReaderLocale()
    val figure = CompactCountFormat.text(count, locale)
    val state = stringResource(if (isOn) R.string.a11y_kit_toggle_on else R.string.a11y_kit_toggle_off)
    val toggle: () -> Unit = {
        haptics.light()
        if (!reduceMotion) {
            scope.launch {
                pulse.animateTo(FaceLayout.PULSE_SCALE, tween(FaceLayout.PULSE_MILLIS))
                pulse.animateTo(1f, tween(FaceLayout.PULSE_MILLIS))
            }
        }
        onToggle()
    }
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .sizeIn(minWidth = FaceLayout.tapTarget, minHeight = FaceLayout.tapTarget)
            .testTag(tag)
            .clearAndSetSemantics {
                contentDescription = label
                stateDescription = "$figure, $state"
                toggleableState = ToggleableState(isOn)
                role = Role.Switch
                onClick { toggle(); true }
            }
            .clickable(onClick = toggle),
    ) {
        StatFigure(icon, count, isOn, ring, pulse.value, tag)
    }
}

/** Le glyphe blanc — cerné d'un liseré d'accent et d'un halo noir quand l'état est le mien — suivi de son chiffre abrégé. */
@Composable
private fun StatFigure(icon: ImageVector, count: Int, isOn: Boolean, ring: Color, scale: Float, tag: String) {
    val locale = rememberReaderLocale()
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs)) {
        Box(contentAlignment = Alignment.Center, modifier = Modifier.size(FaceLayout.ringGlyph).graphicsLayer { scaleX = scale; scaleY = scale }) {
            if (isOn) {
                Icon(icon, contentDescription = null, tint = Color.Black.copy(alpha = 0.8f), modifier = Modifier.size(FaceLayout.ringGlyph + 1.dp))
                Icon(icon, contentDescription = null, tint = ring, modifier = Modifier.size(FaceLayout.ringGlyph).testTag("$tag-ring"))
            }
            Icon(icon, contentDescription = null, tint = MeeshyPalette.White, modifier = Modifier.size(FaceLayout.statGlyph))
        }
        Text(
            CompactCountFormat.text(count, locale),
            style = TextStyle(shadow = InkShadow),
            color = MeeshyPalette.White,
            fontSize = FaceLayout.countSize,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
        )
    }
}

internal const val AuthorTag = "content-link-card-author"
internal const val ViewsTag = "content-link-card-views"
internal const val LikeTag = "content-link-card-like"
internal const val BookmarkTag = "content-link-card-bookmark"
internal const val SendTag = "content-link-card-send"

