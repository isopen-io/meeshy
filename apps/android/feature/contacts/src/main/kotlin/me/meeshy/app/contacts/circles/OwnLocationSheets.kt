package me.meeshy.app.contacts.circles

import android.Manifest
import android.text.format.DateFormat
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import java.util.Date
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.relation.OwnLocationCandidate
import me.meeshy.sdk.model.relation.OwnLocationViewer
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.SharedLocationShareDuration
import me.meeshy.sdk.relation.SharedLocationShareProblem
import me.meeshy.sdk.theme.DynamicColorGenerator
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.battery.BatteryGlyph
import me.meeshy.ui.component.battery.BatteryGlyphModel
import me.meeshy.ui.component.battery.color
import me.meeshy.ui.component.circles.levelIcon
import me.meeshy.ui.component.circles.levelTitle
import me.meeshy.ui.component.kit.MeeshyAnchoredSheet
import me.meeshy.ui.component.kit.MeeshyAnchoredSheetOutside
import me.meeshy.ui.component.kit.MeeshyAnchoredSheetSurface
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyMapPin
import me.meeshy.ui.component.kit.MeeshyMapPinKind
import me.meeshy.ui.component.kit.MeeshyMapPinRecipe
import me.meeshy.ui.component.kit.MeeshyPersonRow
import me.meeshy.ui.component.kit.MeeshyPersonRowSelection
import me.meeshy.ui.component.kit.MeeshySegmented
import me.meeshy.ui.component.kit.MeeshySegmentedOption
import me.meeshy.ui.component.people.PersonAvatar
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.component.sharing.OwnSharingSettings
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.hexColor

/** Ce que la carte ouvre pour MA position : ma fiche, la feuille de partage, la feuille des réglages. */
internal enum class OwnLocationPanel {
    CARD,
    SHARE,
    SETTINGS,
    ;

    companion object {
        /**
         * Ce qui s'ouvre avec la carte (directive porteur du 2026-12-06, #22199) : la carte de tous pose ma fiche d'office ;
         * l'entrée « partager ma position » ouvre le partage ; la carte d'UNE personne laisse le bas à sa feuille.
         */
        fun atOpening(focusUserId: String?, opensSharing: Boolean): OwnLocationPanel? = when {
            opensSharing -> SHARE
            focusUserId == null -> CARD
            else -> null
        }
    }
}

/**
 * MON épingle : toujours dessinée quand l'appareil connaît ma position ; la toucher ouvre ma fiche (#21573). Iso
 * `LocationMapPinsLayer` (iOS) : mon avatar COMPLET quand le compte est connu — photo, décor, humeur lue par mon identifiant
 * (rien de servi, aucun emplacement, comme pour un ami sans humeur) —, vivant quand quelqu'un me voit ; sinon le glyphe de
 * l'épingle « à moi ». Ma batterie, lue sur l'appareil, se pose en petit badge en haut de l'épingle (directive porteur du
 * 2026-12-06, #22199) : l'humeur garde le coin bas de l'avatar.
 */
@Composable
internal fun OwnPin(face: OwnMapFace?, battery: OwnPinBattery?, isLive: Boolean, isSelected: Boolean, onOpen: () -> Unit) {
    val label = stringResource(R.string.map_self_pin)
    Box {
        if (face == null) {
            MeeshyMapPin(label = label, kind = MeeshyMapPinKind.Own, isSelected = isSelected, onPress = onOpen) {
                Icon(MeeshyIcons.PersonFilled, null, Modifier.size(18.dp), tint = Color.White)
            }
        } else {
            MeeshyMapPin(label = label, isLive = isLive, isSelected = isSelected, onPress = onOpen) {
                MeeshyAvatar(
                    name = face.name,
                    context = AvatarContext.Custom(if (isSelected) MeeshyMapPinRecipe.SELECTED_DP else MeeshyMapPinRecipe.CONTENT_DP),
                    containerColor = hexColor(DynamicColorGenerator.colorForName(face.name)),
                    imageUrl = face.avatarUrl,
                    userId = face.userId,
                )
            }
        }
        battery?.let { OwnBatteryBadge(it, name = face?.name ?: label, modifier = Modifier.align(Alignment.TopEnd).offset(x = 10.dp, y = (-6).dp)) }
    }
}

/** Le petit badge de MA batterie : le glyphe teinté et le pourcentage, sur une capsule claire lisible sur toute carte. */
@Composable
private fun OwnBatteryBadge(battery: OwnPinBattery, name: String, modifier: Modifier = Modifier) {
    val description = stringResource(me.meeshy.ui.R.string.battery_a11y, name, battery.level)
    Row(
        modifier = modifier
            .background(Color.White, CircleShape)
            .border(1.dp, battery.tone.color(), CircleShape)
            .padding(horizontal = 5.dp, vertical = 2.dp)
            .clearAndSetSemantics { contentDescription = description },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        BatteryGlyph(BatteryGlyphModel(battery.fill, battery.tone), width = 14.dp)
        Text("${battery.level} %", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = Color(0xFF1F2937))
    }
}

