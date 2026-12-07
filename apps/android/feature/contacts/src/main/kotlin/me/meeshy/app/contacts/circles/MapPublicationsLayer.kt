package me.meeshy.app.contacts.circles

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import me.meeshy.sdk.model.relation.MapZonePin
import me.meeshy.ui.theme.MeeshyPalette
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
import androidx.compose.ui.draw.alpha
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
import me.meeshy.sdk.model.relation.SharedLocationsMap
import me.meeshy.ui.component.kit.MeeshyAnchoredSheet
import me.meeshy.ui.component.kit.MeeshyAnchoredSheetOutside
import me.meeshy.ui.component.kit.MeeshyAnchoredSheetSurface
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonKind
import me.meeshy.ui.component.kit.MeeshyMapPin
import me.meeshy.ui.component.kit.MeeshyMapPinPrecision
import me.meeshy.ui.component.kit.MeeshyPersonRow
import me.meeshy.ui.icons.MeeshyIcons

private const val KILOMETERS_PER_DEGREE = 111.32

/** Le rayon au-delà duquel la zone d'une ville cesse de grandir : elle reste un lieu, jamais un voile sur l'écran. */
private const val MAX_ZONE_RADIUS_DP = 4_000f

/**
 * LA DENSITÉ DES PUBLICATIONS (#21570), posée comme le premier marqueur de la carte, centré sur le centre de la vue : elle
 * suit donc la caméra au même pas que les tuiles et reste SOUS les épingles. Chaque cellule diffuse sa couleur en dégradé
 * radial sur trois quarts de cellule (iso `UnifiedMapDensityOverlay`, iOS) ; une cellule masquée se peint en gris neutre.
 * L'[opacity] est celle du focus (#22645) : atténuée côté amis derrière des amis localisés, jamais nulle.
 */
@Composable
internal fun MapDensityLayer(
    state: MapPublicationsState,
    center: GeoPoint,
    zoom: Int,
    widthDp: Int,
    heightDp: Int,
    opacity: Float,
    onTap: (GeoPoint) -> Unit,
) {
    val size = state.cellSize ?: return
    val peak = state.peak
    val density = LocalDensity.current.density
    val at by rememberUpdatedState(center to zoom)
    val tapped by rememberUpdatedState(onTap)
    val touch = Modifier.pointerInput(Unit) {
        detectTapWithoutConsuming { offset ->
            val dx = (offset.x - this.size.width / 2f) / density
            val dy = (offset.y - this.size.height / 2f) / density
            tapped(SlippyMap.panned(at.first, -dx.toDouble(), -dy.toDouble(), at.second))
        }
    }
    Canvas(Modifier.requiredSize(widthDp.dp, heightDp.dp).alpha(opacity).then(touch)) {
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

/**
 * Un toucher bref sur la nappe, sans rien consommer : le glisser et le pincement restent à la carte, qui écoute le même
 * geste ; seul un toucher qui ne s'est pas déplacé désigne une zone.
 */
private suspend fun PointerInputScope.detectTapWithoutConsuming(onTap: (Offset) -> Unit) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false)
        var moved = false
        while (true) {
            val event = awaitPointerEvent()
            if (event.changes.size > 1) moved = true
            val change = event.changes.firstOrNull { it.id == down.id } ?: break
            if ((change.position - down.position).getDistance() > viewConfiguration.touchSlop) moved = true
            if (!change.pressed) {
                if (!moved) onTap(change.position)
                break
            }
        }
    }
}

/** UNE ÉPINGLE DE ZONE (#21599) : le nombre de publications des types allumés, sans chiffre sans compte ; elle ouvre la zone. */
@Composable
internal fun ZonePin(pin: MapZonePin, onOpen: () -> Unit) {
    MeeshyMapPin(
        label = pin.count?.let { stringResource(R.string.map_publications_stacked, it) } ?: stringResource(R.string.map_zone_open),
        tint = MeeshyPalette.Indigo500,
        onPress = onOpen,
    ) {
        val count = pin.count
        if (count != null) {
            Text(count.toString(), color = Color.White, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge)
        } else {
            Icon(MeeshyIcons.Grain, null, Modifier.size(18.dp), tint = Color.White)
        }
    }
}

