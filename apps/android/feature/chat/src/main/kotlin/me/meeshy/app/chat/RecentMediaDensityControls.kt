package me.meeshy.app.chat

import android.content.Context
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.RecentMediaDensity
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Combien d'images par rangée, gardé d'une ouverture à l'autre ; pendant un pincement, le palier que les doigts tiennent. */
@Stable
internal class RecentMediaDensityState(private val read: () -> Int, private val write: (Int) -> Unit) {
    private var settled by mutableIntStateOf(RecentMediaDensity.stored(read()))
    private var scale by mutableFloatStateOf(1f)
    private var anchor: Pair<Int, Int>? = null

    val columns: Int get() = RecentMediaDensity.columns(settled, scale)

    /** Un bouton n'a pas d'image sous les doigts : la grille reste où elle est. */
    fun choose(columns: Int) {
        anchor = null
        settle(columns)
    }

    private fun settle(columns: Int) {
        val next = RecentMediaDensity.clamped(columns)
        if (next == settled) return
        settled = next
        write(next)
    }

    /** [index], sous les doigts, reste à [top] pixels du haut de la grille à chaque palier franchi. */
    fun pinchStarted(index: Int?, top: Int) {
        anchor = index?.let { it to top }
    }

    fun pinched(zoom: Float) {
        scale *= zoom
    }

    fun pinchEnded() {
        val landed = columns
        scale = 1f
        settle(landed)
    }

    suspend fun keepAnchor(grid: LazyGridState) {
        anchor?.let { (index, top) -> grid.scrollToItem(index, -top) }
    }
}

@Composable
internal fun rememberRecentMediaDensity(): RecentMediaDensityState {
    val context = LocalContext.current
    return remember(context) {
        val kept = context.applicationContext.getSharedPreferences("meeshy_composer_gallery", Context.MODE_PRIVATE)
        RecentMediaDensityState(read = { kept.getInt("columns", 0) }, write = { kept.edit().putInt("columns", it).apply() })
    }
}

/** Deux doigts règlent la densité ; un seul défile. Le geste est pris avant la grille, qui ne bouge donc pas dessous. */
internal fun Modifier.pinchesDensity(density: RecentMediaDensityState, grid: LazyGridState): Modifier = pointerInput(density, grid) {
    awaitEachGesture {
        awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        var pinching = false
        try {
            while (true) {
                val event = awaitPointerEvent(PointerEventPass.Initial)
                if (event.changes.none { it.pressed }) break
                if (event.changes.count { it.pressed } < 2 && !pinching) continue
                if (!pinching) {
                    pinching = true
                    val under = grid.itemAt(event.calculateCentroid(useCurrent = true))
                    density.pinchStarted(under?.first, under?.second ?: 0)
                }
                density.pinched(event.calculateZoom())
                event.changes.forEach { it.consume() }
            }
        } finally {
            if (pinching) density.pinchEnded()
        }
    }
}

private fun LazyGridState.itemAt(point: Offset): Pair<Int, Int>? = layoutInfo.visibleItemsInfo
    .minByOrNull { item ->
        val x = item.offset.x + item.size.width / 2f - point.x
        val y = item.offset.y + item.size.height / 2f - point.y
        x * x + y * y
    }
    ?.let { it.index to it.offset.y }

@Composable
internal fun KeepPinchAnchorEffect(density: RecentMediaDensityState, grid: LazyGridState) {
    LaunchedEffect(density.columns) { density.keepAnchor(grid) }
}

/** « − [ ] + » (#25161, iOS `RecentMediaGridBand`) : moins d'images, la taille d'origine, plus d'images. */
@Composable
internal fun RecentMediaDensityBar(density: RecentMediaDensityState, modifier: Modifier = Modifier) {
    val columns = density.columns
    val value = stringResource(R.string.composer_gallery_density_value, columns)
    Row(
        modifier = modifier.padding(horizontal = MeeshySpacing.xs).semantics { stateDescription = value },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        DensityButton(stringResource(R.string.composer_gallery_fewerImages), RecentMediaDensity.offersFewer(columns), MeeshyIcons.Remove) {
            density.choose(RecentMediaDensity.fewer(columns))
        }
        DensityButton(stringResource(R.string.composer_gallery_density_standard), RecentMediaDensity.offersStandard(columns), icon = null) {
            density.choose(RecentMediaDensity.STANDARD)
        }
        DensityButton(stringResource(R.string.composer_gallery_moreImages), RecentMediaDensity.offersMore(columns), MeeshyIcons.Add) {
            density.choose(RecentMediaDensity.more(columns))
        }
    }
}

/** Au bout de la plage, le bouton reste à sa place, éteint : la densité, elle, existe toujours. */
@Composable
private fun DensityButton(label: String, enabled: Boolean, icon: ImageVector?, onClick: () -> Unit) {
    val tint = MeeshyTheme.tokens.textPrimary.copy(alpha = if (enabled) 1f else 0.4f)
    Box(
        modifier = Modifier
            .size(48.dp)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(18.dp))
        } else {
            Text("[ ]", color = tint, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace)
        }
    }
}
