package me.meeshy.app.kernel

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
import me.meeshy.ui.component.capture.SecureWindows

/**
 * Le pendant Android du `KernelPrivacyShield` d'iOS (#23850) : tant que le Kernel est à l'écran, sa fenêtre sort NOIRE
 * de toute capture et de l'aperçu du sélecteur d'apps. Le Kernel se présente en feuille, donc dans SA fenêtre : le
 * drapeau se pose sur la fenêtre la plus proche, jamais sur celle de l'activité dessous. Dans le panneau d'ajout, cette
 * fenêtre est celle du fil : en se fermant, le Kernel n'en retire pas la protection qu'un autre demande ([SecureWindows]).
 */
@Composable
internal fun KernelSecureWindow() {
    val view = LocalView.current
    val context = LocalContext.current
    DisposableEffect(view, context) {
        val free = SecureWindows.protect(view.nearestWindow() ?: context.findActivity()?.window)
        onDispose { free() }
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
