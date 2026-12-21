package me.meeshy.ui.component.viewer

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import me.meeshy.ui.component.chrome.StatusBarIconsOverDark

/**
 * **Sous Android 9 et 10, la fenêtre d'un dialogue ne couvre pas tout l'écran** (#21926, mesuré sur le S8, API 28) :
 * malgré `FLAG_LAYOUT_NO_LIMITS`, son cadre s'arrête sous la barre d'état (une bande du fil restait visible au-dessus
 * de la visionneuse) et au-dessus de la barre de navigation (le composeur transparaissait). Ce que la visionneuse ne peut
 * pas couvrir, l'activité le voile : sa vue racine reçoit un premier plan noir — qui recouvre aussi le fond de ses barres —
 * et ses icônes passent au clair, le temps que la visionneuse est montée ; tout reprend ensuite ce qu'il était.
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
        val decor = window.decorView
        val controller = WindowCompat.getInsetsController(window, decor)
        val foregroundBefore = decor.foreground
        val lightNavigationBefore = controller.isAppearanceLightNavigationBars
        decor.foreground = ColorDrawable(Color.BLACK)
        controller.isAppearanceLightNavigationBars = false
        onDispose {
            decor.foreground = foregroundBefore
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