/** LA FEUILLE D'UNE ZONE (#21598) : ses publications, de la plus proche de son centre à la plus lointaine. */
@Composable
internal fun MapZoneSheet(state: MapPublicationsState, onOpen: (MapPublication) -> Unit, onClose: () -> Unit) {
    MeeshyAnchoredSheet(
        onDismissRequest = onClose,
        title = stringResource(R.string.map_zone_title),
        surface = MeeshyAnchoredSheetSurface.Dark,
        outside = MeeshyAnchoredSheetOutside.PassesThrough,
    ) {
        PublicationList(state.zoneListed, state.previews, onOpen)
    }
}

/**
 * Une publication du cadre, à la couleur de son type ; la toucher l'ouvre. Placée par son LIEU, une épingle précise ;
 * placée par sa VILLE d'origine (`geoSource = ORIGIN`), une zone diffuse au rayon de la cellule et le nom de la ville
 * dessous — jamais une pointe qui prétendrait un endroit exact.
 */
@Composable
internal fun PublicationPin(publication: MapPublication, zoom: Int, onOpen: () -> Unit) {
    val open = stringResource(openRes(publication.kind))
    val zoneRadius = publication.zoneRadiusMeters
    val precision = if (zoneRadius == null) {
        MeeshyMapPinPrecision.Exact
    } else {
        MeeshyMapPinPrecision.Wide(
            SharedLocationsMap.radiusPixels(zoneRadius, publication.point.latitude, zoom, SlippyMap.TILE_SIZE)
                .toFloat()
                .coerceAtMost(MAX_ZONE_RADIUS_DP),
        )
    }
    val city = publication.zoneLabel
    MeeshyMapPin(
        label = city?.let { "$open · $it" } ?: open,
        tint = kindColor(publication.kind),
        precision = precision,
        caption = city,
        onPress = onOpen,
    ) {
        Icon(kindIcon(publication.kind), null, Modifier.size(18.dp), tint = Color.White)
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
        PublicationList(state.listed, state.previews, onOpen)
    }
}

/** Une liste de publications : chaque ligne ouvre la sienne. */
@Composable
private fun PublicationList(listed: List<MapListedPublication>, previews: Map<String, String>, onOpen: (MapPublication) -> Unit) {
    LazyColumn(Modifier.fillMaxWidth().heightIn(max = 420.dp).padding(bottom = 16.dp)) {
        items(listed, key = { it.publication.id }) { entry ->
            PublicationRow(entry, preview = previews[entry.publication.id], onOpen = { onOpen(entry.publication) })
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

internal fun kindRes(kind: PublicationKind): Int = when (kind) {
    PublicationKind.POST -> R.string.map_publication_kind_post
    PublicationKind.REEL -> R.string.map_publication_kind_reel
    PublicationKind.STORY -> R.string.map_publication_kind_story
}

private fun openRes(kind: PublicationKind): Int = when (kind) {
    PublicationKind.POST -> R.string.map_publication_open_post
    PublicationKind.REEL -> R.string.map_publication_open_reel
    PublicationKind.STORY -> R.string.map_publication_open_story
}

internal fun modeRes(mode: MapPublicationMode): Int = when (mode) {
    MapPublicationMode.DENSITY -> R.string.map_publications_mode_density
    MapPublicationMode.PINS -> R.string.map_publications_mode_pins
    MapPublicationMode.LIST -> R.string.map_publications_mode_list
}

internal fun modeIcon(mode: MapPublicationMode): ImageVector = when (mode) {
    MapPublicationMode.DENSITY -> MeeshyIcons.Grain
    MapPublicationMode.PINS -> MeeshyIcons.Location
    MapPublicationMode.LIST -> MeeshyIcons.ListChecklist
}
