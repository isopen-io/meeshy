package me.meeshy.app.contacts.circles

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import me.meeshy.sdk.model.relation.MapZonePin
import me.meeshy.sdk.model.relation.UnifiedMapZonePlacement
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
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
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.SharedLocationsMap
import me.meeshy.sdk.model.relation.UnifiedMapDistance
import me.meeshy.sdk.model.relation.UnifiedMapZoneHeadline
import me.meeshy.sdk.model.relation.UnifiedMapZonePersonRow
import me.meeshy.sdk.model.relation.UnifiedMapZoneRows
import me.meeshy.sdk.model.relation.UnifiedMapZoneTab
import me.meeshy.ui.component.kit.MeeshySegmented
import me.meeshy.ui.component.kit.MeeshySegmentedOption
import me.meeshy.ui.component.kit.MeeshySegmentedRole
import me.meeshy.ui.component.kit.MeeshySegmentedTone
import me.meeshy.ui.accessibility.decorative
import me.meeshy.ui.theme.MeeshyTheme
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

/**
 * LA FEUILLE D'UNE ZONE (#21598, #22648), iso `UnifiedMapZoneSheet` (iOS, vues P3 et P3 bis) : son intitulé (« surtout des
 * réels », une zone mêlée, jamais un compte), puis un choix — ses publications, ou mes amis, mes proches, mon sang, de la
 * personne la plus proche de la zone à la plus éloignée. Un onglet sans personne ne se monte pas, aucune phrase ne dit
 * « aucun » (#21420). Toucher une publication l'ouvre ; toucher une personne la choisit ([onPickPerson]).
 */
@Composable
@Suppress("LongParameterList")
internal fun MapZoneSheet(
    state: MapPublicationsState,
    pins: List<SharedLocationPin>,
    me: GeoPoint?,
    onOpen: (MapPublication) -> Unit,
    onPickPerson: (String) -> Unit,
    onClose: () -> Unit,
    placement: UnifiedMapZonePlacement = UnifiedMapZonePlacement.SHEET,
) {
    state.zone ?: return
    val title = state.zonePlace ?: stringResource(R.string.map_zone_title)
    when (placement) {
        UnifiedMapZonePlacement.PANEL -> MapZonePanel(title, onClose) { MapZoneBody(state, pins, me, onOpen, onPickPerson, title) }
        UnifiedMapZonePlacement.SHEET -> MeeshyAnchoredSheet(
            onDismissRequest = onClose,
            title = title,
            surface = MeeshyAnchoredSheetSurface.Dark,
            outside = MeeshyAnchoredSheetOutside.PassesThrough,
        ) { MapZoneBody(state, pins, me, onOpen, onPickPerson, title) }
    }
}

/**
 * Ce que dit une zone, la même en feuille et en panneau (iso `zoneContent`) : son type dominant, ses onglets (aucun vide),
 * puis ses publications ou les personnes d'un cercle autour d'elle.
 */
@Composable
@Suppress("LongParameterList")
private fun MapZoneBody(
    state: MapPublicationsState,
    pins: List<SharedLocationPin>,
    me: GeoPoint?,
    onOpen: (MapPublication) -> Unit,
    onPickPerson: (String) -> Unit,
    title: String,
) {
    val zone = state.zone ?: return
    val byTab = remember(pins, zone, me) { UnifiedMapZoneRows.byTab(pins, zone.center, me) }
    val tabs = UnifiedMapZoneTab.mounted(byTab)
    var tab by rememberSaveable(zone) { mutableStateOf(UnifiedMapZoneTab.PUBLICATIONS) }
    val shown = tab.takeIf { it in tabs } ?: UnifiedMapZoneTab.PUBLICATIONS
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            text = stringResource(headlineRes(UnifiedMapZoneHeadline.of(zone.cell, state.enabled))),
            style = MaterialTheme.typography.bodyMedium,
            color = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier.padding(horizontal = 16.dp),
        )
        if (tabs.size > 1) {
            MeeshySegmented(
                label = title,
                selected = shown,
                onSelect = { tab = it },
                options = tabs.map { MeeshySegmentedOption(it, stringResource(tabRes(it))) },
                modifier = Modifier.padding(horizontal = 16.dp),
                role = MeeshySegmentedRole.Tabs,
                tone = MeeshySegmentedTone.Theme,
            )
        }
        if (shown == UnifiedMapZoneTab.PUBLICATIONS) {
            PublicationList(state.zoneListed, state.previews, onOpen)
        } else {
            ZonePeople(byTab[shown].orEmpty(), onPickPerson)
        }
    }
}

