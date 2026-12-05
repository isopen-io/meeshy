package me.meeshy.ui.component.bubble

import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.ui.R

/** L'étiquette de test du bouton « Retranscrire » d'une transcription déjà révélée. */
internal const val BUBBLE_RETRANSCRIBE_TAG: String = "bubbleRetranscribe"

/**
 * « Retranscrire » (iOS `retranscribeButton`) : redemande la transcription d'un vocal déjà transcrit. En bas à droite, en gras,
 * sans icône ; pendant l'attente, l'indicateur se pose devant le texte (#21749). Jamais offert pour un vocal protégé ou pas
 * encore envoyé (l'hôte ne passe [onClick] que s'il est permis).
 */
@Composable
internal fun RetranscribeButton(onColor: Color, enabled: Boolean, onClick: () -> Unit) {
    TranscriptionActionRow(onClick = onClick, enabled = enabled) {
        if (!enabled) {
            CircularProgressIndicator(
                modifier = Modifier.size(12.dp),
                strokeWidth = 1.5.dp,
                color = onColor.copy(alpha = 0.5f),
            )
        }
        Text(
            text = stringResource(R.string.media_audio_retranscribe),
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.Bold,
            color = onColor.copy(alpha = if (enabled) 0.6f else 0.3f),
        )
    }
}
