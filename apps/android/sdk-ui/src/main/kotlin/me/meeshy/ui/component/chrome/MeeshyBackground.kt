package me.meeshy.ui.component.chrome

import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.unit.toIntSize
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.chrome.GLASS_BLUR_MIN_SDK
import me.meeshy.ui.theme.MeeshyGradients
import me.meeshy.ui.theme.ThemePalette
import me.meeshy.ui.theme.MeeshyTheme

/**
 * The root background of every top-level screen — the Meeshy gradient plus a few
 * four soft ambient orbs (300/350/250/200 dp, iOS `ThemePalette.ambientOrbs`), the port of iOS `RootView` (parity plan §4.1). Wrap a screen's
 * content in this and make the `Scaffold` container transparent so the gradient
 * shows through.
 *
 * Orbs are [ambientGlow] halos, matching iOS `blur(radius: size*0.25)`: the system blur from API 31,
 * the same profile painted as a radial fade below it — never a sharp disc (#21931).
 */
@Composable
fun MeeshyBackground(
    modifier: Modifier = Modifier,
    ambient: @Composable BoxScope.(isDark: Boolean) -> Unit = { AmbientOrbs(it) },
    content: @Composable BoxScope.() -> Unit,
) {
    val dark = MeeshyTheme.isDark
    if (Build.VERSION.SDK_INT < GLASS_BLUR_MIN_SDK) {
        BackgroundStack(modifier, Modifier, dark, ambient, content)
        return
    }
    val layer = rememberGraphicsLayer()
    val backdrop = remember(layer) { GlassBackdrop(layer) }
    CompositionLocalProvider(LocalGlassBackdrop provides backdrop) {
        BackgroundStack(
            modifier = modifier.onGloballyPositioned { backdrop.origin = it.positionInWindow() },
            recording = Modifier.drawWithContent {
                layer.record(this, layoutDirection, size.toIntSize()) { this@drawWithContent.drawContent() }
                drawLayer(layer)
            },
            dark = dark,
            ambient = ambient,
            content = content,
        )
    }
}

/**
 * Le dégradé, ses halos et l'écran posé dessus. [recording] n'enregistre le fond que là où un verre sait le
 * flouter (API 31 et plus) : en dessous, le verre est opaque et aucun `GraphicsLayer` n'est créé, car Compose 1.7
 * persiste chaque calque par un second rendu matériel (`ImageReader`) qui, sur Android 9, laissait des nœuds du fil
 * figés sur leur ancienne image (#21988, #21967).
 */
@Composable
private fun BackgroundStack(
    modifier: Modifier,
    recording: Modifier,
    dark: Boolean,
    ambient: @Composable BoxScope.(isDark: Boolean) -> Unit,
    content: @Composable BoxScope.() -> Unit,
) {
    Box(modifier.fillMaxSize()) {
        Box(
            Modifier
                .fillMaxSize()
                .then(recording)
                .background(MeeshyGradients.mainBackground(dark)),
        ) {
            ambient(dark)
        }
        content()
    }
}

@Composable
private fun BoxScope.AmbientOrbs(dark: Boolean) {
    ThemePalette.ambientOrbsFor(dark).forEach { orb ->
        Orb(
            color = orb.color,
            size = orb.sizeDp.dp,
            modifier = Modifier.align(Alignment.Center).offset(x = orb.offsetXDp.dp, y = orb.offsetYDp.dp),
        )
    }
}

@Composable
private fun Orb(color: Color, size: Dp, modifier: Modifier) {
    Box(
        modifier
            .size(size)
            .ambientGlow(color, size * 0.25f),
    )
}
