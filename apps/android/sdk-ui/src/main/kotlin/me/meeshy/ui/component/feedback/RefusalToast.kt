package me.meeshy.ui.component.feedback

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import me.meeshy.sdk.model.feedback.FeedbackToastKind

/**
 * Dit un refus (mot de passe, code) dans la pastille qui descend du haut, jamais dans la page (#26116, iso iOS #26115).
 * Une rotation ne le redit pas. Rend `false` sans pile de toasts (aperçu, test) : l'appelant l'écrit alors à sa place.
 */
@Composable
public fun refusalSaidByToast(message: String?, kind: FeedbackToastKind = FeedbackToastKind.WARNING): Boolean {
    val center = LocalFeedbackToastCenter.current ?: return false
    var said by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(message) {
        if (message == said) return@LaunchedEffect
        said = message
        if (message != null) center.show(message, kind)
    }
    return true
}
