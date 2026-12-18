package me.meeshy.app.profile

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.PermissionNature
import me.meeshy.sdk.model.relation.LocationAskNotice
import me.meeshy.sdk.model.relation.LocationAskStatus
import me.meeshy.sdk.model.relation.PositionRequestInbox
import me.meeshy.sdk.model.relation.ProfileLocationGesture
import me.meeshy.sdk.model.relation.ProfileLocationGestures
import me.meeshy.sdk.model.relation.SharedLocationPointReplacement
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.SharedLocationShareOrigin
import me.meeshy.sdk.model.relation.SharedLocationRoster
import me.meeshy.sdk.model.relation.SharedLocationSendOutcome
import me.meeshy.sdk.model.relation.SharedLocationShareDuration
import me.meeshy.sdk.relation.SharedLocationShareProblem
import me.meeshy.feature.profile.R
import me.meeshy.ui.R as UiR
import me.meeshy.ui.component.permission.rememberPermissionFlow
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.component.focal.joinParticipantNames
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

internal const val PROFILE_SHARE_LOCATION_TAG = "sharedLocation.share"
internal const val PROFILE_SHARE_LOCATION_STOP_TAG = "sharedLocation.stop"
internal const val PROFILE_SHARE_LOCATION_CONFIRM_TAG = "sharedLocation.confirm"
internal const val PROFILE_SHARE_LOCATION_SHOW_REAL_TAG = "sharedLocation.replacePoint.confirm"
internal const val PROFILE_SHARE_LOCATION_KEEP_POINT_TAG = "sharedLocation.replacePoint.keep"
internal const val PROFILE_LOCATION_ASK_TAG = "locationAsk.ask"
internal const val PROFILE_LOCATION_ASK_NOTICE_TAG = "locationAsk.notice"

/** Le temps pendant lequel un refus reste dit sous la ligne avant de s'effacer. */
private const val PROBLEM_VISIBLE_MS = 4_000L

/** La ville d'abord : on ouvre plus, jamais l'inverse. */
private val PRECISION_ORDER = listOf(SharedLocationPrecision.CITY, SharedLocationPrecision.NEIGHBORHOOD, SharedLocationPrecision.EXACT)

/**
 * « Partager ma position » sur la fiche d'un Ami (#16985), iso `ProfileShareLocationRow.swift` (#16983) : la durée (1 h,
 * 8 h) et ce que la personne voit (la ville par défaut, le quartier, l'endroit exact) se choisissent dans une feuille,
 * puis la ligne dit « X voit ta position (…) jusqu'à HH:MM » et « Arrêter » d'un geste, tant que ça dure. La permission
 * demandée est celle « pendant l'utilisation » (`PermissionNature.LOCATION`), au moment du partage, jamais avant.
 * Proposer exige [offered] (dès Ami) ; ARRÊTER ne l'exige jamais : un partage en cours reste arrêtable depuis la fiche,
 * même quand la personne est passée sous Ami. [heading], quand il est donné, titre la rangée et se tait avec elle.
 * « Tu es où ? » (#23317, iso #23315) se pose à côté de « Partager ma position », dès Ami seulement
 * ([ProfileLocationGestures]) ; son issue se dit sous les gestes, « Demande envoyée » dès le toucher.
 */
