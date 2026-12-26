package me.meeshy.app.profile

import me.meeshy.ui.component.bring.bringNoticeText
import me.meeshy.ui.component.bring.bringNoticeSaidByToast
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import me.meeshy.app.contacts.circles.MapCardActionWithNote
import me.meeshy.app.contacts.circles.PersonCardBackdrop
import me.meeshy.app.contacts.circles.PersonCardTile
import me.meeshy.app.contacts.circles.mapActionSpoken
import me.meeshy.feature.profile.R
import me.meeshy.sdk.model.relation.BringRemainingBadge
import me.meeshy.sdk.model.relation.TalkieHoldLook
import me.meeshy.sdk.model.relation.TalkieSpectrumFieldLaw
import me.meeshy.sdk.model.relation.UnifiedMapCardBring
import me.meeshy.sdk.relation.BringLook
import me.meeshy.ui.R as UiR
import me.meeshy.ui.component.bring.BringConfirmDialog
import me.meeshy.ui.component.kit.MeeshyGlassButtonKind
import me.meeshy.ui.component.kit.MeeshyLabeledAction
import me.meeshy.ui.component.kit.MeeshyLabeledActionSize
import me.meeshy.ui.component.permission.PermissionFlowHost
import me.meeshy.ui.component.permission.rememberPermissionFlow
import me.meeshy.ui.component.phonereachability.rememberTalkieHoldDelivery
import me.meeshy.ui.component.talkie.TalkieHoldActions
import me.meeshy.ui.component.talkie.TalkieNoticeEffect
import me.meeshy.ui.component.talkie.TalkieSpectrumField
import me.meeshy.ui.component.talkie.TalkieWording
import me.meeshy.ui.component.talkie.talkieHold
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette

/** Le temps pendant lequel un refus du Bring reste dit sous la tuile avant de s'effacer. */
private const val BRING_NOTICE_VISIBLE_MS = 4_000L

/**
 * LA TUILE TALKIE de la fiche d'une personne (#22546) : l'action libellée du kit (K32) à la taille que la grille lui donne
 * — dense sur la carte (#26590). La même machine que [ProfileTalkieRow] (un émetteur par personne, `talkie-<id>`), en tuile
 * sous le pouce. On MAINTIENT, on parle, on relâche ; un simple toucher rappelle le geste. Pendant la prise de parole, le
 * disque passe ACTIF et la phrase s'écrit dessous. `null` quand la passerelle a retiré le Talkie : la tuile est absente,
 * jamais grisée.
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
    val gesture = stringResource(TalkieWording.holdHint(delivery))
    MapCardActionWithNote(note = if (live) talkieLabel(phase, waking, displayName, delivery) else null) {
        MeeshyLabeledAction(
            title = stringResource(R.string.talkie_card_tag),
            icon = if (live) MeeshyIcons.Waveform else MeeshyIcons.Sensors,
            onClick = null,
            modifier = Modifier
                .talkieHold(pressed, phase, permissions, actions)
                .testTag(PROFILE_TALKIE_SEND_TAG)
                .mapActionSpoken(gesture.takeIf { !live }),
            kind = if (live) MeeshyGlassButtonKind.Active else MeeshyGlassButtonKind.Normal,
            size = size,
            label = stringResource(TalkieWording.holdA11y(delivery), displayName),
            glyphTint = MeeshyPalette.Indigo500.takeIf { !live },
        )
    }
}

/**
 * LE CHAMP SPECTRAL DE LA FICHE (#24075, iso `TalkieSpectrumField` posé par `UnifiedMapPersonCardRow`) : tant que JE parle
 * à [userId], le spectre de ma voix occupe toute la fiche, en fond. Il lit la même machine que la tuile (`talkie-<id>`) et
 * le niveau réel du micro ; `null` quand la passerelle a retiré le Talkie.
 */
@Composable
fun rememberTalkieField(
    userId: String,
    viewModel: ProfileTalkieViewModel = hiltViewModel(key = "talkie-$userId"),
): PersonCardBackdrop? {
    val withdrawn by viewModel.control.withdrawn.collectAsStateWithLifecycle()
    if (withdrawn) return null
    return remember(viewModel, userId) { { modifier -> ProfileTalkieField(viewModel, userId, modifier) } }
}

@Composable
private fun ProfileTalkieField(viewModel: ProfileTalkieViewModel, userId: String, modifier: Modifier) {
    val phase by viewModel.control.sender.phase.collectAsStateWithLifecycle()
    TalkieSpectrumField(
        shows = TalkieSpectrumFieldLaw.shows(userId, phase),
        tint = MeeshyPalette.Indigo500,
        modifier = modifier,
        anchor = CARD_TALKIE_ANCHOR,
    )
}

/** D'où le champ s'agrandit sur la fiche : la rangée d'actions du bas, vers la tuile Talkie. */
private val CARD_TALKIE_ANCHOR = TransformOrigin(0.62f, 0.85f)

@Composable
private fun ProfileBringTile(viewModel: ProfileBringViewModel, displayName: String, size: MeeshyLabeledActionSize) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val availability = state.availability ?: return
    val haptics = rememberMeeshyHaptics()
    var confirming by rememberSaveable { mutableStateOf(false) }
    val said = bringNoticeSaidByToast(state.notice, state.userId, displayName, onSaid = viewModel::consumeNotice)
    val notice = state.notice.takeUnless { said }
    LaunchedEffect(notice) {
        if (notice == null) return@LaunchedEffect
        delay(BRING_NOTICE_VISIBLE_MS)
        viewModel.consumeNotice()
    }
    val look = state.look
    val ringing = look == BringLook.RINGING
    val remaining = BringRemainingBadge.resolve(availability)
    val count = bringCountSpoken(availability).takeIf { !ringing }
    val note = when {
        notice != null -> bringNoticeText(notice, displayName)
        ringing -> stringResource(UiR.string.bring_ringing, displayName)
        else -> null
    }
    MapCardActionWithNote(note = note) {
        MeeshyLabeledAction(
            title = stringResource(if (ringing) UiR.string.bring_cancel else UiR.string.bring_action),
            icon = if (ringing) MeeshyIcons.BellOff else MeeshyIcons.BellFilled,
            onClick = {
                haptics.medium()
                if (ringing) viewModel.cancel() else confirming = true
            },
            modifier = Modifier.testTag(PROFILE_BRING_SEND_TAG).mapActionSpoken(count),
            size = size,
            isPending = look == BringLook.SENDING,
            enabled = look != BringLook.EXHAUSTED,
            label = if (ringing) null else stringResource(UiR.string.bring_confirm_title, displayName),
            badge = remaining.text(LocalConfiguration.current.locales[0]).takeIf { look == BringLook.SEND },
            badgeLabel = count,
            glyphTint = MeeshyPalette.Error,
        )
    }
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
