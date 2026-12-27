package me.meeshy.sdk.suggestedreplies

/**
 * Les langues de réponse que Gemini Nano rédige (#22923). Google ne valide officiellement que l'anglais et le coréen, et
 * le coréen n'est pas une langue de Meeshy : toute autre langue retombe sur le plancher tant qu'elle n'a pas été mesurée
 * sur Pixel 10, Pixel 11 et Galaxy S26. Ouvrir une langue, c'est l'ajouter ici, avec sa mesure dans l'issue.
 */
internal val GEMINI_NANO_SUGGESTED_REPLY_LANGUAGES: Set<String> = setOf("en")

/** « pt-BR », « pt_BR » et « PT » se lisent « pt » : une liste d'autorisation porte des langues, pas des régions. */
internal fun suggestedReplyBaseLanguage(replyLanguage: String): String =
    replyLanguage.substringBefore('-').substringBefore('_').lowercase()
