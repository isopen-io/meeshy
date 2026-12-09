package me.meeshy.app.profile

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import me.meeshy.app.contacts.circles.PersonCardTile
import me.meeshy.feature.profile.R
import me.meeshy.sdk.model.relation.BringAvailability
import me.meeshy.sdk.model.relation.TalkieHoldLook
import me.meeshy.sdk.model.relation.UnifiedMapCardBring
import me.meeshy.sdk.relation.BringLook
import me.meeshy.ui.R as UiR
import me.meeshy.ui.component.bring.BringConfirmDialog
import me.meeshy.ui.component.kit.MeeshyLabeledAction
import me.meeshy.ui.component.kit.MeeshyLabeledActionSize
import me.meeshy.ui.component.kit.MeeshyLabeledActionValueKind
import me.meeshy.ui.component.permission.PermissionFlowHost
import me.meeshy.ui.component.permission.rememberPermissionFlow
import me.meeshy.ui.component.phonereachability.rememberTalkieHoldDelivery
import me.meeshy.ui.component.talkie.TalkieHoldActions
import me.meeshy.ui.component.talkie.TalkieNoticeEffect
import me.meeshy.ui.component.talkie.TalkieWording
import me.meeshy.ui.component.talkie.talkieHold
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons

/** Le temps pendant lequel un refus du Bring reste dit sous la tuile avant de s'effacer. */
private const val BRING_NOTICE_VISIBLE_MS = 4_000L

/**
 * LA TUILE TALKIE de la fiche d'une personne (#22546, iso `TalkieLongHoldModifier` posé sur `MeeshyLabeledAction`) : la
 * même machine que [ProfileTalkieRow] (un émetteur par personne, `talkie-<id>`), en tuile sous le pouce. On MAINTIENT,
 * on parle, on relâche ; un simple toucher rappelle le geste. `null` quand la passerelle a retiré le Talkie : la tuile
 * est absente, jamais grisée.
 */
@Composable
fun rememberTalkieTile(
    userId: String,
    displayName: String,
    viewModel: ProfileTalkieViewModel = hiltViewModel(key = "talkie-$userId"),
): PersonCardTile? {
    val withdrawn by viewModel.control.withdrawn.collectAsStateWithLifecycle()
    if (withdrawn) return null
    return remember(viewModel, userId, displayName) { { size -> ProfileTalkieTile(viewModel, userId, displayName, size) } }
}

/**
 * LA TUILE BRING (#22546, iso `ProfileBringAction`) : la même machine que [ProfileBringRow] (`bring-<id>`). Offerte
 * seulement quand la passerelle l'ouvre ; le toucher demande confirmation, un Bring qui sonne s'annule d'un toucher. Sur la
 * fiche de la carte, un quota épuisé la retire, sauf pendant que le Bring sonne (#22681, iso `UnifiedMapCardBring`) : le
 * profil, lui, garde sa rangée grisée.
 */
@Composable
fun rememberBringTile(
    userId: String,
    displayName: String,
    viewModel: ProfileBringViewModel = hiltViewModel(key = "bring-$userId"),
): PersonCardTile? {
    LaunchedEffect(userId) { viewModel.load(userId) }
    val state by viewModel.state.collectAsStateWithLifecycle()
    if (!UnifiedMapCardBring.isShown(state.availability, isRinging = state.look == BringLook.RINGING)) return null
    return remember(viewModel, displayName) { { size -> ProfileBringTile(viewModel, displayName, size) } }
}

@Composable
private fun ProfileTalkieTile(viewModel: ProfileTalkieViewModel, userId: String, displayName: String, size: MeeshyLabeledActionSize) {
    val control = viewModel.control
    val phase by control.sender.phase.collectAsStateWithLifecycle()
    val waking by control.sender.waking.collectAsStateWithLifecycle()
    val notice by control.sender.notice.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val permissions = rememberPermissionFlow()
    val pressed = remember { mutableStateOf(false) }
    val delivery = rememberTalkieHoldDelivery(userId)
    TalkieNoticeEffect(notice, control::present, delivery)
    PermissionFlowHost(permissions)
    val actions = remember(control, userId, delivery) {
        TalkieHoldActions(
            press = { control.press(userId, delivery) },
            release = control::release,
            quickTap = { control.inform(context.getString(TalkieWording.holdReminder(delivery))) },
        )
    }
    val live = TalkieHoldLook.resolve(pressed.value, phase) != TalkieHoldLook.IDLE
    MeeshyLabeledAction(
        title = stringResource(R.string.talkie_card_tag),
        icon = if (live) MeeshyIcons.Waveform else MeeshyIcons.Sensors,
        onClick = null,
        modifier = Modifier.talkieHold(pressed, phase, permissions, actions).testTag(PROFILE_TALKIE_SEND_TAG),
        value = if (live) talkieLabel(phase, waking, displayName, delivery) else null,
        size = size,
        isFeatured = live,
        hint = stringResource(TalkieWording.holdHint(delivery)),
        label = stringResource(TalkieWording.holdA11y(delivery), displayName),
    )
}

@Composable
private fun ProfileBringTile(viewModel: ProfileBringViewModel, displayName: String, size: MeeshyLabeledActionSize) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val availability = state.availability ?: return
    val haptics = rememberMeeshyHaptics()
    var confirming by rememberSaveable { mutableStateOf(false) }
    val notice = state.notice
    LaunchedEffect(notice) {
        if (notice == null) return@LaunchedEffect
        delay(BRING_NOTICE_VISIBLE_MS)
        viewModel.consumeNotice()
    }
    val look = state.look
    val value = when {
        notice != null -> bringNoticeText(notice, displayName)
        look == BringLook.RINGING -> stringResource(UiR.string.bring_ringing, displayName)
        else -> bringCounter(availability)
    }
    MeeshyLabeledAction(
        title = stringResource(if (look == BringLook.RINGING) UiR.string.bring_cancel else UiR.string.bring_action),
        icon = if (look == BringLook.RINGING) MeeshyIcons.BellOff else MeeshyIcons.BellFilled,
        onClick = {
            haptics.medium()
            if (look == BringLook.RINGING) viewModel.cancel() else confirming = true
        },
        modifier = Modifier.testTag(PROFILE_BRING_SEND_TAG),
        value = value,
        valueKind = if (look == BringLook.SEND || look == BringLook.RINGING) MeeshyLabeledActionValueKind.Accent else MeeshyLabeledActionValueKind.Quiet,
        size = size,
        isPending = look == BringLook.SENDING,
        enabled = look != BringLook.EXHAUSTED,
        label = if (look == BringLook.RINGING) null else stringResource(UiR.string.bring_confirm_title, displayName),
    )
    if (confirming) {
        BringConfirmDialog(
            name = displayName,
            onConfirm = {
                confirming = false
                viewModel.send()
            },
            onDismiss = { confirming = false },
        )
    }
}

/** « 2 / 3 » sous la tuile (iso `ProfileBringWording.counter`) : sans quota servi, aucune pastille. */
internal fun bringCounter(availability: BringAvailability): String? {
    val left = availability.remainingToday ?: return null
    val perDay = availability.perDay?.takeIf { it > 0 } ?: return null
    return "${left.coerceIn(0, perDay)} / $perDay"
}

@Composable
private fun bringNoticeText(notice: BringNotice, name: String): String = when (notice) {
    BringNotice.QUOTA -> stringResource(UiR.string.bring_quota, name)
    BringNotice.OFFLINE -> stringResource(UiR.string.bring_offline)
    BringNotice.FAILED -> stringResource(UiR.string.bring_failed)
}
