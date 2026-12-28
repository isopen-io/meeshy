package me.meeshy.app.kernel

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner

/**
 * L'écran s'arrête (téléphone verrouillé, autre appli, autre page) : [onStopped] tout de suite, sans attendre une composition
 * qui ne reprendra qu'au retour ; [onBack] quand il se montre de nouveau.
 */
@Composable
internal fun WhileOffScreen(onStopped: () -> Unit, onBack: () -> Unit = {}) {
    val owner = LocalLifecycleOwner.current
    val stopped by rememberUpdatedState(onStopped)
    val back by rememberUpdatedState(onBack)
    DisposableEffect(owner) {
        var isAway = false
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_STOP -> {
                    isAway = true
                    stopped()
                }
                Lifecycle.Event.ON_START -> if (isAway) {
                    isAway = false
                    back()
                }
                else -> Unit
            }
        }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer) }
    }
}

/** L'activité se recrée (rotation, thème, langue, taille de texte) : l'écran qui part va revenir, ce n'est pas une sortie. */
@Composable
internal fun rememberIsRecreating(): () -> Boolean {
    val context = LocalContext.current
    return remember(context) { { context.isRecreating() } }
}

internal tailrec fun Context.isRecreating(): Boolean = when (this) {
    is Activity -> isChangingConfigurations
    is ContextWrapper -> baseContext.isRecreating()
    else -> false
}
