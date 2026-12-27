package me.meeshy.sdk.model

/**
 * **La langue d'un brouillon** (#26317) : la langue de l'interface, sauf si l'auteur en décide autrement. Aucune
 * détection ne la change ; une autre langue reconnue pose une question à l'envoi
 * ([me.meeshy.sdk.translation.ComposeLanguageGate]).
 */
public data class ComposerLanguageState(
    /** Choisie à la pastille : elle reste tant que la barre est ouverte, d'un envoi à l'autre. */
    val chosen: String? = null,
    /** Choisie pour CE brouillon : la question ne se pose pas. */
    val isDeclaredByHand: Boolean = false,
    /** La réponse à la question : elle ne vaut que pour ce brouillon. */
    val answered: String? = null,
) {
    /** Ce que la pastille affiche, et ce qui part. */
    public fun display(interfaceLanguage: String): String = answered ?: chosen ?: interfaceLanguage

    public fun withManualPick(code: String): ComposerLanguageState = ComposerLanguageState(chosen = code, isDeclaredByHand = true)

    public fun withAnswer(code: String): ComposerLanguageState = copy(answered = code)

    /** Le brouillon est parti, ou un autre prend sa place. */
    public fun forNextDraft(): ComposerLanguageState = ComposerLanguageState(chosen)

    /** Vider le champ finit le brouillon : la réponse donnée pour lui tombe, un choix à la pastille reste. */
    public fun onDraftChanged(draft: String): ComposerLanguageState = if (draft.isBlank()) copy(answered = null) else this
}
