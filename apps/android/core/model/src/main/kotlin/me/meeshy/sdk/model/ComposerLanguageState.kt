package me.meeshy.sdk.model

import me.meeshy.sdk.translation.ComposeLanguageMemory

/**
 * **La langue d'un brouillon** (#26317, #26727) : ce que l'auteur en décide, sinon la dernière langue écrite dans la
 * conversation, sinon la langue de l'interface. Aucune détection ne la change ; une autre langue reconnue pose une
 * question à l'envoi ([me.meeshy.sdk.translation.ComposeLanguageGate]).
 */
public data class ComposerLanguageState(
    /** Choisie à la pastille : elle reste d'un envoi à l'autre ; dans une conversation, son texte parti, elle y est retenue. */
    val chosen: String? = null,
    /** Choisie pour CE brouillon : la question ne se pose pas. */
    val isDeclaredByHand: Boolean = false,
    /** La réponse à la question : hors d'une conversation, elle ne vaut que pour ce brouillon. */
    val answered: String? = null,
    /** La dernière langue écrite dans la conversation ; `null` partout ailleurs, où l'interface garde son rang. */
    val remembered: String? = null,
) {
    /**
     * Ce que la pastille affiche, et ce qui part. Sous la décision de l'auteur, [ComposeLanguageMemory] descend les
     * rangs : la langue retenue, puis l'interface.
     */
    public fun display(interfaceLanguage: String): String = answered ?: chosen
        ?: ComposeLanguageMemory.resolve(chosen = null, draft = null, remembered = remembered, interfaceLanguage = interfaceLanguage).language

    public fun withManualPick(code: String): ComposerLanguageState = copy(chosen = code, isDeclaredByHand = true, answered = null)

    public fun withAnswer(code: String): ComposerLanguageState = copy(answered = code)

    /** Le brouillon est parti, ou un autre prend sa place. */
    public fun forNextDraft(): ComposerLanguageState = copy(isDeclaredByHand = false, answered = null)

    /**
     * Le brouillon est parti dans une conversation : elle retient la langue du texte envoyé (choisie, répondue ou par
     * défaut), le brouillon suivant s'ouvre dessus et la question peut se reposer. Un envoi sans texte ne lui apprend rien.
     */
    public fun afterSendingInConversation(text: String, interfaceLanguage: String): ComposerLanguageState {
        val kept = ComposeLanguageMemory.remember(text, sent = display(interfaceLanguage), remembered = remembered)
        return if (text.isBlank()) forNextDraft().copy(remembered = kept) else ComposerLanguageState(remembered = kept)
    }

    /** Vider le champ finit le brouillon : la réponse donnée pour lui tombe, un choix à la pastille reste. */
    public fun onDraftChanged(draft: String): ComposerLanguageState = if (draft.isBlank()) copy(answered = null) else this
}
