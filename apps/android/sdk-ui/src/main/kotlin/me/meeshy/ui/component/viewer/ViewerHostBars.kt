package me.meeshy.ui.component.viewer

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Color
import android.os.Build
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import me.meeshy.ui.component.chrome.StatusBarIconsOverDark

/**
 * **Sous Android 9 et 10, la fenêtre d'un dialogue ne descend pas sous les barres système** (#21926, mesuré sur le S8,
 * API 28) : malgré `FLAG_LAYOUT_NO_LIMITS`, son cadre s'arrête sous la barre d'état et au-dessus de la barre de
 * navigation, et ce qu'on y voit est l'ACTIVITÉ — le fil, son composeur — sous des icônes sombres. Ce que la visionneuse
 * ne peut pas couvrir, l'activité le peint : ses deux barres passent au noir et leurs icônes au clair, le temps que la
 * visionneuse est montée, puis reprennent ce qu'elles étaient.
 */
internal object ViewerHostBars {
    fun paintsHostBars(sdkInt: Int): Boolean = sdkInt < Build.VERSION_CODES.R
}

@Composable
internal fun HostBarsBlackUnderViewer() {
    if (!ViewerHostBars.paintsHostBars(Build.VERSION.SDK_INT)) return
    StatusBarIconsOverDark()
    val view = LocalView.current
    val window = view.context.findHostActivity()?.window ?: return
    DisposableEffect(window) {
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        @Suppress("DEPRECATION")
        val statusBefore = window.statusBarColor
        @Suppress("DEPRECATION")
        val navigationBefore = window.navigationBarColor
        val lightNavigationBefore = controller.isAppearanceLightNavigationBars
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.BLACK
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.BLACK
        controller.isAppearanceLightNavigationBars = false
        onDispose {
            @Suppress("DEPRECATION")
            window.statusBarColor = statusBefore
            @Suppress("DEPRECATION")
            window.navigationBarColor = navigationBefore
            controller.isAppearanceLightNavigationBars = lightNavigationBefore
        }
    }
}

private tailrec fun Context.findHostActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findHostActivity()
    else -> null
}

/** La fenêtre d'une visionneuse couvre l'écran entier, barres système comprises, à toutes les versions d'Android. */
@Composable
internal fun ViewerWindowCoversBars() {
    FullScreenDialogWindow()
    HostBarsBlackUnderViewer()
}
