package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import me.meeshy.sdk.model.MessageEffectSection
import me.meeshy.sdk.model.composer.ComposerCapability
import me.meeshy.sdk.model.composer.ComposerConfiguration
import me.meeshy.sdk.model.composer.ComposerLineStage
import me.meeshy.sdk.model.composer.ComposerOneLineLayout
import me.meeshy.sdk.model.composer.ComposerToolbarLaw
import me.meeshy.sdk.model.composer.ComposerWandMenu

/** Ce que la ligne pose, et ce que l'hôte offre : lu une fois par frappe, jamais recalculé ailleurs. */
@Immutable
internal data class ComposerLine(
    val placement: ComposerOneLineLayout.Placement,
    val offer: ComposerOneLineLayout.Offer,
)

/**
 * La disposition de la ligne pour le texte en cours (B1–B5). Le palier garde la mémoire du précédent : supprimer un
 * caractère au seuil ne fait pas redescendre la ligne ([ComposerOneLineLayout.HYSTERESIS]). Pendant une prise vocale
 * ([recording]), le micro quitte le champ et la photo de sa fin reste posée (I2, I5, #24433).
 */
@Composable
internal fun rememberComposerLine(
    text: String,
    fieldFocused: Boolean,
    offer: ComposerOneLineLayout.Offer,
    editing: Boolean,
    recording: Boolean = false,
    /** Un vocal est joint : sa langue se choisit même sans texte. */
    audioAttached: Boolean = false,
): ComposerLine {
    var previous by remember { mutableStateOf(ComposerLineStage.SHORT) }
    val stage = remember(text, previous) { ComposerOneLineLayout.stage(text, previous) }
    SideEffect { if (stage != previous) previous = stage }
    val words = remember(text) { ComposerToolbarLaw.wordCount(text) }
    val hasText = text.isNotBlank()
    return remember(stage, fieldFocused, words, hasText, editing, offer, recording, audioAttached) {
        val context = ComposerOneLineLayout.Context(
            stage = stage,
            fieldFocused = fieldFocused,
            wordCount = words,
            hasText = hasText,
            editing = editing,
            offer = offer,
            recording = recording,
            audioAttached = audioAttached,
        )
        ComposerLine(ComposerOneLineLayout.placement(context), offer)
    }
}

/** Les effets que la baguette offre sur cette surface : ce que le réglage ouvre, rien d'autre (loi 8). */
internal fun wandOffer(configuration: ComposerConfiguration): ComposerWandMenu.Offer {
    val effects = configuration.offers(ComposerCapability.EFFECTS)
    return ComposerWandMenu.Offer(
        ephemeral = configuration.offers(ComposerCapability.EPHEMERAL),
        blur = configuration.offers(ComposerCapability.BLUR),
        viewOnce = configuration.offers(ComposerCapability.VIEW_ONCE),
        appearance = effects && MessageEffectSection.ENTRY in configuration.effectSections,
        continuous = effects && MessageEffectSection.PERMANENT in configuration.effectSections,
    )
}
