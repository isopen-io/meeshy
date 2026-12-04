package me.meeshy.app.contacts.circles

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.location.SlippyMap
import me.meeshy.sdk.model.relation.MapDensity
import me.meeshy.sdk.model.relation.MapDensityDiffusion
import me.meeshy.sdk.model.relation.MapDensityTint
import me.meeshy.sdk.model.relation.MapListedPublication
import me.meeshy.sdk.model.relation.MapPublication
import me.meeshy.sdk.model.relation.MapPublicationLink
import me.meeshy.sdk.model.relation.MapPublicationMode
import me.meeshy.sdk.model.relation.PublicationKind
import me.meeshy.ui.component.kit.MeeshyAnchoredSheet
import me.meeshy.ui.component.kit.MeeshyAnchoredSheetOutside
import me.meeshy.ui.component.kit.MeeshyAnchoredSheetSurface
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonKind
import me.meeshy.ui.component.kit.MeeshyMapPin
import me.meeshy.ui.component.kit.MeeshyPersonRow
import me.meeshy.ui.icons.MeeshyIcons

private const val KILOMETERS_PER_DEGREE = 111.32

/**
 * LA DENSITÉ DES PUBLICATIONS (#21570), posée comme le premier marqueur de la carte, centré sur le centre de la vue : elle
 * suit donc la caméra au même pas que les tuiles et reste SOUS les épingles. Chaque cellule diffuse sa couleur en dégradé
 * radial sur trois quarts de cellule (iso `UnifiedMapDensityOverlay`, iOS) ; une cellule masquée se peint en gris neutre.
 */
@Composable
internal fun MapDensityLayer(state: MapPublicationsState, center: GeoPoint, zoom: Int, widthDp: Int, heightDp: Int) {
    val size = state.cellSize ?: return
    val peak = state.peak
    val density = LocalDensity.current.density
    Canvas(Modifier.requiredSize(widthDp.dp, heightDp.dp)) {
        val (cx, cy) = SlippyMap.worldPixel(center, zoom)
        val reachDegrees = size.kilometers / KILOMETERS_PER_DEGREE * MapDensityDiffusion.REACH_IN_CELLS
        state.cells.forEach { cell ->
            val paint = MapDensity.paint(cell, state.enabled, peak) ?: return@forEach
            val tint = MapDensityTint.of(paint)
            val (x, y) = SlippyMap.worldPixel(GeoPoint(cell.cellLat, cell.cellLng), zoom)
            val (ex, _) = SlippyMap.worldPixel(GeoPoint(cell.cellLat, cell.cellLng + reachDegrees), zoom)
            val radius = ((ex - x) * density).toFloat()
            if (radius <= 0f) return@forEach
            val at = Offset(((x - cx) * density).toFloat() + this.size.width / 2f, ((y - cy) * density).toFloat() + this.size.height / 2f)
            val base = Color(tint.red.toFloat(), tint.green.toFloat(), tint.blue.toFloat())
            val stops = MapDensityDiffusion.stops(tint.alpha)
                .map { it.location.toFloat() to base.copy(alpha = it.alpha.toFloat()) }
                .toTypedArray()
            drawCircle(Brush.radialGradient(*stops, center = at, radius = radius), radius = radius, center = at)
        }
    }
}

/** Une publication du cadre, à la couleur de son type ; la toucher l'ouvre. */
@Composable
internal fun PublicationPin(publication: MapPublication, onOpen: () -> Unit) {
    MeeshyMapPin(
        label = stringResource(openRes(publication.kind)),
        tint = kindColor(publication.kind),
        onPress = onOpen,
    ) {
        Icon(kindIcon(publication.kind), null, Modifier.size(18.dp), tint = Color.White)
    }
}

/** Le mode de la couche (densité → épingles → liste) et les types allumés, dans la colonne de la carte. */
@Composable
internal fun MapPublicationsControls(
    state: MapPublicationsState,
    onCycleMode: () -> Unit,
    onToggle: (PublicationKind) -> Unit,
    modifier: Modifier = Modifier,
) {
    val modeTitle = stringResource(modeRes(state.mode))
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        MeeshyGlassButton(
            label = stringResource(R.string.map_publications_mode_a11y, modeTitle),
            onClick = onCycleMode,
        ) { size -> Icon(modeIcon(state.mode), null, Modifier.size(size)) }
        PublicationKind.entries.forEach { kind ->
            MeeshyGlassButton(
                label = stringResource(kindRes(kind)),
                onClick = { onToggle(kind) },
                kind = if (kind in state.enabled) MeeshyGlassButtonKind.Active else null,
            ) { size -> Icon(kindIcon(kind), null, Modifier.size(size), tint = if (kind in state.enabled) kindColor(kind) else Color.Unspecified) }
        }
    }
}

