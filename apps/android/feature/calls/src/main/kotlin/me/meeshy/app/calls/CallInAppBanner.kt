package me.meeshy.app.calls

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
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
import androidx.compose.foundation.layout.widthIn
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
import me.meeshy.sdk.model.call.IncomingPreAnswer
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Cibles de la bannière : le plancher de 48 dp d'Android, au-dessus des 44 pt d'iOS ; Répondre, plus grand (iOS 52). */
internal val CALL_BANNER_TARGET = 48.dp
private val CALL_BANNER_ANSWER = 52.dp
private val CALL_BANNER_MAX_WIDTH = 560.dp
private val CALL_BANNER_UP_LIMIT = 140.dp
private val CALL_BANNER_DOWN_LIMIT = 56.dp
private const val CALL_BANNER_DOWN_RESISTANCE = 0.35f

/** Ce que la bannière remonte à son hôte. [onMessage] nul : le refus n'a nulle part où écrire, « Message » disparaît. */
internal class CallInAppBannerActions(
    val onAnswer: () -> Unit,
    val onDecline: () -> Unit,
    val onStow: () -> Unit,
    val onOpen: () -> Unit,
    val onToggleMicrophone: () -> Unit,
    val onToggleCamera: () -> Unit,
    val onMessage: (() -> Unit)?,
)

/**
 * **La grande bannière d'un appel entrant au premier plan** (#23185, iOS `CallInAppBannerView`) : un verre qui porte
 * l'appelant, puis la rangée de ses contrôles — micro et caméra (des CHOIX d'avant le décroché, rien ne part au pair),
 * « Message », refuser, répondre — et la poignée en bas. L'écran d'en dessous reste utilisable. Tirée vers le bas de
 * ≥ 200 dp, la carte [CallInAppBannerActions.onOpen] (répondre et plein écran) ; poussée vers le haut, elle
 * [CallInAppBannerActions.onStow] (ranger SANS refuser) ; TalkBack lit la même chose en action « Ranger l'appel ».
 * « Réduire les animations » : elle paraît et part en fondu, sans glisser. Toute décision vit dans [CallInAppBannerRule].
 */
@Composable
internal fun CallInAppBanner(
    visible: Boolean,
    callerName: String,
    peerAvatarUrl: String?,
    isVideo: Boolean,
    choice: IncomingPreAnswer,
    actions: CallInAppBannerActions,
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
            CallInAppBannerCard(callerName, peerAvatarUrl, isVideo, choice, actions)
        }
    }
}

@Composable
private fun CallInAppBannerCard(
    callerName: String,
    peerAvatarUrl: String?,
    isVideo: Boolean,
    choice: IncomingPreAnswer,
    actions: CallInAppBannerActions,
) {
    val density = LocalDensity.current.density
    var travelled by remember { mutableFloatStateOf(0f) }
    val upLimit = CALL_BANNER_UP_LIMIT.value * density
    val downLimit = CALL_BANNER_DOWN_LIMIT.value * density
    val typeLabel = stringResource(if (isVideo) R.string.call_incoming_video else R.string.call_incoming_audio)
    val announcement = stringResource(R.string.call_incoming_a11y, typeLabel, callerName)
    val stowLabel = stringResource(R.string.call_banner_stow)
    val drag = rememberDraggableState { delta -> travelled += delta }
    CallGlassPlate(
        modifier = Modifier
            .padding(horizontal = MeeshySpacing.sm)
            .padding(top = MeeshySpacing.xs)
            .widthIn(max = CALL_BANNER_MAX_WIDTH)
            .fillMaxWidth()
            .graphicsLayer {
                translationY = if (travelled < 0f) maxOf(travelled, -upLimit) else minOf(travelled * CALL_BANNER_DOWN_RESISTANCE, downLimit)
            }
            .draggable(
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
                        CallBannerDrag.Open -> actions.onOpen()
                        CallBannerDrag.Stow -> actions.onStow()
                        CallBannerDrag.Settle -> Unit
                    }
                },
            )
            .semantics {
                contentDescription = announcement
                liveRegion = LiveRegionMode.Assertive
                customActions = listOf(CustomAccessibilityAction(stowLabel) { actions.onStow(); true })
            },
        shape = RoundedCornerShape(MeeshyRadius.xl),
    ) {
        Column(
            modifier = Modifier.padding(start = MeeshySpacing.md, end = MeeshySpacing.md, top = MeeshySpacing.md),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            BannerHeader(callerName, peerAvatarUrl, typeLabel)
            BannerControls(isVideo, choice, actions)
            BannerGrabber(stowLabel = stowLabel, hint = stringResource(R.string.call_banner_stow_hint), onStow = actions.onStow)
        }
    }
}

