package me.meeshy.sdk.model.reading.mode

/**
 * Les vignettes « Affichage » de la page « Réglages » (planche, loi 5) : Automatique, Bulles, Script, Focal, Résumé, Rivière.
 * Un affichage qui ne s'ouvrira JAMAIS ici est absent ; la Rivière d'un groupe encore trop petit reste à sa place, avec sa raison.
 */
public object ReadingModeTiles {

    private val ORDER: List<ConversationReadingMode> = listOf(
        ConversationReadingMode.BUBBLES,
        ConversationReadingMode.SCRIPT,
        ConversationReadingMode.FOCAL,
        ConversationReadingMode.SUMMARY,
        ConversationReadingMode.RIVER,
    )

    /** [entries] vient de [ReadingModeMenuModel] ; vide quand il ne reste rien à choisir. */
    public fun of(entries: List<ReadingModeMenuEntry>): List<ReadingModeMenuEntry> {
        val auto = entries.firstOrNull { it.choice == ReadingModeChoice.Auto } ?: return emptyList()
        val modes = ORDER.mapNotNull { mode -> entries.firstOrNull { it.choice == ReadingModeChoice.Mode(mode) } }.filter(::mayOpen)
        val hasChoice = modes.any { !it.isDisabled && it.choice != ReadingModeChoice.Mode(ConversationReadingMode.BUBBLES) }
        return if (hasChoice) listOf(auto) + modes else emptyList()
    }

    private fun mayOpen(entry: ReadingModeMenuEntry): Boolean = when (entry.reason) {
        LensUnavailableReason.RiverNever, LensUnavailableReason.Generic, LensUnavailableReason.NotYetRendered -> false
        is LensUnavailableReason.RiverThresholdOnly, is LensUnavailableReason.RiverBelowThreshold, null -> true
    }
}
