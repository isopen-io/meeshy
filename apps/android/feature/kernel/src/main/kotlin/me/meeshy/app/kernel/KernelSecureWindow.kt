package me.meeshy.app.kernel

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.view.View
import android.view.Window
import android.view.WindowManager
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.DialogWindowProvider

/**
 * Le pendant Android du `KernelPrivacyShield` d'iOS (#23850) : tant que le Kernel est à l'écran, sa fenêtre sort NOIRE
 * de toute capture et de l'aperçu du sélecteur d'apps. Le Kernel se présente en feuille, donc dans SA fenêtre : le
 * drapeau se pose sur la fenêtre la plus proche, jamais sur celle de l'activité dessous. Il ne se retire que s'il a
 * été posé ici : une fenêtre déjà protégée par un autre écran le reste.
 */
@Composable
internal fun KernelSecureWindow() {
    val view = LocalView.current
    val context = LocalContext.current
    DisposableEffect(view, context) {
        val window = view.nearestWindow() ?: context.findActivity()?.window
        val posedHere = window != null && (window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE) == 0
        if (posedHere) window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        onDispose { if (posedHere) window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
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