@Composable
private fun BannerHeader(callerName: String, peerAvatarUrl: String?, typeLabel: String) {
    val tokens = MeeshyTheme.tokens
    Row(
        modifier = Modifier.fillMaxWidth().clearAndSetSemantics { },
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        MeeshyAvatar(name = callerName, size = 48.dp, containerColor = tokens.warning, imageUrl = peerAvatarUrl)
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = callerName,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                color = tokens.textPrimary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Text(text = typeLabel, style = MaterialTheme.typography.bodySmall, color = tokens.textSecondary, maxLines = 1)
        }
    }
}

/** La rangée des contrôles, de gauche à droite comme iOS, chacun dans une part égale de la largeur. */
@Composable
private fun BannerControls(isVideo: Boolean, choice: IncomingPreAnswer, actions: CallInAppBannerActions) {
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        CallInAppBannerRule.shown(isVideo, canReply = actions.onMessage != null).forEach { control ->
            Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.Center) {
                BannerControl(control, isVideo, choice, actions)
            }
        }
    }
}

@Composable
private fun BannerControl(control: CallBannerControl, isVideo: Boolean, choice: IncomingPreAnswer, actions: CallInAppBannerActions) {
    when (control) {
        CallBannerControl.Microphone -> CallPillButton(
            icon = if (choice.microphoneOn) MeeshyIcons.Mic else MeeshyIcons.MicOff,
            kind = if (choice.microphoneOn) CallPillKind.Normal else CallPillKind.Active,
            label = stringResource(if (choice.microphoneOn) R.string.call_control_mute_label else R.string.call_control_unmute_label),
            toggleState = !choice.microphoneOn,
            diameter = CALL_BANNER_TARGET,
            onClick = actions.onToggleMicrophone,
        )
        CallBannerControl.Camera -> CallPillButton(
            icon = if (choice.cameraOn) MeeshyIcons.Video else MeeshyIcons.VideoOff,
            kind = if (choice.cameraOn) CallPillKind.Active else CallPillKind.Normal,
            label = stringResource(if (choice.cameraOn) R.string.call_control_camera_off else R.string.call_control_camera_on),
            toggleState = choice.cameraOn,
            diameter = CALL_BANNER_TARGET,
            onClick = actions.onToggleCamera,
        )
        CallBannerControl.Message -> actions.onMessage?.let { open ->
            CallPillButton(
                icon = MeeshyIcons.MessageFilled,
                kind = CallPillKind.Normal,
                label = stringResource(R.string.call_decline_open_label),
                hint = stringResource(R.string.call_decline_open_hint),
                diameter = CALL_BANNER_TARGET,
                onClick = open,
            )
        }
        CallBannerControl.Decline -> CallPillButton(
            icon = MeeshyIcons.CallEnd,
            kind = CallPillKind.Destructive,
            label = stringResource(R.string.call_banner_decline_label),
            hint = stringResource(R.string.call_incoming_decline_hint),
            diameter = CALL_BANNER_TARGET,
            onClick = actions.onDecline,
        )
        CallBannerControl.Answer -> AnswerDisc(answersInVideo = CallInAppBannerRule.asksCamera(choice, isVideo), onClick = actions.onAnswer)
        CallBannerControl.Filter -> Unit
    }
}

/** Répondre : le verre teinté du vert de l'appel (iOS `meeshyGlass(tint: success)`), plus grand que ses voisins. */
@Composable
private fun AnswerDisc(answersInVideo: Boolean, onClick: () -> Unit) {
    val description = stringResource(R.string.call_banner_answer_label)
    val hint = stringResource(R.string.call_incoming_accept_hint)
    val fill = MeeshyTheme.tokens.success
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    CallGlassPlate(
        modifier = Modifier
            .size(CALL_BANNER_ANSWER)
            .clickable(interactionSource = source, indication = null, onClickLabel = hint, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = description },
        shape = CircleShape,
        tint = fill,
        liquid = true,
    ) {
        Box(Modifier.matchParentSize().background(fill).background(CallButtonFill.pressedHighlight(pressed)))
        Icon(
            imageVector = if (answersInVideo) MeeshyIcons.Video else MeeshyIcons.Call,
            contentDescription = null,
            tint = Color.White,
            modifier = Modifier.align(Alignment.Center),
        )
    }
}

@Composable
private fun BannerGrabber(stowLabel: String, hint: String, onStow: () -> Unit) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(CALL_BANNER_TARGET)
            .clickable(onClickLabel = hint, role = Role.Button, onClick = onStow)
            .semantics { contentDescription = stowLabel },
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
