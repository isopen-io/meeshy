package me.meeshy.app.calls

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.feature.calls.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.chrome.MeeshyGlassSurface
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Cibles de la bannière : le plancher de 48 dp d'Android, au-dessus des 44 pt d'iOS. */
internal val CALL_BANNER_TARGET = 48.dp
private val CALL_BANNER_UP_LIMIT = 140.dp
private val CALL_BANNER_DOWN_LIMIT = 56.dp
private const val CALL_BANNER_DOWN_RESISTANCE = 0.35f

/**
 * **La grande bannière d'un appel entrant au premier plan** (#23185, iOS `CallInAppBannerView`) : un verre qui porte
 * l'appelant, son média et deux contrôles ronds de 48 dp, refuser et répondre. L'écran d'en dessous reste utilisable.
 * Sa poignée est la seule surface de glissé : tirée vers le bas de ≥ 200 dp elle [onOpen] (répondre et plein écran),
 * poussée vers le haut elle [onStow] (ranger SANS refuser) ; TalkBack lit la même chose en action « Ranger l'appel ».
 * « Réduire les animations » : elle paraît et part en fondu, sans glisser. Toute décision vit dans [CallInAppBannerRule].
 */
@Composable
internal fun CallInAppBanner(
    visible: Boolean,
    callerName: String,
    peerAvatarUrl: String?,
    isVideo: Boolean,
    onAnswer: () -> Unit,
    onDecline: () -> Unit,
    onStow: () -> Unit,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val reduceMotion = LocalReduceMotion.current
    MeeshyTheme(darkTheme = true) {
        AnimatedVisibility(
            visible = visible,
            modifier = modifier,
            enter = if (reduceMotion) fadeIn() else slideInVertically { -it } + fadeIn(),
            exit = if (reduceMotion) fadeOut() else slideOutVertically { -it } + fadeOut(),
        ) {
            CallInAppBannerCard(callerName, peerAvatarUrl, isVideo, onAnswer, onDecline, onStow, onOpen)
        }
    }
}

@Composable
private fun CallInAppBannerCard(
    callerName: String,
    peerAvatarUrl: String?,
    isVideo: Boolean,
    onAnswer: () -> Unit,
    onDecline: () -> Unit,
    onStow: () -> Unit,
    onOpen: () -> Unit,
) {
    val tokens = MeeshyTheme.tokens
    val density = LocalDensity.current.density
    var travelled by remember { mutableFloatStateOf(0f) }
    val upLimit = CALL_BANNER_UP_LIMIT.value * density
    val downLimit = CALL_BANNER_DOWN_LIMIT.value * density
    val typeLabel = stringResource(if (isVideo) R.string.call_incoming_video else R.string.call_incoming_audio)
    val announcement = stringResource(R.string.call_incoming_a11y, typeLabel, callerName)
    val stowLabel = stringResource(R.string.call_banner_stow)
    val drag = rememberDraggableState { delta -> travelled += delta }
    MeeshyGlassSurface(
        modifier = Modifier
            .padding(horizontal = MeeshySpacing.md)
            .padding(top = MeeshySpacing.sm)
            .fillMaxWidth()
            .graphicsLayer {
                translationY = if (travelled < 0f) maxOf(travelled, -upLimit) else minOf(travelled * CALL_BANNER_DOWN_RESISTANCE, downLimit)
            }
            .semantics {
                contentDescription = announcement
                liveRegion = LiveRegionMode.Assertive
                customActions = listOf(CustomAccessibilityAction(stowLabel) { onStow(); true })
            },
        shape = RoundedCornerShape(MeeshyRadius.xl),
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            BannerGrabber(
                stowLabel = stowLabel,
                hint = stringResource(R.string.call_banner_stow_hint),
                onStow = onStow,
                modifier = Modifier.draggable(
                    state = drag,
                    orientation = Orientation.Vertical,
                    onDragStopped = { velocity ->
                        val toDp = 1f / density
                        val translation = travelled * toDp
                        val outcome = CallInAppBannerRule.dragOutcome(
                            translationDp = translation,
                            predictedTranslationDp = CallInAppBannerRule.predicted(translation, velocity * toDp),
                        )
                        travelled = 0f
                        when (outcome) {
                            CallBannerDrag.Open -> onOpen()
                            CallBannerDrag.Stow -> onStow()
                            CallBannerDrag.Settle -> Unit
                        }
                    },
                ),
            )
            Row(
                modifier = Modifier.padding(start = MeeshySpacing.lg, end = MeeshySpacing.lg, bottom = MeeshySpacing.md),
                horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                MeeshyAvatar(
                    name = callerName,
                    size = 48.dp,
                    containerColor = tokens.warning,
                    imageUrl = peerAvatarUrl,
                    modifier = Modifier.clearAndSetSemantics { },
                )
                Column(modifier = Modifier.weight(1f).clearAndSetSemantics { }) {
                    Text(
                        text = callerName,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = tokens.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = typeLabel,
                        style = MaterialTheme.typography.bodySmall,
                        color = tokens.textSecondary,
                        maxLines = 1,
                    )
                }
                CallInAppBannerRule.shown(isVideo).forEach { control ->
                    when (control) {
                        CallBannerControl.Decline -> BannerDisc(
                            icon = MeeshyIcons.CallEnd,
                            description = stringResource(R.string.call_banner_decline_label),
                            hint = stringResource(R.string.call_incoming_decline_hint),
                            background = tokens.error,
                            onClick = onDecline,
                        )
                        CallBannerControl.Answer -> BannerDisc(
                            icon = if (isVideo) MeeshyIcons.Video else MeeshyIcons.Call,
                            description = stringResource(R.string.call_banner_answer_label),
                            hint = stringResource(R.string.call_incoming_accept_hint),
                            background = tokens.success,
                            onClick = onAnswer,
                        )
                        else -> Unit
                    }
                }
            }
        }
    }
}

@Composable
private fun BannerGrabber(stowLabel: String, hint: String, onStow: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(CALL_BANNER_TARGET)
            .clickable(onClickLabel = hint, role = Role.Button, onClick = onStow)
            .semantics {
                contentDescription = stowLabel
            },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier = Modifier
                .width(36.dp)
                .height(5.dp)
                .clip(CircleShape)
                .background(MeeshyTheme.tokens.textSecondary.copy(alpha = 0.6f)),
        )
    }
}

@Composable
private fun BannerDisc(icon: ImageVector, description: String, hint: String, background: Color, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .size(CALL_BANNER_TARGET)
            .clip(CircleShape)
            .background(background)
            .clickable(onClickLabel = hint, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = description },
        contentAlignment = Alignment.Center,
    ) {
        Icon(imageVector = icon, contentDescription = null, tint = Color.White)
    }
}
