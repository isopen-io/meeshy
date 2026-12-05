package me.meeshy.sdk.model

/**
 * Ce qu'une rangée de l'explorateur des langues montre (#21523) : la traduction choisie se déplie SOUS la rangée touchée,
 * jamais dans une carte loin d'elle, et l'aperçu tronqué de cette rangée s'efface pour ne pas redire le même texte. Le
 * texte servi ne se déplie que sous la rangée de SA langue.
 */
public data class LanguageExplorerDisclosure(
    val unfolds: Boolean,
    val showsPreview: Boolean,
) {
    public companion object {
        public fun of(rowCode: String, rowIsSelected: Boolean, servedCode: String?): LanguageExplorerDisclosure {
            val unfolds = rowIsSelected && servedCode != null && servedCode.equals(rowCode, ignoreCase = true)
            return LanguageExplorerDisclosure(unfolds = unfolds, showsPreview = !unfolds)
        }
    }
}
