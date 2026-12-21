package me.meeshy.app.contacts.circles

import android.text.format.DateUtils
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import me.meeshy.sdk.model.relation.CircleLevelIcons
import me.meeshy.ui.component.circles.tint
import me.meeshy.ui.component.circles.titleRes
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.location.SlippyMap
import me.meeshy.sdk.model.relation.SharedLocationBounds
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.SharedLocationsFan
import me.meeshy.sdk.model.relation.SharedLocationsMap
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonSize
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.component.location.TileMapView
import me.meeshy.ui.component.meeshyPresenceDotColor
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme

private val MAP_HEIGHT = 240.dp
private val PIN_SIZE = 32.dp

/** Deux épingles plus proches que leur diamètre, plus une marge, s’écartent en éventail (iso iOS `selectedDiameter + 4`). */
private const val FAN_DISTANCE_DP: Double = 32.0 + 4.0
private const val MAX_BLUR_RADIUS_DP = 4_000f

/**
 * La section « Positions partagées avec toi » de « Mes cercles » (#16985, iso `SharedLocationsMapSection.swift` #16983 et
 * de l'onglet Cercles du web #16984) : une carte qui ne se montre que si quelqu'un me partage sa position, chaque épingle
 * posée là où le serveur l'a servie, entourée du cercle de flou que son émetteur a choisi.
 *
 * La carte est `TileMapView`, la carte à tuiles du dépôt (celle des messages de position) : aucune seconde carte.
 */
@Composable
fun SharedLocationsMapSection(viewModel: SharedLocationsMapViewModel = hiltViewModel()) {
    val pins by viewModel.pins.collectAsStateWithLifecycle()
    LaunchedEffect(viewModel) { viewModel.appeared() }
    var isMapOpen by rememberSaveable { mutableStateOf(false) }
    if (pins.isEmpty()) return

    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Header(count = pins.size)
        SharedLocationsMapView(pins = pins, onViewportChange = viewModel::regionChanged)
        MeeshyButton(
            title = stringResource(R.string.location_map_nearby_open),
            onClick = { isMapOpen = true },
            icon = MeeshyIcons.Map,
            kind = MeeshyButtonKind.Tinted,
            size = MeeshyButtonSize.S44,
            width = MeeshyButtonWidth.Fill,
        )
        Text(
            text = stringResource(R.string.circles_locations_footnote),
            style = MaterialTheme.typography.bodySmall,
            color = MeeshyTheme.tokens.textMuted,
        )
    }
    if (isMapOpen) LocationMapDialog(focusUserId = null, displayName = null, onClose = { isMapOpen = false })
}

@Composable
private fun Header(count: Int) {
    val title = stringResource(R.string.circles_locations_title)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.clearAndSetSemantics {
            heading()
            contentDescription = "$title, $count"
        },
    ) {
        Icon(MeeshyIcons.LocationFilled, contentDescription = null, tint = MeeshyPalette.Indigo500, modifier = Modifier.size(18.dp))
        Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = MeeshyTheme.tokens.textPrimary)
        Text("$count", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = MeeshyTheme.tokens.textMuted)
    }
}

