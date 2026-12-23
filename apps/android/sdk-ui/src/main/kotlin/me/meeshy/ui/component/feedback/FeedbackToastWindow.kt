package me.meeshy.ui.component.feedback

import android.graphics.PixelFormat
import android.os.Build
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowManager.LayoutParams
import androidx.activity.ComponentDialog
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCompositionContext
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat

/**
 * La fenêtre du toast (#26116) : une feuille Android vit dans SA fenêtre, au-dessus de celle de l'app, et couvrirait un
 * toast posé à la racine. Ouverte à chaque toast, elle passe devant la dernière feuille. Elle ne prend jamais le focus
 * (le clavier reste ouvert), n'assombrit rien, et n'a que la taille de la pastille : le reste de l'écran se touche.
 */
@Composable
internal fun FeedbackToastWindow(content: @Composable () -> Unit) {
    val host = LocalView.current
    val composition = rememberCompositionContext()
    val shown by rememberUpdatedState(content)
    DisposableEffect(host) {
        val view = ComposeView(host.context).apply {
            setParentCompositionContext(composition)
            setContent { shown() }
        }
        val dialog = ComponentDialog(host.context, android.R.style.Theme_Translucent_NoTitleBar)
        dialog.setCancelable(false)
        dialog.setContentView(view)
        dialog.window?.run {
            WindowCompat.setDecorFitsSystemWindows(this, false)
            setFormat(PixelFormat.TRANSLUCENT)
            setWindowAnimations(0)
            setGravity(Gravity.TOP or Gravity.CENTER_HORIZONTAL)
            clearFlags(LayoutParams.FLAG_DIM_BEHIND)
            addFlags(
                LayoutParams.FLAG_NOT_FOCUSABLE or LayoutParams.FLAG_NOT_TOUCH_MODAL or
                    LayoutParams.FLAG_LAYOUT_IN_SCREEN or LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            )
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                attributes = attributes.apply { layoutInDisplayCutoutMode = LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES }
            }
            setLayout(WRAP_CONTENT, WRAP_CONTENT)
        }
        if (host.isAttachedToWindow) dialog.show()
        onDispose {
            dialog.dismiss()
            view.disposeComposition()
        }
    }
}