@Composable
internal fun ProfileShareLocationRow(
    userId: String,
    displayName: String,
    offered: Boolean,
    heading: String? = null,
    viewModel: ProfileShareLocationViewModel = hiltViewModel(key = "share-location-$userId"),
) {
    LaunchedEffect(userId) { viewModel.load(userId) }
    val state by viewModel.state.collectAsStateWithLifecycle()
    val askStatus by viewModel.askStatus.collectAsStateWithLifecycle()
    val permissions = rememberPermissionFlow()
    val scope = rememberCoroutineScope()
    val origin = remember(userId) { PositionRequestInbox.shared.originFor(userId, System.currentTimeMillis()) }
    var choosing by rememberSaveable(userId) {
        mutableStateOf(offered && PositionRequestInbox.shared.takeOpening(userId, System.currentTimeMillis()))
    }
    val gestures = ProfileLocationGestures.of(offered = offered, isSharing = state.entry != null)
    if (gestures.isEmpty()) return
    val asks = ProfileLocationGesture.ASK in gestures
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
        heading?.let { SectionHeading(it) }
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(MeeshyPalette.Indigo500.copy(alpha = 0.08f))
                .padding(MeeshySpacing.md),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        ) {
            val entry = state.entry
            val onAsk = viewModel::askLocation
            if (entry != null) {
                SharingLine(entry, displayName, isBusy = state.isBusy, onStop = viewModel::stop)
                if (asks) AskButton(displayName, isSending = askStatus.isSending, onClick = onAsk, modifier = Modifier.fillMaxWidth())
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm), verticalAlignment = Alignment.CenterVertically) {
                    ShareButton(displayName, isBusy = state.isBusy, onClick = { choosing = true }, modifier = Modifier.weight(1f))
                    if (asks) AskButton(displayName, isSending = askStatus.isSending, onClick = onAsk, modifier = Modifier.weight(1f))
                }
            }
            if (asks) AskNoticeLine(askStatus, onShown = viewModel::consumeAskNotice)
            state.problem?.let { problem -> ProblemLine(problem, onShown = viewModel::consumeProblem) }
        }
    }
    if (choosing) {
        ShareLocationChoiceSheet(
            displayName = displayName,
            origin = origin,
            onDismiss = { choosing = false },
            onShare = { precision, duration ->
                choosing = false
                scope.launch {
                    permissions.ensure(PermissionNature.LOCATION)
                    viewModel.share(precision, duration)
                }
            },
        )
    }
    state.replacingPoint?.let { question ->
        val audience = question.audience(userId, displayName)
        ReplaceChosenPointDialog(
            message = replacePointMessage(audience),
            onConfirm = viewModel::confirmReplacingPoint,
            onKeep = viewModel::keepChosenPoint,
        )
    }
}

/**
 * « chez Ada, Bob, Cyd et 2 autres personnes » : trois noms au plus (#20248, iso `ShareMyLocationCopy.replacePointMessage`
 * d'iOS et `replacePointMessage` du web) ; personne de nommé ni de compté ⇒ la phrase générale.
 */
@Composable
internal fun replacePointMessage(audience: SharedLocationPointReplacement.Audience): String {
    val others = if (audience.others > 0) {
        listOf(pluralStringResource(R.plurals.shared_location_replace_point_others, audience.others, audience.others))
    } else {
        emptyList()
    }
    val people = audience.named + others
    if (people.isEmpty()) return stringResource(R.string.shared_location_replace_point_message)
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    return stringResource(R.string.shared_location_replace_point_message_named, joinParticipantNames(people, locale))
}

/**
 * « Montrer ta position réelle ? » (#20212, #20248), iso la confirmation de `ShareMyLocationSheet.swift` : un autre
 * appareil montre un point choisi sur la carte, et partager d'ici le remplacerait chez ceux qu'elle nomme. Rien n'est
 * parti ; fermer la question garde le point. La permission a déjà été demandée avec le premier « Partager ».
 */