@Composable
private fun SharedLocationsMapView(
    pins: List<SharedLocationPin>,
    onViewportChange: (SharedLocationBounds?) -> Unit,
) {
    val mapLabel = stringResource(R.string.circles_locations_map)
    BoxWithConstraints(
        modifier = Modifier
            .fillMaxWidth()
            .height(MAP_HEIGHT)
            .clip(RoundedCornerShape(16.dp))
            .semantics { contentDescription = mapLabel },
    ) {
        val widthDp = maxWidth.value.toInt()
        val heightDp = maxHeight.value.toInt()
        var fitted by remember { mutableStateOf(false) }
        var center by remember { mutableStateOf(pins.first().point) }
        var zoom by remember { mutableIntStateOf(SharedLocationsMap.SINGLE_PIN_ZOOM) }
        LaunchedEffect(widthDp, heightDp) {
            if (fitted || widthDp <= 0) return@LaunchedEffect
            SharedLocationsMap.fit(pins.map { it.point }, widthDp, heightDp, SlippyMap.TILE_SIZE)?.let { (point, level) ->
                center = point
                zoom = level
                fitted = true
            }
        }
        LaunchedEffect(center, zoom, widthDp, heightDp) {
            if (fitted) onViewportChange(SharedLocationsMap.viewport(center, zoom, widthDp, heightDp, SlippyMap.TILE_SIZE))
        }
        val placed = remember(pins, zoom) {
            val at = SharedLocationsFan.place(pins.map { it.userId to it.point }, zoom, SlippyMap.TILE_SIZE, FAN_DISTANCE_DP)
            pins.map { (at[it.userId] ?: it.point) to it }
        }
        val byPoint = remember(placed) { placed.toMap() }
        val now = rememberNowMillis()
        TileMapView(
            center = center,
            zoom = zoom,
            interactive = true,
            onCenterChange = { center = it },
            onZoomChange = { zoom = it },
            markers = placed.map { it.first },
            marker = { point -> byPoint[point]?.let { Pin(it, zoom, now) } },
            modifier = Modifier.fillMaxWidth().height(MAP_HEIGHT),
        )
    }
}

@Composable
private fun Pin(pin: SharedLocationPin, zoom: Int, nowMillis: Long, modifier: Modifier = Modifier) {
    val level = pin.circle?.level
    val tint = level?.tint() ?: meeshyPresenceDotColor(rememberPresence(pin.userId)) ?: MeeshyPalette.Indigo500
    val radiusDp = SharedLocationsMap.radiusPixels(pin.radiusMeters, pin.point.latitude, zoom, SlippyMap.TILE_SIZE)
        .toFloat()
        .coerceAtMost(MAX_BLUR_RADIUS_DP)
    val label = pinLabel(pin, nowMillis)
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .size(PIN_SIZE)
            .drawBehind {
                val radius = radiusDp.dp.toPx()
                drawCircle(MeeshyPalette.Indigo500.copy(alpha = 0.14f), radius, Offset(size.width / 2, size.height / 2))
                drawCircle(
                    MeeshyPalette.Indigo500.copy(alpha = 0.45f),
                    radius,
                    Offset(size.width / 2, size.height / 2),
                    style = Stroke(width = 1.dp.toPx()),
                )
            }
            .clearAndSetSemantics { contentDescription = label },
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.size(PIN_SIZE).clip(CircleShape).background(tint),
        ) {
            Text(
                level?.let(CircleLevelIcons::of) ?: pin.initials,
                color = Color.White,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.Bold,
            )
        }
        pin.drawnMotion(nowMillis)?.let { motion ->
            LocationMotionBadge(motion, Modifier.align(Alignment.BottomEnd).offset(x = 4.dp, y = 4.dp))
        }
    }
}

/**
 * « nom, cercle, précision · jusqu'à HH:MM » — ce que TalkBack lit d'une épingle, iso `SharedLocationPin.accessibilityLabel`.
 * Le cercle (#17013) n'est dit que s'il est servi : sans lui, l'épingle reste neutre.
 */
@Composable
internal fun pinLabel(pin: SharedLocationPin, nowMillis: Long): String {
    val context = LocalContext.current
    val name = pin.name ?: stringResource(R.string.circles_locations_someone)
    val precision = stringResource(
        when (pin.precision) {
            SharedLocationPrecision.EXACT -> R.string.circles_locations_precision_exact
            SharedLocationPrecision.NEIGHBORHOOD -> R.string.circles_locations_precision_neighborhood
            SharedLocationPrecision.CITY -> R.string.circles_locations_precision_city
        },
    )
    val until = stringResource(
        R.string.circles_locations_pin_until,
        DateUtils.formatDateTime(context, pin.deadlineMillis, DateUtils.FORMAT_SHOW_TIME),
    )
    val circle = pin.circle?.let { stringResource(it.level.titleRes()) }
    val arrival = pin.shownArrival(nowMillis)?.let { arrivalText(it) }
    return listOfNotNull(name, circle, "$precision · $until", motionWord(pin, nowMillis), arrival).joinToString(", ")
}

