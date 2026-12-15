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
import me.meeshy.sdk.model.relation.UnifiedMapDensity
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
import me.meeshy.ui.component.kit.MeeshyPersonRowSize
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
 * LE PARTAGE ET LES RÉGLAGES DE MA POSITION (#21572, #21574) — iso `ShareMyLocationSheet` et `UnifiedMapLocationSettingsSheet`
 * (iOS). Ma carte de configuration, elle, est posée sur la carte (`OwnLocationCard`) ; la fermer ici y revient.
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
    ) {
        val frame = Modifier.fillMaxWidth().heightIn(max = 520.dp)
        val inset = Modifier.padding(horizontal = 16.dp).padding(bottom = 16.dp)
        when (panel) {
            OwnLocationPanel.CARD -> Unit
            OwnLocationPanel.SHARE -> ShareMine(state, onShare, onStop, frame.then(inset))
            OwnLocationPanel.SETTINGS -> Column(
                frame.verticalScroll(rememberScrollState()).then(inset),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) { OwnSharingSettings() }
        }
    }
}

/**
 * Une personne qui me voit, en rangée dense (52 dp, avatar de 36 ; #24074) : son avatar, qui porte déjà son cercle, son nom,
 * ce qu'elle voit et jusqu'à quand. Le cercle ne s'écrit plus à côté de l'avatar ; la voix le garde.
 */
@Composable
internal fun ViewerRow(viewer: OwnLocationViewer, showsDivider: Boolean, onPress: () -> Unit) {
    val name = viewer.name ?: stringResource(R.string.circles_locations_someone)
    val context = LocalContext.current
    val until = remember(viewer.untilMillis) { DateFormat.getTimeFormat(context).format(Date(viewer.untilMillis)) }
    val shown = stringResource(R.string.map_self_viewer_until, stringResource(precisionRes(viewer.precision)), until)
    MeeshyPersonRow(
        title = name,
        subtitle = shown,
        size = MeeshyPersonRowSize.Compact,
        showsDivider = showsDivider,
        label = listOfNotNull(name, viewer.circle?.let { circleLabel(it) }, shown).joinToString(", "),
        onPress = onPress,
        avatar = { MapPersonAvatar(viewer.userId, name, viewer.avatarUrl, ring = null, sizeDp = UnifiedMapDensity.ROW_AVATAR_DP, onTap = onPress) },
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
internal fun circleLabel(level: RelationLevel): String = "${levelIcon(level, null)} ${levelTitle(level, null)}"

internal fun precisionRes(precision: SharedLocationPrecision): Int = when (precision) {
    SharedLocationPrecision.EXACT -> R.string.circles_locations_precision_exact
    SharedLocationPrecision.NEIGHBORHOOD -> R.string.circles_locations_precision_neighborhood
    SharedLocationPrecision.CITY -> R.string.circles_locations_precision_city
}

internal fun problemRes(problem: SharedLocationShareProblem): Int = when (problem) {
    SharedLocationShareProblem.LocationDenied -> R.string.map_share_denied
    SharedLocationShareProblem.LocationUnavailable -> R.string.map_share_unavailable
    SharedLocationShareProblem.WithdrawalPending -> R.string.map_share_stop_pending
    is SharedLocationShareProblem.ReplacesChosenPoint -> R.string.map_share_replace_title
    is SharedLocationShareProblem.Refused -> R.string.map_share_refused
}

