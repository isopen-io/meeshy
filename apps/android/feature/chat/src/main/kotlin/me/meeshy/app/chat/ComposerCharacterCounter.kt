package me.meeshy.app.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.ComposerCounterState
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Le compteur à l'écran : un témoin le désigne sans dépendre de ce qu'il affiche. */
internal const val COMPOSER_CHARACTER_COUNTER_TAG: String = "composer-character-counter"

/**
 * Le compteur de la loi 13, posé AU-DESSUS du bouton de droite (B4, iOS `ComposerCharacterCounter` sur
 * `ComposerTrailingActions`) : monospace semibold 11, qui compte ce qui reste puis rouge en négatif, apparition et
 * disparition en fondu. La loi vit dans [me.meeshy.sdk.model.composer.ComposerCounterLaw].
 */
@Composable
internal fun ComposerCharacterCounter(state: ComposerCounterState, modifier: Modifier = Modifier) {
    val visible = state as? ComposerCounterState.Visible
    // Le dernier compte se dessine encore pendant le fondu de sortie : relu à `null`, il disparaîtrait d'un coup.
    val shown = remember { RetainedCount() }
    visible?.let { shown.state = it }
    AnimatedVisibility(visible = visible != null, enter = fadeIn(), exit = fadeOut(), modifier = modifier) {
        shown.state?.let { drawn ->
            val spoken = spokenCounter(drawn.spoken)
            Text(
                text = drawn.label,
                color = if (drawn.overLimit) MeeshyTheme.tokens.error else MeeshyTheme.tokens.textSecondary,
                fontSize = 11.sp,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                modifier = Modifier
                    // La barre est transparente : le compteur porte son fond (#25712).
                    .background(MeeshyTheme.tokens.backgroundSecondary, RoundedCornerShape(MeeshyRadius.sm))
                    .padding(horizontal = MeeshySpacing.xs)
                    .testTag(COMPOSER_CHARACTER_COUNTER_TAG)
                    .semantics { contentDescription = spoken },
            )
        }
    }
}

/** Le dernier compte affiché : le fondu de sortie le dessine encore. */
private class RetainedCount(var state: ComposerCounterState.Visible? = null)

/** Ce que TalkBack dit du compteur (iOS `ComposerCharacterBudget.spoken`) : le reste, ou le dépassement et l'envoi éteint. */
@Composable
private fun spokenCounter(spoken: ComposerCounterState.Spoken): String = when (spoken) {
    is ComposerCounterState.Spoken.Remaining -> stringResource(R.string.composer_counter_remaining_spoken, spoken.count)
    is ComposerCounterState.Spoken.Exceeded -> stringResource(R.string.composer_counter_exceeded_spoken, spoken.count)
}
