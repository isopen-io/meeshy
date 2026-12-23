package me.meeshy.ui.component.bubble

import me.meeshy.ui.motion.QuietAnimatedContent
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.DeliveryGlyph
import me.meeshy.sdk.model.DeliveryGlyphLabel
import me.meeshy.sdk.model.DeliveryGlyphShape
import me.meeshy.sdk.model.DeliveryGlyphState
import me.meeshy.sdk.model.DeliveryGlyphTone
import me.meeshy.sdk.model.DeliveryGlyphs
import me.meeshy.sdk.model.ReadShade
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.motion.meeshySpec
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * La coche d'un message envoyé (iOS `BubbleDeliveryCheck`), version statut de bulle : horloge en cours
 * d'envoi (orange si lent), sablier orange hors ligne, ✓ / ✓✓ dans la couleur méta, ✓✓ lu en indigo
 * 600 (clair) / 400 (sombre), échec en rouge.
 */
@Composable
internal fun DeliveryStatusIcon(
    status: DeliveryStatus,
    metaColor: Color,
    isSlow: Boolean,
    readTintOverride: Color? = null,
) {
    val state = when (status) {
        DeliveryStatus.Pending -> if (isSlow) DeliveryGlyphState.Slow else DeliveryGlyphState.Sending
        DeliveryStatus.QueuedOffline -> DeliveryGlyphState.Sending
        DeliveryStatus.Sent -> DeliveryGlyphState.Sent
        DeliveryStatus.Delivered -> DeliveryGlyphState.Delivered
        DeliveryStatus.Read -> DeliveryGlyphState.Read
        DeliveryStatus.Failed -> DeliveryGlyphState.Failed
    }
    DeliveryGlyphIcon(
        glyph = DeliveryGlyphs.resolve(state, isOffline = status == DeliveryStatus.QueuedOffline),
        metaColor = metaColor,
        readTint = readTintOverride ?: defaultReadTint(),
    )
}

@Composable
internal fun defaultReadTint(onOverlay: Boolean = false): Color =
    when (DeliveryGlyphs.readShade(isDark = MeeshyTheme.isDark, onOverlay = onOverlay)) {
        ReadShade.Indigo400 -> MeeshyPalette.Indigo400
        ReadShade.Indigo600 -> MeeshyPalette.Indigo600
    }

/** Rend un [DeliveryGlyph] résolu par la loi ; une forme absente ne rend rien. */
@Composable
internal fun DeliveryGlyphIcon(glyph: DeliveryGlyph, metaColor: Color, readTint: Color, onFill: Boolean = false) {
    val onBadge = DeliveryGlyphs.showsReadBadge(glyph, onFill)
    val tint = when (glyph.tone) {
        DeliveryGlyphTone.Meta -> metaColor
        DeliveryGlyphTone.MetaFaded -> metaColor.copy(alpha = metaColor.alpha * DeliveryGlyphs.CLOCK_OPACITY)
        DeliveryGlyphTone.Warning -> MeeshyPalette.Warning
        DeliveryGlyphTone.Read -> if (onBadge) MeeshyPalette.Indigo600 else readTint
        DeliveryGlyphTone.Error -> MeeshyPalette.Error
    }
    if (glyph.shape == DeliveryGlyphShape.None) return
    val reduce = LocalReduceMotion.current
    val animatedTint by animateColorAsState(tint, meeshySpec(reduce, MeeshyMotion.springFast()), label = "deliveryTint")
    val description = glyph.label?.let { stringResource(deliveryLabelRes(it)) }
    // Un seul nœud TalkBack porte le statut : la forme qui sort pendant le rebond reste muette.
    // #22542 — la transition ne se compose que pendant que la coche change : au repos, chaque pied de bulle la payait.
    QuietAnimatedContent(
        targetState = glyph.shape,
        modifier = Modifier
            .clearAndSetSemantics { description?.let { contentDescription = it } }
            .then(if (onBadge) ReadBadgeModifier else Modifier),
        transitionSpec = { meeshyContentTransform(reduce, meeshyPopIn(reduce) togetherWith meeshyPopOut(reduce)) },
        label = "deliveryGlyph",
    ) { shape ->
        val (icon, size) = when (shape) {
            DeliveryGlyphShape.None -> return@QuietAnimatedContent
            DeliveryGlyphShape.Clock -> MeeshyIcons.ScheduleFilled to 12.dp
            DeliveryGlyphShape.Hourglass -> MeeshyIcons.Hourglass to 12.dp
            DeliveryGlyphShape.Check -> MeeshyIcons.Done to 13.dp
            DeliveryGlyphShape.DoubleCheck ->
                MeeshyIcons.DoneAll to if (glyph.tone == DeliveryGlyphTone.Read) 15.dp else 14.dp
            DeliveryGlyphShape.ErrorCircle -> MeeshyIcons.ErrorFilled to 12.dp
        }
        Icon(imageVector = icon, contentDescription = null, tint = animatedTint, modifier = Modifier.size(size))
    }
}

/** La pastille claire de la coche « lu » sur un aplat (#10794). */
private val ReadBadgeModifier = Modifier
    .background(Color.White, RoundedCornerShape(MeeshyRadius.pill))
    .padding(horizontal = MeeshySpacing.xs, vertical = 1.dp)

internal fun deliveryLabelRes(label: DeliveryGlyphLabel): Int = when (label) {
    DeliveryGlyphLabel.OfflinePending -> R.string.bubble_footer_offline_pending
    DeliveryGlyphLabel.Sending -> R.string.bubble_status_pending
    DeliveryGlyphLabel.Slow -> R.string.bubble_footer_slow
    DeliveryGlyphLabel.Sent -> R.string.bubble_status_sent
    DeliveryGlyphLabel.Delivered -> R.string.bubble_status_delivered
    DeliveryGlyphLabel.Read -> R.string.bubble_status_read
    DeliveryGlyphLabel.Failed -> R.string.bubble_status_failed
}
