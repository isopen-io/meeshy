package me.meeshy.app.chat.export

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipRow
import me.meeshy.ui.component.kit.MeeshyChipRowLayout
import me.meeshy.ui.component.kit.MeeshyChipRowMode
import me.meeshy.ui.component.kit.MeeshyChipRowSurface
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Une famille de puces ; [onTap] reçoit la puce touchée, l'atelier en déduit le nouveau choix. */
internal class ChipGroup<T>(
    val label: String,
    val chips: List<MeeshyChip<T>>,
    val selection: Set<T>,
    val mode: MeeshyChipRowMode = MeeshyChipRowMode.Single,
    val onTap: (T) -> Unit,
)

/** LA rangée de réglages : une seule ligne qui défile, un filet vertical entre deux familles, jamais de titre. */
@Composable
internal fun ImagerStrip(items: List<@Composable () -> Unit>) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xxs),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.smPlus),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        items.forEachIndexed { index, item ->
            if (index > 0) Box(Modifier.width(1.dp).height(24.dp).background(MeeshyTheme.tokens.hairline))
            item()
        }
    }
}

@Composable
internal fun ImagerStrip(vararg groups: ChipGroup<*>) {
    val shown = groups.filter { it.chips.isNotEmpty() }
    if (shown.size == 1) ImagerChips(shown.first(), scrolls = true) else ImagerStrip(shown.map { group -> { ImagerChips(group) } })
}

/** [scrolls] : la famille occupe la rangée seule et se cale sur son choix ; sinon c'est la rangée entière qui défile. */
@Composable
internal fun <T> ImagerChips(group: ChipGroup<T>, scrolls: Boolean = false) {
    MeeshyChipRow(
        chips = group.chips,
        selection = group.selection,
        label = group.label,
        onChange = { _, tapped -> group.onTap(tapped) },
        onAction = group.onTap,
        mode = group.mode,
        layout = if (scrolls) MeeshyChipRowLayout.Scroll else MeeshyChipRowLayout.Wrap,
        surface = MeeshyChipRowSurface.Theme,
        inset = if (scrolls) MeeshySpacing.lg else 0.dp,
    )
}

/** Une liaison telle qu'elle se pose entre deux voix, aux couleurs de la palette. */
@Composable
internal fun ConnectorSketch(link: CardLinkId, palette: CardPaletteId) {
    val ops = remember(link, palette) { CardConnector.sketch(link, palette.palette) }
    val fonts = remember { CardRenderer.Fonts() }
    Box(contentAlignment = Alignment.Center) {
        CardSwatch(palette.palette, Modifier.size(56.dp), RoundedCornerShape(14.dp), dot = false)
        Canvas(Modifier.size(50.dp)) {
            val scale = size.width / CardConnector.SKETCH_SIDE.toFloat()
            drawIntoCanvas { canvas ->
                val native = canvas.nativeCanvas
                native.save()
                native.scale(scale, scale)
                CardRenderer.paintOps(native, ops, palette.palette, fonts)
                native.restore()
            }
        }
    }
}

/** Un visuel, depuis les pixels déjà chargés pour la carte ; retiré, il s'estompe sous un œil barré. */
@Composable
internal fun VisualThumb(picture: android.graphics.Bitmap?, dimmed: Boolean = false) {
    val image = remember(picture) { picture?.asImageBitmap() }
    Box(Modifier.size(56.dp).clip(RoundedCornerShape(14.dp)), contentAlignment = Alignment.Center) {
        image?.let {
            Image(it, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.size(56.dp).alpha(if (dimmed) 0.35f else 1f))
        }
        if (dimmed) Icon(MeeshyIcons.EyeOff, contentDescription = null, tint = MeeshyTheme.tokens.textPrimary, modifier = Modifier.size(20.dp))
    }
}
