package me.meeshy.app.chat

import me.meeshy.ui.component.feedback.LocalFeedbackToastCenter
import me.meeshy.ui.component.bring.bringNoticeSaidByToast
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.offset
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.sdk.model.relation.BringHeaderFace
import me.meeshy.sdk.model.relation.BringRemainingBadge
import me.meeshy.sdk.relation.BringLook
import me.meeshy.sdk.relation.BringNotice
import me.meeshy.ui.R as UiR
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.bring.BringConfirmDialog
import me.meeshy.ui.component.kit.MeeshyBadge
import me.meeshy.ui.component.kit.MeeshyBadgeContent
import me.meeshy.ui.component.kit.MeeshyBadgeKind
import me.meeshy.ui.component.kit.MeeshyBadgeSize
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonActivation
import me.meeshy.ui.component.kit.MeeshyGlassButtonHaptic
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.component.kit.MeeshyStatusCapsuleItem
import me.meeshy.ui.component.kit.MeeshyStatusCapsuleKind
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.motion.meeshySpec
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyPalette

internal const val CHAT_HEADER_BRING_TAG = "conversation.header.bring"

/**
 * Le Bring dans l'en-tête d'un direct (#17442, iso `ConversationHeaderBringButton`), à gauche du talkie : un toucher ouvre
 * la MÊME confirmation que la fiche (« Faire sonner »), un second envoie — deux gestes. Tant que ça sonne, le même bouton
 * annule, sans confirmation ; quota épuisé, il reste et le dit. Il n'en reste qu'UN : une pastille « 1 » sur la cloche
 * (#24076) ; plusieurs ou sans limite, rien ; la voix dit toujours le compte. Rien tant que la passerelle ne l'ouvre pas. Ce qu'il a à
 * dire (parti, quota, hors ligne, échec) descend du haut dans la pastille (#26116) ; sans pile de toasts, [onNotice] le pose
 * dans la capsule de statut sous l'en-tête.
 */
@Composable
internal fun ChatHeaderBringButton(
    peerUserId: String,
    peerName: String,
    onNotice: (MeeshyStatusCapsuleItem) -> Unit,
    viewModel: ChatHeaderBringViewModel = hiltViewModel(key = "header-bring-$peerUserId"),
) {
    LaunchedEffect(peerUserId) { viewModel.load(peerUserId) }
    val state by viewModel.state.collectAsStateWithLifecycle()
    val haptics = rememberMeeshyHaptics()
    val reduce = LocalReduceMotion.current
    var confirming by rememberSaveable(peerUserId) { mutableStateOf(false) }
    var occurrence by rememberSaveable(peerUserId) { mutableIntStateOf(0) }
    val quota = stringResource(UiR.string.bring_quota, peerName)
    val offline = stringResource(UiR.string.bring_offline)
    val failed = stringResource(UiR.string.bring_failed)
    val toasts = LocalFeedbackToastCenter.current
    val notify: (BringNotice) -> Unit = notify@{ notice ->
        if (toasts != null && notice == BringNotice.QUOTA) {
            toasts.show(quota, FeedbackToastKind.WARNING)
            return@notify
        }
        if (notice == BringNotice.SENT) return@notify
        occurrence += 1
        onNotice(
            MeeshyStatusCapsuleItem(
                id = "bring-${notice.name.lowercase()}",
                message = when (notice) {
                    BringNotice.SENT, BringNotice.QUOTA -> quota
                    BringNotice.OFFLINE -> offline
                    BringNotice.FAILED -> failed
                },
                kind = if (notice == BringNotice.FAILED) MeeshyStatusCapsuleKind.Failure else MeeshyStatusCapsuleKind.Warning,
                occurrence = occurrence,
            ),
        )
    }
    val said = bringNoticeSaidByToast(state.notice, peerUserId, peerName, inConversation = true, onSaid = viewModel::consumeNotice)
    LaunchedEffect(state.notice) {
        val notice = state.notice?.takeUnless { said } ?: return@LaunchedEffect
        notify(notice)
        viewModel.consumeNotice()
    }
    val look = state.look
    val face = BringHeaderFace.of(
        ringing = look == BringLook.RINGING,
        exhausted = look == BringLook.EXHAUSTED,
        sending = look == BringLook.SENDING,
    )
    val alpha by animateFloatAsState(face.alpha, meeshySpec(reduce, MeeshyMotion.springFast()), label = "bringDim")
    val description = when (look) {
        BringLook.RINGING -> stringResource(UiR.string.bring_cancel) + " · " + stringResource(UiR.string.bring_ringing, peerName)
        BringLook.EXHAUSTED -> quota
        else -> stringResource(UiR.string.bring_confirm_title, peerName)
    }
    val availability = state.availability
    val lastOne = BringRemainingBadge.resolve(availability).text(LocalConfiguration.current.locales[0]).takeIf { look == BringLook.SEND }
    val spokenCount = when {
        look != BringLook.SEND || availability == null -> null
        availability.remainingToday == null -> stringResource(UiR.string.bring_unlimited)
        else -> stringResource(UiR.string.bring_remaining, availability.remainingToday ?: 0)
    }
    val lastOneBadge: (@Composable BoxScope.() -> Unit)? = if (lastOne == null) {
        null
    } else {
        {
            MeeshyBadge(
                content = MeeshyBadgeContent.Label(lastOne),
                modifier = Modifier.offset(x = 4.dp, y = (-4).dp),
                kind = MeeshyBadgeKind.Accent,
                size = MeeshyBadgeSize.S18,
            )
        }
    }
    AnimatedVisibility(visible = look != BringLook.HIDDEN, enter = meeshyPopIn(reduce), exit = meeshyPopOut(reduce)) {
        MeeshyGlassButton(
            icon = if (face.isOn) MeeshyIcons.BellOff else MeeshyIcons.BellFilled,
            label = description,
            value = spokenCount,
            badge = lastOneBadge,
            onClick = {
                haptics.medium()
                when (look) {
                    BringLook.RINGING -> viewModel.cancel()
                    BringLook.EXHAUSTED -> notify(BringNotice.QUOTA)
                    BringLook.SEND -> confirming = true
                    else -> Unit
                }
            },
            modifier = Modifier
                .graphicsLayer { this.alpha = alpha }
                .testTag(CHAT_HEADER_BRING_TAG),
            size = MeeshyGlassButtonSize.S36,
            activation = MeeshyGlassButtonActivation.Toggle(face.isOn),
            tint = MeeshyPalette.Error,
            enabled = face.enabled,
            haptic = MeeshyGlassButtonHaptic.None,
        )
    }
    if (confirming) {
        BringConfirmDialog(
            name = peerName,
            onConfirm = {
                confirming = false
                viewModel.send()
            },
            onDismiss = { confirming = false },
        )
    }
}