/**
 * MA POSITION, PAR-DESSUS LA CARTE (#21572, #21573, #21574) — iso `UnifiedMapSelfCard`, `ShareMyLocationSheet` et
 * `UnifiedMapLocationSettingsSheet` (iOS). Une seule feuille basse, dont le contenu change : ma fiche (qui me voit, la
 * roue des réglages, « Partager ma position »), la feuille de partage à plusieurs, et les réglages de ce qui part.
 */
@Composable
internal fun OwnLocationSheet(
    panel: OwnLocationPanel,
    state: OwnLocationSharingState,
    onPanel: (OwnLocationPanel) -> Unit,
    onShare: (Set<String>, SharedLocationPrecision, SharedLocationShareDuration) -> Unit,
    onStop: (String) -> Unit,
    onClose: () -> Unit,
) {
    val title = stringResource(
        when (panel) {
            OwnLocationPanel.CARD -> R.string.map_self_title
            OwnLocationPanel.SHARE -> R.string.map_share_title
            OwnLocationPanel.SETTINGS -> R.string.map_self_settings
        },
    )
    MeeshyAnchoredSheet(
        onDismissRequest = { if (panel == OwnLocationPanel.CARD) onClose() else onPanel(OwnLocationPanel.CARD) },
        title = title,
        surface = MeeshyAnchoredSheetSurface.Dark,
        outside = MeeshyAnchoredSheetOutside.PassesThrough,
        trailing = if (panel == OwnLocationPanel.CARD) {
            {
                MeeshyGlassButton(label = stringResource(R.string.map_self_settings), onClick = { onPanel(OwnLocationPanel.SETTINGS) }) { size ->
                    Icon(MeeshyIcons.SettingsFilled, null, Modifier.size(size))
                }
            }
        } else {
            null
        },
    ) {
        Column(
            Modifier.fillMaxWidth().heightIn(max = 520.dp).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            when (panel) {
                OwnLocationPanel.CARD -> OwnCard(
                    state,
                    onShare = { onPanel(OwnLocationPanel.SHARE) },
                    onPerson = { onPanel(OwnLocationPanel.SHARE) },
                    onStopAll = { state.viewers.forEach { onStop(it.userId) } },
                )
                OwnLocationPanel.SHARE -> ShareMine(state, onShare, onStop)
                OwnLocationPanel.SETTINGS -> OwnSharingSettings()
            }
        }
    }
}

