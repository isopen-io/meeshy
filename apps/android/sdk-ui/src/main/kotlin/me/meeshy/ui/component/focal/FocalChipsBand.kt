package me.meeshy.ui.component.focal

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.PointerEventTimeoutCancellationException
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.ReactionAnimationGate
import me.meeshy.sdk.model.reading.focal.FocalFocusChipsLaw
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.ui.R
import me.meeshy.ui.component.bubble.FlatRowMetrics
import me.meeshy.ui.component.bubble.ReactionEntry
import me.meeshy.ui.component.bubble.reactionComet
import me.meeshy.ui.component.kit.TranslationActionMark
import me.meeshy.ui.component.kit.TranslationMarkFace
import me.meeshy.ui.component.kit.translationTakesOwnLine
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Ce que la bande de puces de l'élu montre (iOS `electedStrip`) ; les rappels vivent à côté. */
@Immutable
internal data class FocalChipsBandState(
    /** Le geste de traduction du message ; [TranslationAction.None] n'en pose aucun. */
    val translation: TranslationAction,
    val reactions: List<ReactionEntry>,
    /** La date complète de l'élu (`FocalFocusTimestamp`). */
    val timestampLabel: String,
    /** Le message élu : ce que `ReactionAnimationGate` connaît pour faire trembler une réaction posée à l'instant. */
    val messageId: String = "",
    /** Ce que le geste de traduction donne s'écoute (#26429). */
    val listensToTranslation: Boolean = false,
    /** La langue du message : le drapeau du retour à l'original (#26779). */
    val originalLanguage: String? = null,
)

@Immutable
internal data class FocalChipsBandActions(
    val onTranslationDetail: (() -> Unit)? = null,
    val onShowLanguage: ((String?) -> Unit)? = null,
    val onAddReaction: (() -> Unit)? = null,
    /** Tap sur une réaction : basculer la mienne. */
    val onReactionToggle: ((String) -> Unit)? = null,
    /** Appui long de 0,4 s sur une réaction : qui a réagi. */
    val onReactionWho: (() -> Unit)? = null,
    val onMessageInfo: (() -> Unit)? = null,
)

/**
 * Tap, ou appui long après [FocalFocusChipsLaw.REACTION_LONG_PRESS_MS] (iOS `LongPressGesture(0.4)`) :
 * le seuil est celui de la loi, pas celui du système. Un geste annulé (le doigt glisse) ne fait rien.
 */
internal fun Modifier.focalChipPress(onTap: (() -> Unit)?, onLongPress: (() -> Unit)?): Modifier = composed {
    val tap by rememberUpdatedState(onTap)
    val long by rememberUpdatedState(onLongPress)
    pointerInput(onTap != null, onLongPress != null) {
        awaitEachGesture {
            awaitFirstDown()
            try {
                val up = withTimeout(FocalFocusChipsLaw.REACTION_LONG_PRESS_MS) { waitForUpOrCancellation() }
                if (up != null) {
                    up.consume()
                    tap?.invoke()
                }
            } catch (_: PointerEventTimeoutCancellationException) {
                if (long != null) {
                    long?.invoke()
                    waitForUpOrCancellation()
                } else {
                    waitForUpOrCancellation()?.let { tap?.invoke() }
                }
            }
        }
    }
        .semantics {
            onTap?.let { action -> onClick { action(); true } }
            onLongPress?.let { action -> onLongClick { action(); true } }
        }
}

/** LA puce du focus : capsule opaque, lavis d'accent ; pleine d'accent pour « j'ai réagi ». */
@Composable
internal fun FocusChip(
    accent: Color,
    modifier: Modifier = Modifier,
    filled: Boolean = false,
    height: Dp = ElectedMetrics.chipHeight,
    onClick: (() -> Unit)? = null,
    onLongClick: (() -> Unit)? = null,
    content: @Composable () -> Unit,
) {
    val dark = MeeshyTheme.isDark
    val wash = FocalFocusChipsLaw.fillOpacity(isDark = dark)
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .height(height)
            .widthIn(min = ElectedMetrics.chipMinWidth)
            .clip(CircleShape)
            .background(if (filled) accent else MeeshyTheme.tokens.backgroundSecondary)
            .background(if (filled) Color.Transparent else accent.copy(alpha = wash))
            .let { base -> if (onClick == null && onLongClick == null) base else base.focalChipPress(onClick, onLongClick) }
            .padding(horizontal = MeeshySpacing.xsPlus),
    ) { content() }
}

