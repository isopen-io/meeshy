package me.meeshy.ui.component.audio

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay

/** Sous ce délai, un chargement n'est pas une attente : le bouton passe de la lecture à la pause sans roue (#25952). */
private const val LOADING_GRACE_MS = 300L

/**
 * La roue d'un chargement est-elle due ? Le moteur passe par « charge » à CHAQUE lancement, fichier en cache compris :
 * montrée d'emblée, elle clignotait entre deux rebonds. Pendant la grâce le bouton garde sa face lecture.
 */
@Composable
internal fun rememberLoadingIsDue(isLoading: Boolean): Boolean {
    var due by remember(isLoading) { mutableStateOf(false) }
    LaunchedEffect(isLoading) {
        if (!isLoading) return@LaunchedEffect
        delay(LOADING_GRACE_MS)
        due = true
    }
    return isLoading && due
}