@Composable
private fun OwnCard(state: OwnLocationSharingState, onShare: () -> Unit, onPerson: (String) -> Unit, onStopAll: () -> Unit) {
    Text(stringResource(R.string.map_self_viewers_title), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
    if (state.viewers.isEmpty()) {
        Text(stringResource(R.string.map_self_viewers_empty), style = MaterialTheme.typography.bodyMedium)
    }
    state.viewers.forEachIndexed { index, viewer ->
        ViewerRow(viewer, showsDivider = index < state.viewers.lastIndex, onPress = { onPerson(viewer.userId) })
    }
    MeeshyButton(
        title = stringResource(R.string.map_self_share),
        onClick = onShare,
        icon = MeeshyIcons.Share,
        width = MeeshyButtonWidth.Fill,
    )
    if (state.viewers.isNotEmpty()) {
        MeeshyButton(
            title = stringResource(R.string.map_self_stop_all),
            onClick = onStopAll,
            kind = MeeshyButtonKind.Danger,
            width = MeeshyButtonWidth.Fill,
        )
    }
}

/** Une personne qui me voit : son avatar décoré, son nom, ce qu'elle voit, jusqu'à quand, et son cercle. */
@Composable
private fun ViewerRow(viewer: OwnLocationViewer, showsDivider: Boolean, onPress: () -> Unit) {
    val name = viewer.name ?: stringResource(R.string.circles_locations_someone)
    val context = LocalContext.current
    val until = remember(viewer.untilMillis) { DateFormat.getTimeFormat(context).format(Date(viewer.untilMillis)) }
    MeeshyPersonRow(
        title = name,
        subtitle = stringResource(R.string.map_self_viewer_until, stringResource(precisionRes(viewer.precision)), until),
        levelLabel = viewer.circle?.let { circleLabel(it) },
        showsDivider = showsDivider,
        onPress = onPress,
        avatar = { PersonAvatar(name = name, imageUrl = viewer.avatarUrl, presence = rememberPresence(viewer.userId), userId = viewer.userId) },
    )
}

/**
 * LA FEUILLE DE PARTAGE DE MA POSITION (#21572) : qui me voit déjà, sinon mes cercles d'Ami au Sang ; une précision et une
 * durée pour tous ; « Partager » demande la permission puis envoie. Toucher une personne qui me voit déjà règle son partage.
 */
@Composable
private fun ShareMine(
    state: OwnLocationSharingState,
    onShare: (Set<String>, SharedLocationPrecision, SharedLocationShareDuration) -> Unit,
    onStop: (String) -> Unit,
) {
    val someone = stringResource(R.string.circles_locations_someone)
    val candidates = remember(state.viewers, state.links, state.directory, someone) { state.candidates(someone) }
    val sharingWith = remember(state.viewers) { state.viewers.map { it.userId }.toSet() }
    var chosen by rememberSaveable(sharingWith) { mutableStateOf(sharingWith.toList()) }
    var precision by rememberSaveable { mutableStateOf(SharedLocationPrecision.NEIGHBORHOOD) }
    var duration by rememberSaveable { mutableStateOf(SharedLocationShareDuration.ONE_HOUR) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        onShare(chosen.toSet(), precision, duration)
    }
    Text(stringResource(R.string.map_share_people), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
    if (candidates.isEmpty()) Text(stringResource(R.string.map_share_empty), style = MaterialTheme.typography.bodyMedium)
    candidates.forEachIndexed { index, person ->
        CandidateRow(
            person = person,
            isSelected = person.userId in chosen,
            showsDivider = index < candidates.lastIndex,
            onToggle = { chosen = if (person.userId in chosen) chosen - person.userId else chosen + person.userId },
            onStop = if (person.userId in sharingWith) { { onStop(person.userId) } } else null,
        )
    }
    MeeshySegmented(
        label = stringResource(R.string.map_share_precision),
        selected = precision,
        onSelect = { precision = it },
        options = SharedLocationPrecision.entries.map { MeeshySegmentedOption(it, stringResource(precisionRes(it))) },
    )
    MeeshySegmented(
        label = stringResource(R.string.map_share_duration),
        selected = duration,
        onSelect = { duration = it },
        options = listOf(
            MeeshySegmentedOption(SharedLocationShareDuration.ONE_HOUR, stringResource(R.string.map_share_one_hour)),
            MeeshySegmentedOption(SharedLocationShareDuration.EIGHT_HOURS, stringResource(R.string.map_share_eight_hours)),
        ),
    )
    state.problem?.let { Text(stringResource(problemRes(it)), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
    MeeshyButton(
        title = stringResource(R.string.map_share_send),
        onClick = { ask.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) },
        icon = MeeshyIcons.Location,
        width = MeeshyButtonWidth.Fill,
        enabled = chosen.isNotEmpty() && !state.isBusy,
        isPending = state.isBusy,
    )
}

@Composable
private fun CandidateRow(
    person: OwnLocationCandidate,
    isSelected: Boolean,
    showsDivider: Boolean,
    onToggle: () -> Unit,
    onStop: (() -> Unit)?,
) {
    MeeshyPersonRow(
        title = person.name,
        levelLabel = person.circle?.let { circleLabel(it) },
        selection = MeeshyPersonRowSelection.Multiple(isSelected),
        showsDivider = showsDivider,
        onPress = onToggle,
        avatar = { PersonAvatar(name = person.name, imageUrl = person.avatarUrl, presence = rememberPresence(person.userId), userId = person.userId) },
        trailing = onStop?.let { stop ->
            {
                TextButton(onClick = stop) {
                    Text(stringResource(R.string.map_share_stop, person.name), style = MaterialTheme.typography.labelSmall)
                }
            }
        },
    )
}

/** « Montrer ta position réelle ? » : la réponse décide si le partage en attente part. */
@Composable
internal fun ReplacePointQuestion(onConfirm: () -> Unit, onKeep: () -> Unit) {
    AlertDialog(
        onDismissRequest = onKeep,
        title = { Text(stringResource(R.string.map_share_replace_title)) },
        text = { Text(stringResource(R.string.map_share_replace_message)) },
        confirmButton = { TextButton(onClick = onConfirm) { Text(stringResource(R.string.map_share_replace_confirm)) } },
        dismissButton = { TextButton(onClick = onKeep) { Text(stringResource(R.string.map_share_replace_keep)) } },
    )
}

@Composable
private fun circleLabel(level: RelationLevel): String = "${levelIcon(level, null)} ${levelTitle(level, null)}"

private fun precisionRes(precision: SharedLocationPrecision): Int = when (precision) {
    SharedLocationPrecision.EXACT -> R.string.circles_locations_precision_exact
    SharedLocationPrecision.NEIGHBORHOOD -> R.string.circles_locations_precision_neighborhood
    SharedLocationPrecision.CITY -> R.string.circles_locations_precision_city
}

private fun problemRes(problem: SharedLocationShareProblem): Int = when (problem) {
    SharedLocationShareProblem.LocationDenied -> R.string.map_share_denied
    SharedLocationShareProblem.LocationUnavailable -> R.string.map_share_unavailable
    SharedLocationShareProblem.WithdrawalPending -> R.string.map_share_stop_pending
    is SharedLocationShareProblem.ReplacesChosenPoint -> R.string.map_share_replace_title
    is SharedLocationShareProblem.Refused -> R.string.map_share_refused
}

