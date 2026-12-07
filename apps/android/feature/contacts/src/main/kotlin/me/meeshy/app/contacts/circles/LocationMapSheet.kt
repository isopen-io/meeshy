package me.meeshy.app.contacts.circles

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import java.util.Locale
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.SharedLocationWindow
import me.meeshy.ui.component.kit.MeeshyActionGrid
import me.meeshy.ui.component.kit.MeeshyAnchoredSheet
import me.meeshy.ui.component.kit.MeeshyAnchoredSheetOutside
import me.meeshy.ui.component.kit.MeeshyAnchoredSheetSurface
import me.meeshy.ui.component.kit.MeeshyLabeledAction
import me.meeshy.ui.component.kit.MeeshyLabeledActionSize
import me.meeshy.ui.component.kit.MeeshyStateBlock
import me.meeshy.ui.component.kit.MeeshyStateBlockKind
import me.meeshy.ui.component.kit.MeeshyStateBlockSize
import me.meeshy.ui.component.kit.MeeshyStateArt
import me.meeshy.ui.icons.MeeshyIcons

/**
 * LA FEUILLE BASSE de la carte (#18890) : la fiche de la personne regardée ([PersonLocationCard], iso iOS #22517), ou un
 * vide dessiné quand la personne attendue ne partage pas. Sans personne choisie, aucune feuille : le rail
 * de la carte unifiée tient l'index des personnes (#21929). La feuille
 * est opaque et ancrée (K15) ; le toucher hors d'elle traverse jusqu'à la carte.
 */
@Composable
@Suppress("LongParameterList")
internal fun LocationMapSheet(
    focusUserId: String?,
    displayName: String?,
    selected: SharedLocationPin?,
    updatedAtMillis: Long?,
    own: GeoPoint?,
    actions: LocationMapActions,
    onDirections: (String) -> Unit,
    onAuthorizeLocation: (() -> Unit)?,
    onClose: () -> Unit,
) {
    val label = selected?.name ?: displayName ?: stringResource(R.string.circles_locations_title)
    MeeshyAnchoredSheet(
        onDismissRequest = onClose,
        accessibilityLabel = label,
        isDragDismissEnabled = false,
        closeLabel = null,
        surface = MeeshyAnchoredSheetSurface.Dark,
        outside = MeeshyAnchoredSheetOutside.PassesThrough,
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 16.dp)) {
            when {
                selected != null -> PersonLocationCard(selected, updatedAtMillis, own, actions, onDirections, onAuthorizeLocation)
                else -> NotSharing(displayName.orEmpty(), actions.onShareMine)
            }
        }
    }
}

/** « 42 min restantes », « 3 h 05 restantes » : le temps de partage qu'il reste. */
@Composable
internal fun remainingText(window: SharedLocationWindow): String {
    val minutes = window.remainingMinutes
    return if (minutes < 60) {
        stringResource(R.string.location_map_remaining_minutes, minutes)
    } else {
        stringResource(R.string.location_map_remaining_hours, minutes / 60, minutes % 60)
    }
}

@Composable
private fun NotSharing(name: String, onShareMine: (() -> Unit)?) {
    MeeshyStateBlock(
        kind = MeeshyStateBlockKind.Empty,
        title = stringResource(R.string.location_map_not_sharing, name),
        message = stringResource(R.string.location_map_not_sharing_message),
        glyph = MeeshyIcons.LocationOff,
        art = MeeshyStateArt.Glyph,
        size = MeeshyStateBlockSize.Compact,
    )
    onShareMine?.let { share ->
        val tiles = buildList<@Composable (MeeshyLabeledActionSize) -> Unit> {
            add { size ->
                MeeshyLabeledAction(stringResource(R.string.location_map_share_mine), MeeshyIcons.Location, onClick = share, size = size)
            }
        }
        MeeshyActionGrid(actions = tiles)
    }
}

/** Une distance qui se lit d'un coup d'œil : « 850 m », « 2,4 km » selon la langue. */
internal fun formatDistance(meters: Double, locale: Locale = Locale.getDefault()): String =
    if (meters < 1_000) String.format(locale, "%d m", meters.toInt()) else String.format(locale, "%.1f km", meters / 1_000)