/**
 * Les personnes d'un cercle autour de la zone : avatar complet, nom, distance à la zone dessous, et en bout de rangée la
 * distance à moi, nue derrière son icône (« (itinéraire) 2,4 km », #24046) ; les toucher les choisit. La voix dit la phrase
 * entière : « Awa, à 2 km de la zone, environ 10 km de moi ».
 */
@Composable
internal fun ZonePeople(rows: List<UnifiedMapZonePersonRow>, onPickPerson: (String) -> Unit) {
    val someone = stringResource(R.string.circles_locations_someone)
    val locale = LocalConfiguration.current.locales[0]
    LazyColumn(Modifier.fillMaxWidth().heightIn(max = 420.dp).padding(bottom = 16.dp)) {
        items(rows, key = { it.userId }) { row ->
            val name = row.name ?: someone
            val pick = { onPickPerson(row.userId) }
            val fromZone = distancePhrase(row.fromZone, R.string.map_zone_from_zone, R.string.map_zone_from_zone_about)
            val fromMe = formatShortDistance(row.fromMe, locale)
            val fromMeSaid = distancePhrase(row.fromMe, R.string.location_map_distance_from_me, R.string.location_map_distance_about)
            val trailing: (@Composable () -> Unit)? = if (fromMe == null) null else { { ZoneDistanceFromMe(fromMe, onPick = pick) } }
            MeeshyPersonRow(
                title = name,
                subtitle = fromZone,
                showsDivider = row.userId != rows.lastOrNull()?.userId,
                label = listOfNotNull(name, fromZone, fromMeSaid).joinToString(", "),
                onPress = pick,
                avatar = { MapPersonAvatar(row.userId, name, row.avatarUrl, row.ring, ZONE_AVATAR_DP, onTap = pick) },
                trailing = trailing,
            )
        }
    }
}

/** « (itinéraire) 2,4 km » en bout de rangée : muette (la rangée dit déjà la phrase), et la toucher choisit la personne. */
@Composable
private fun ZoneDistanceFromMe(shown: String, onPick: () -> Unit) {
    Row(
        modifier = Modifier
            .heightIn(min = ZONE_AVATAR_DP.dp)
            .testTag(ZONE_FROM_ME_TAG)
            .decorative()
            .clickable(onClick = onPick),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Icon(MeeshyIcons.Directions, contentDescription = null, modifier = Modifier.size(14.dp), tint = MeeshyTheme.tokens.textSecondary)
        Text(shown, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = MeeshyTheme.tokens.textSecondary, maxLines = 1)
    }
}

internal const val ZONE_FROM_ME_TAG = "map.zone.row.fromMe"

@Composable
private fun distancePhrase(distance: UnifiedMapDistance, exact: Int, about: Int): String? = when (distance) {
    is UnifiedMapDistance.Exact -> stringResource(exact, formatShortDistance(distance.meters, isApproximate = false))
    is UnifiedMapDistance.Approximate -> stringResource(about, formatShortDistance(distance.meters, isApproximate = true))
    UnifiedMapDistance.Unknown -> null
}

private fun headlineRes(headline: UnifiedMapZoneHeadline): Int = when (headline) {
    UnifiedMapZoneHeadline.Mixed -> R.string.map_zone_headline_mixed
    is UnifiedMapZoneHeadline.Mostly -> when (headline.kind) {
        PublicationKind.POST -> R.string.map_zone_headline_post
        PublicationKind.REEL -> R.string.map_zone_headline_reel
        PublicationKind.STORY -> R.string.map_zone_headline_story
    }
}

private fun tabRes(tab: UnifiedMapZoneTab): Int = when (tab) {
    UnifiedMapZoneTab.PUBLICATIONS -> R.string.map_zone_tab_publications
    UnifiedMapZoneTab.FRIENDS -> R.string.map_zone_tab_friends
    UnifiedMapZoneTab.CLOSE -> R.string.map_zone_tab_close
    UnifiedMapZoneTab.BLOOD -> R.string.map_zone_tab_blood
}

private const val ZONE_AVATAR_DP = 44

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
