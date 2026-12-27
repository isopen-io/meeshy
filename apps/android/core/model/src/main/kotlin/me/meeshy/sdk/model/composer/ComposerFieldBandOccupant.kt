package me.meeshy.sdk.model.composer

import me.meeshy.sdk.translation.ConversationTranslationOffer

/**
 * Qui occupe la bande unique au-dessus de la barre (lois 9, 10 et 12 de `docs/product/barre-de-saisie-vue-finale.md`) —
 * miroir d'iOS `ComposerFieldBandOccupant` (Android #24430). Elle vit à l'emplacement où l'éphémère montre ses options,
 * au-dessus de la rangée de saisie, et UNE chose l'occupe à la fois (décisions 1 et 2 du 2026-12-07).
 */
public sealed interface ComposerFieldBandOccupant {
    public data object Mentions : ComposerFieldBandOccupant
    public data object ToolOptions : ComposerFieldBandOccupant
    public data object ProtectionNotice : ComposerFieldBandOccupant

    /** L'offre de tout traduire (#26427), puis sa confirmation. */
    public data class TranslationOffer(val offer: ConversationTranslationOffer) : ComposerFieldBandOccupant
    public data class TextEmojis(val emojis: List<String>) : ComposerFieldBandOccupant
    public data object Empty : ComposerFieldBandOccupant

    public companion object {
        /**
         * [mentionTyped] : un « @nom » est en cours dans le texte. Un hôte qui sert les chips dans la bande les ouvre
         * ([mentionsOpen]) ; un hôte qui montre SA propre liste au-dessus de la barre laisse la bande vide — jamais deux
         * bandes empilées.
         *
         * [emojisAtRest] : l'hôte montre la rangée d'emojis barre au repos (décision 22) ; un hôte posé PAR-DESSUS un
         * média ne la montre que la barre engagée ([engaged] : champ au focus ou texte tapé).
         */
        public fun resolve(
            recording: Boolean,
            panelOpen: Boolean,
            optionsOpen: Boolean = false,
            mentionsOpen: Boolean,
            mentionTyped: Boolean = false,
            noticeShowing: Boolean,
            translationOffer: ConversationTranslationOffer = ConversationTranslationOffer.None,
            textEmojis: List<String>,
            emojisAtRest: Boolean = true,
            engaged: Boolean = true,
        ): ComposerFieldBandOccupant = when {
            recording || panelOpen -> Empty
            mentionsOpen -> Mentions
            mentionTyped -> Empty
            optionsOpen -> ToolOptions
            noticeShowing -> ProtectionNotice
            translationOffer != ConversationTranslationOffer.None -> TranslationOffer(translationOffer)
            !emojisAtRest && !engaged -> Empty
            textEmojis.isNotEmpty() -> TextEmojis(textEmojis)
            else -> Empty
        }
    }
}
