package me.meeshy.ui.component.capture

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.view.View
import android.view.Window
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.DialogWindowProvider

/**
 * Tant qu'il est composé et [active], la fenêtre où il se trouve sort NOIRE de toute capture et de l'aperçu des applications
 * récentes : la feuille la plus proche, sinon l'activité. Il ne retire jamais la protection qu'un autre demande
 * ([SecureWindows]).
 */
@Composable
fun SecureWindow(active: Boolean = true) {
    val view = LocalView.current
    val context = LocalContext.current
    DisposableEffect(active, view, context) {
        val free = if (active) SecureWindows.protect(view.nearestWindow() ?: context.findActivity()?.window) else null
        onDispose { free?.invoke() }
    }
}

private fun View.nearestWindow(): Window? {
    var current: Any? = this
    while (current is View) {
        if (current is DialogWindowProvider) return current.window
        current = current.parent
    }
    return null
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}
