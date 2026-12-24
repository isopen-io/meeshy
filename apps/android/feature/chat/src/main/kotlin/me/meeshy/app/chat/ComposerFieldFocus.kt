package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.platform.LocalFocusManager

/**
 * Rend le focus sans que le champ du message le reprenne. Avec un clavier physique, Android redonne aussitôt un focus vidé au
 * premier élément qui l'accepte ; si c'est le champ du message, le panneau d'ajout ouvert se ferme tout seul (#26178).
 */
@Stable
internal class ComposerFocusManager(private val focus: FocusManager) : FocusManager by focus {
    var clearing = false
        private set

    override fun clearFocus(force: Boolean) {
        clearing = true
        try {
            focus.clearFocus(force)
        } finally {
            clearing = false
        }
    }
}

@Composable
internal fun rememberComposerFocusManager(): ComposerFocusManager {
    val focus = LocalFocusManager.current
    return remember(focus) { ComposerFocusManager(focus) }
}

/** Le champ du message ne prend pas le focus que [manager] est en train de rendre. */
internal fun Modifier.yieldsClearedFocus(manager: ComposerFocusManager): Modifier = focusProperties { canFocus = !manager.clearing }
