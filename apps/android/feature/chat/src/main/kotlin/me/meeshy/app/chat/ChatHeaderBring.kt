package me.meeshy.app.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.sdk.model.relation.BringHeaderFace
import me.meeshy.sdk.relation.BringLook
import me.meeshy.sdk.relation.BringNotice
import me.meeshy.ui.R as UiR
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.bring.BringConfirmDialog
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
 * annule, sans confirmation ; quota épuisé, il reste et le dit. Rien tant que la passerelle ne l'ouvre pas. Ce qu'il a à
 * dire (quota, hors ligne, échec) part vers [onNotice] : l'écran le pose dans la capsule de statut sous l'en-tête.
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
    val notify: (BringNotice) -> Unit = { notice ->
        occurrence += 1
        onNotice(
            MeeshyStatusCapsuleItem(
                id = "bring-${notice.name.lowercase()}",
                message = when (notice) {
                    BringNotice.QUOTA -> quota
                    BringNotice.OFFLINE -> offline
                    BringNotice.FAILED -> failed
                },
                kind = if (notice == BringNotice.FAILED) MeeshyStatusCapsuleKind.Failure else MeeshyStatusCapsuleKind.Warning,
                occurrence = occurrence,
            ),
        )
    }
    LaunchedEffect(state.notice) {
        val notice = state.notice ?: return@LaunchedEffect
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
    AnimatedVisibility(visible = look != BringLook.HIDDEN, enter = meeshyPopIn(reduce), exit = meeshyPopOut(reduce)) {
        MeeshyGlassButton(
            icon = if (face.isOn) MeeshyIcons.BellOff else MeeshyIcons.BellFilled,
            label = description,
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
