package me.meeshy.app.kernel

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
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