/**
 * La bande basse de l'élu, dans CET ordre (directive iOS 2026-08-22) : (+) réaction, geste de traduction (l'appui long
 * ouvre la feuille), réactions (pleines si j'ai réagi) ; à droite la date complète et la coche ([status]), qui ouvrent les
 * détails du message. Haptiques : légère au tap, moyenne à l'appui long.
 */
@Composable
internal fun FocalChipsBand(
    state: FocalChipsBandState,
    accent: Color,
    actions: FocalChipsBandActions,
    modifier: Modifier = Modifier,
    status: @Composable () -> Unit = {},
) {
    val dark = MeeshyTheme.isDark
    val metaTint = if (dark) Color.White.copy(alpha = 0.55f) else Color.Black.copy(alpha = 0.55f)
    val haptics = rememberMeeshyHaptics()
    val onShowLanguage = actions.onShowLanguage
    val mark: @Composable () -> Unit = {
        if (state.translation != TranslationAction.None && onShowLanguage != null) {
            TranslationActionMark(
                action = state.translation,
                onToggle = { language -> haptics.light(); onShowLanguage(language) },
                tint = accent,
                onExplore = actions.onTranslationDetail?.let { go -> { haptics.medium(); go() } },
                listens = state.listensToTranslation,
                face = TranslationMarkFace.Flag(state.originalLanguage),
            )
        }
    }
    if (state.translation != TranslationAction.None && onShowLanguage != null && translationTakesOwnLine()) {
        Column(modifier) {
            Box(Modifier.padding(start = ElectedMetrics.chipInset)) { mark() }
            FocalChipsBand(state.copy(translation = TranslationAction.None), accent, actions, status = status)
        }
        return
    }
    Row(modifier = modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            modifier = Modifier.padding(start = ElectedMetrics.chipInset),
        ) {
            val addLabel = stringResource(R.string.focal_focus_add_reaction)
            FocusChip(
                accent = accent,
                onClick = actions.onAddReaction?.let { go -> { haptics.light(); go() } },
                modifier = Modifier.semantics { contentDescription = addLabel },
            ) {
                Icon(MeeshyIcons.AddReaction, contentDescription = null, tint = accent, modifier = Modifier.size(13.dp))
            }
            if (state.translation != TranslationAction.None && onShowLanguage != null) FocusChip(accent = accent) { mark() }
            state.reactions.forEach { reaction -> key(reaction.emoji) {
                FocusChip(
                    accent = accent,
                    filled = reaction.includesMe,
                    onClick = actions.onReactionToggle?.let { toggle -> { haptics.light(); toggle(reaction.emoji) } },
                    onLongClick = actions.onReactionWho?.let { who -> { haptics.medium(); who() } },
                    modifier = Modifier
                        .reactionComet(ReactionAnimationGate.Shared.impact(state.messageId, reaction.emoji))
                        .semantics { contentDescription = "${reaction.emoji} ${reaction.count}" },
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs)) {
                        Text(reaction.emoji, fontSize = 11.sp)
                        if (reaction.count > 1) {
                            Text(
                                "${reaction.count}",
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                                color = if (reaction.includesMe) Color.White else accent,
                            )
                        }
                    }
                }
            } }
        }
        Spacer(Modifier.weight(1f))
        FocusChip(
            accent = accent,
            onClick = actions.onMessageInfo?.let { go -> { haptics.light(); go() } },
            modifier = Modifier.semantics { contentDescription = state.timestampLabel },
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    text = state.timestampLabel,
                    fontSize = FlatRowMetrics.TIME_SIZE_SP.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = metaTint,
                    maxLines = 1,
                )
                status()
            }
        }
    }
}