@Composable
internal fun ReplaceChosenPointDialog(message: String, onConfirm: () -> Unit, onKeep: () -> Unit) {
    AlertDialog(
        onDismissRequest = onKeep,
        title = { Text(stringResource(R.string.shared_location_replace_point_title)) },
        text = { Text(message) },
        confirmButton = {
            TextButton(onClick = onConfirm, modifier = Modifier.testTag(PROFILE_SHARE_LOCATION_SHOW_REAL_TAG)) {
                Text(stringResource(R.string.shared_location_replace_point_confirm), fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = {
            TextButton(onClick = onKeep, modifier = Modifier.testTag(PROFILE_SHARE_LOCATION_KEEP_POINT_TAG)) {
                Text(stringResource(R.string.shared_location_replace_point_keep))
            }
        },
    )
}

@Composable
private fun ShareButton(name: String, isBusy: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val haptics = rememberMeeshyHaptics()
    val a11y = stringResource(R.string.shared_location_share_action_a11y, name)
    Row(
        modifier = modifier
            .heightIn(min = 48.dp)
            .clickable(enabled = !isBusy, role = Role.Button) {
                haptics.medium()
                onClick()
            }
            .semantics { contentDescription = a11y }
            .testTag(PROFILE_SHARE_LOCATION_TAG),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(MeeshyIcons.LocationFilled, contentDescription = null, tint = MeeshyPalette.Indigo500)
        Text(
            text = stringResource(R.string.shared_location_share_action),
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyPalette.Indigo500.copy(alpha = if (isBusy) 0.6f else 1f),
        )
    }
}

/** « Tu es où ? » : le même gabarit que « Partager ma position », retenu le temps que la demande parte. */
@Composable
private fun AskButton(name: String, isSending: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val haptics = rememberMeeshyHaptics()
    val a11y = stringResource(R.string.location_ask_action_a11y, name)
    val tint = MeeshyPalette.Indigo500.copy(alpha = if (isSending) 0.6f else 1f)
    Row(
        modifier = modifier
            .heightIn(min = 48.dp)
            .clickable(enabled = !isSending, role = Role.Button) {
                haptics.medium()
                onClick()
            }
            .semantics { contentDescription = a11y }
            .testTag(PROFILE_LOCATION_ASK_TAG),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(MeeshyIcons.MyLocation, contentDescription = null, tint = tint)
        Text(
            text = stringResource(R.string.location_ask_action),
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.SemiBold,
            color = tint,
        )
    }
}

/** L'issue de « Tu es où ? », à côté du bouton : dite au lecteur d'écran, effacée après quelques secondes. */
@Composable
private fun AskNoticeLine(status: LocationAskStatus, onShown: () -> Unit) {
    val notice = status.notice ?: return
    LaunchedEffect(status) {
        if (status.isSending) return@LaunchedEffect
        delay(PROBLEM_VISIBLE_MS)
        onShown()
    }
    val calm = notice == LocationAskNotice.SENT || notice == LocationAskNotice.TOO_SOON
    Text(
        text = stringResource(notice.messageRes()),
        style = MaterialTheme.typography.bodySmall,
        color = if (calm) MeeshyTheme.tokens.textSecondary else MeeshyPalette.Error,
        modifier = Modifier
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag(PROFILE_LOCATION_ASK_NOTICE_TAG),
    )
}

private fun LocationAskNotice.messageRes(): Int = when (this) {
    LocationAskNotice.SENT -> R.string.location_ask_requested
    LocationAskNotice.TOO_SOON -> R.string.location_ask_too_soon
    LocationAskNotice.FORBIDDEN -> R.string.location_ask_forbidden
    LocationAskNotice.UNAVAILABLE -> R.string.location_ask_unavailable
    LocationAskNotice.OFFLINE -> R.string.location_ask_offline
    LocationAskNotice.FAILED -> R.string.location_ask_failed
}

@Composable
private fun SharingLine(entry: SharedLocationRoster.Entry, name: String, isBusy: Boolean, onStop: () -> Unit) {
    val haptics = rememberMeeshyHaptics()
    val context = LocalContext.current
    val until = android.text.format.DateFormat.getTimeFormat(context).format(Date(entry.untilMillis))
    val precision = stringResource(entry.precision.labelRes()).lowercase()
    val stopA11y = stringResource(R.string.shared_location_share_stop_a11y, name)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
        Text(
            text = "📍 " + stringResource(R.string.shared_location_share_active, name, precision, until),
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyTheme.tokens.textPrimary,
            modifier = Modifier
                .weight(1f)
                .semantics { liveRegion = LiveRegionMode.Polite },
        )
        Text(
            text = stringResource(R.string.shared_location_share_stop),
            style = MaterialTheme.typography.bodySmall,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyPalette.Error.copy(alpha = if (isBusy) 0.6f else 1f),
            modifier = Modifier
                .heightIn(min = 48.dp)
                .clickable(enabled = !isBusy, role = Role.Button) {
                    haptics.medium()
                    onStop()
                }
                .semantics { contentDescription = stopA11y }
                .testTag(PROFILE_SHARE_LOCATION_STOP_TAG)
                .padding(horizontal = MeeshySpacing.sm, vertical = MeeshySpacing.md),
        )
    }
}

@Composable
private fun ProblemLine(problem: SharedLocationShareProblem, onShown: () -> Unit) {
    LaunchedEffect(problem) {
        delay(PROBLEM_VISIBLE_MS)
        onShown()
    }
    Text(
        text = stringResource(problem.messageRes()),
        style = MaterialTheme.typography.bodySmall,
        color = MeeshyPalette.Error,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
    )
}

/**
 * La feuille du choix : durée et précision. La ville est présélectionnée pour un partage spontané, la position exacte
 * en réponse à une demande (#24087) ; la personne voit le choix et valide elle-même.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ShareLocationChoiceSheet(
    displayName: String,
    onDismiss: () -> Unit,
    onShare: (SharedLocationPrecision, SharedLocationShareDuration) -> Unit,
    origin: SharedLocationShareOrigin = SharedLocationShareOrigin.SPONTANEOUS,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var precision by rememberSaveable { mutableStateOf(origin.preselectedPrecision) }
    var duration by rememberSaveable { mutableStateOf(SharedLocationShareDuration.ONE_HOUR) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = MeeshySpacing.xl)
                .padding(bottom = MeeshySpacing.lg),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        ) {
            Text(
                text = stringResource(R.string.shared_location_share_sheet_title, displayName),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
            )
            SectionTitle(stringResource(R.string.shared_location_share_duration_title))
            Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm), modifier = Modifier.selectableGroup()) {
                SharedLocationShareDuration.entries.forEach { option ->
                    FilterChip(
                        selected = option == duration,
                        onClick = { duration = option },
                        label = { Text(stringResource(option.labelRes())) },
                        modifier = Modifier.heightIn(min = 48.dp),
                    )
                }
            }
            SectionTitle(stringResource(R.string.shared_location_share_precision_title))
            Column(Modifier.selectableGroup()) {
                PRECISION_ORDER.forEach { option ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .selectable(selected = option == precision, role = Role.RadioButton, onClick = { precision = option }),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(selected = option == precision, onClick = null)
                        Text(
                            text = stringResource(option.labelRes()),
                            style = MaterialTheme.typography.bodyLarge,
                            modifier = Modifier.padding(start = MeeshySpacing.sm),
                        )
                    }
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = onDismiss) { Text(stringResource(UiR.string.common_cancel)) }
                TextButton(
                    onClick = { onShare(precision, duration) },
                    modifier = Modifier.testTag(PROFILE_SHARE_LOCATION_CONFIRM_TAG),
                ) {
                    Text(stringResource(R.string.shared_location_share_confirm), fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun SectionTitle(text: String) {
    Text(text = text, style = MaterialTheme.typography.labelLarge, color = MeeshyTheme.tokens.textSecondary)
}

private fun SharedLocationPrecision.labelRes(): Int = when (this) {
    SharedLocationPrecision.EXACT -> R.string.shared_location_precision_exact
    SharedLocationPrecision.NEIGHBORHOOD -> R.string.shared_location_precision_neighborhood
    SharedLocationPrecision.CITY -> R.string.shared_location_precision_city
}

private fun SharedLocationShareDuration.labelRes(): Int = when (this) {
    SharedLocationShareDuration.ONE_HOUR -> R.string.shared_location_share_one_hour
    SharedLocationShareDuration.EIGHT_HOURS -> R.string.shared_location_share_eight_hours
}

private fun SharedLocationShareProblem.messageRes(): Int = when (this) {
    SharedLocationShareProblem.LocationDenied -> R.string.shared_location_share_denied
    SharedLocationShareProblem.LocationUnavailable -> R.string.shared_location_share_unavailable
    SharedLocationShareProblem.WithdrawalPending -> R.string.shared_location_share_stop_pending
    is SharedLocationShareProblem.ReplacesChosenPoint -> R.string.shared_location_replace_point_title
    is SharedLocationShareProblem.Refused -> when (outcome) {
        SharedLocationSendOutcome.OFFLINE, SharedLocationSendOutcome.UNCONFIRMED -> R.string.shared_location_share_offline
        SharedLocationSendOutcome.RATE_LIMITED -> R.string.shared_location_share_rate_limited
        else -> R.string.shared_location_share_failed
    }
}