/** Le mode liste : la feuille basse lit les publications du cadre, de la plus proche à la plus lointaine. */
@Composable
internal fun MapPublicationsSheet(state: MapPublicationsState, onOpen: (MapPublication) -> Unit) {
    MeeshyAnchoredSheet(
        onDismissRequest = {},
        title = stringResource(R.string.map_publications_list_title),
        isDragDismissEnabled = false,
        closeLabel = null,
        surface = MeeshyAnchoredSheetSurface.Dark,
        outside = MeeshyAnchoredSheetOutside.PassesThrough,
    ) {
        MapPublicationsList(state, onOpen)
    }
}

/** La liste du cadre : chaque ligne ouvre sa publication. */
@Composable
private fun MapPublicationsList(state: MapPublicationsState, onOpen: (MapPublication) -> Unit) {
    val listed = state.listed
    LazyColumn(Modifier.fillMaxWidth().heightIn(max = 420.dp).padding(bottom = 16.dp)) {
        items(listed, key = { it.publication.id }) { entry ->
            PublicationRow(entry, preview = state.previews[entry.publication.id], onOpen = { onOpen(entry.publication) })
        }
    }
}

@Composable
private fun PublicationRow(entry: MapListedPublication, preview: String?, onOpen: () -> Unit) {
    val kind = stringResource(kindRes(entry.publication.kind))
    MeeshyPersonRow(
        title = preview?.takeIf { it.isNotBlank() } ?: kind,
        subtitle = kind,
        meta = formatDistance(entry.distanceMeters),
        label = stringResource(openRes(entry.publication.kind)),
        onPress = onOpen,
        avatar = {
            Row(Modifier.padding(4.dp)) { Icon(kindIcon(entry.publication.kind), null, Modifier.size(24.dp), tint = kindColor(entry.publication.kind)) }
        },
    )
}

/** Ouvre la publication dans l'application, par le lien que la navigation reçoit déjà. */
internal fun openPublication(context: Context, publication: MapPublication) {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(MapPublicationLink.of(publication)))
        .setPackage(context.packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    try {
        context.startActivity(intent)
    } catch (_: ActivityNotFoundException) {
        // L'application ne reçoit pas ce lien : rien ne s'ouvre plutôt que de planter.
    }
}

@Composable
internal fun rememberOpenPublication(onClose: () -> Unit): (MapPublication) -> Unit {
    val context = LocalContext.current
    return { publication ->
        onClose()
        openPublication(context, publication)
    }
}

internal fun kindColor(kind: PublicationKind): Color {
    val tint = MapDensityTint.color(kind)
    return Color(tint.red.toFloat(), tint.green.toFloat(), tint.blue.toFloat())
}

private fun kindIcon(kind: PublicationKind): ImageVector = when (kind) {
    PublicationKind.POST -> MeeshyIcons.Article
    PublicationKind.REEL -> MeeshyIcons.Movie
    PublicationKind.STORY -> MeeshyIcons.Slideshow
}

private fun kindRes(kind: PublicationKind): Int = when (kind) {
    PublicationKind.POST -> R.string.map_publication_kind_post
    PublicationKind.REEL -> R.string.map_publication_kind_reel
    PublicationKind.STORY -> R.string.map_publication_kind_story
}

private fun openRes(kind: PublicationKind): Int = when (kind) {
    PublicationKind.POST -> R.string.map_publication_open_post
    PublicationKind.REEL -> R.string.map_publication_open_reel
    PublicationKind.STORY -> R.string.map_publication_open_story
}

private fun modeRes(mode: MapPublicationMode): Int = when (mode) {
    MapPublicationMode.DENSITY -> R.string.map_publications_mode_density
    MapPublicationMode.PINS -> R.string.map_publications_mode_pins
    MapPublicationMode.LIST -> R.string.map_publications_mode_list
}

private fun modeIcon(mode: MapPublicationMode): ImageVector = when (mode) {
    MapPublicationMode.DENSITY -> MeeshyIcons.Grain
    MapPublicationMode.PINS -> MeeshyIcons.Location
    MapPublicationMode.LIST -> MeeshyIcons.ListChecklist
}
