package me.meeshy.app.talkie

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.app.R
import me.meeshy.app.chat.ChatHeaderTalkieViewModel
import me.meeshy.sdk.model.relation.TalkieBannerLaw
import me.meeshy.sdk.model.relation.TalkieHoldDelivery
import me.meeshy.sdk.model.relation.TalkieHoldLook
import me.meeshy.sdk.model.relation.TalkieSendPhase
import me.meeshy.sdk.model.relation.TalkieSpeaker
import me.meeshy.ui.R as UiR
import me.meeshy.ui.component.permission.PermissionFlowHost
import me.meeshy.ui.component.permission.rememberPermissionFlow
import me.meeshy.ui.component.phonereachability.rememberTalkieHoldDelivery
import me.meeshy.ui.component.talkie.TalkieHoldActions
import me.meeshy.ui.component.talkie.TalkieNoticeEffect
import me.meeshy.ui.component.talkie.TalkieWording
import me.meeshy.ui.component.talkie.talkieHold
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette

internal const val TALKIE_TALK_TAG = "talkie.incoming.talk"

/**
 * « Parler » dans le bandeau du talkie reçu (#18821, iso `TalkieBannerTalkButton` de #18820) : le geste de la fiche et de
 * l'en-tête (maintenir, relâcher), seulement si l'émission vers ce correspondant est ouverte — dès Proche, retirée sans
 * un mot sur `TALKIE_NOT_ALLOWED`. Rien de grisé. Le serveur rejuge chaque prise de parole (blocage, cercle, E2EE).
 *
 * Répondre fait taire la voix reçue de ce correspondant ([TalkieBannerLaw.silencedByReply]), et le bandeau reste, sans
 * « Couper », jusqu'à ce que la réponse soit partie.
 */
@Composable
internal fun TalkieBannerTalk(
    speaker: TalkieSpeaker,
    live: TalkieSpeaker?,
    replying: MutableState<TalkieSpeaker?>,
    onMute: (String) -> Unit,
) {
    val peer = speaker.fromUserId
    val viewModel: ChatHeaderTalkieViewModel = hiltViewModel(key = "talkie-banner-$peer")
    LaunchedEffect(peer) { viewModel.load(peer) }
    val control = viewModel.control
    val offered by viewModel.offered.collectAsStateWithLifecycle()
    val withdrawn by control.withdrawn.collectAsStateWithLifecycle()
    val phase by control.sender.phase.collectAsStateWithLifecycle()
    val waking by control.sender.waking.collectAsStateWithLifecycle()
    val notice by control.sender.notice.collectAsStateWithLifecycle()
    val pressed = remember(peer) { mutableStateOf(false) }
    val permissions = rememberPermissionFlow()
    val delivery = rememberTalkieHoldDelivery(peer)
    val context = LocalContext.current
    val name = speaker.name ?: stringResource(R.string.talkie_incoming_someone)
    TalkieNoticeEffect(notice, control::present, delivery)
    LaunchedEffect(waking) {
        if (waking) control.inform(context.getString(UiR.string.talkie_send_waking, name))
    }
    val sending = phase != TalkieSendPhase.Idle
    LaunchedEffect(pressed.value, sending, live) {
        val next = TalkieBannerLaw.replyingTo(pressed = pressed.value, live = live, current = replying.value, sending = sending)
        replying.value = next
        if (pressed.value) TalkieBannerLaw.silencedByReply(replyingTo = next, live = live)?.let(onMute)
    }
    PermissionFlowHost(permissions)
    if (!offered || withdrawn) return
    val actions = remember(control, peer, delivery) {
        TalkieHoldActions(
            press = { control.press(peer, delivery) },
            release = control::release,
            quickTap = { control.inform(context.getString(TalkieWording.holdReminder(delivery))) },
        )
    }
    TalkieBannerTalkButton(
        look = TalkieHoldLook.resolve(pressed.value, phase),
        liveValue = liveValue(phase, waking, name),
        description = stringResource(TalkieWording.holdA11y(delivery), name),
        hint = stringResource(TalkieWording.holdHint(delivery)),
        delivery = delivery,
        modifier = Modifier.talkieHold(pressed, phase, permissions, actions),
    )
}

@Composable
private fun liveValue(phase: TalkieSendPhase, waking: Boolean, name: String): String {
    val res = TalkieWording.liveValue(phase, waking)
    return if (TalkieWording.takesName(res)) stringResource(res, name) else stringResource(res)
}

/** Le micro du bandeau, 48 dp : au repos un micro (une enveloppe si l'on laisse un message vocal), vivant une onde. */
@Composable
internal fun TalkieBannerTalkButton(
    look: TalkieHoldLook,
    liveValue: String,
    description: String,
    hint: String,
    delivery: TalkieHoldDelivery,
    modifier: Modifier = Modifier,
) {
    val active = look != TalkieHoldLook.IDLE
    Box(
        modifier = modifier
            .size(48.dp)
            .clip(CircleShape)
            .background(if (active) MeeshyPalette.Indigo500 else MeeshyPalette.Indigo500.copy(alpha = 0.12f))
            .semantics(mergeDescendants = true) {
                contentDescription = description
                stateDescription = if (look == TalkieHoldLook.LIVE) liveValue else hint
                role = Role.Button
            }
            .testTag(TALKIE_TALK_TAG),
        contentAlignment = Alignment.Center,
    ) {
        val icon = when {
            look == TalkieHoldLook.LIVE -> MeeshyIcons.Waveform
            delivery == TalkieHoldDelivery.VOICE_MESSAGE -> MeeshyIcons.Mail
            else -> MeeshyIcons.Mic
        }
        Icon(icon, contentDescription = null, tint = if (active) Color.White else MeeshyPalette.Indigo500)
    }
}
