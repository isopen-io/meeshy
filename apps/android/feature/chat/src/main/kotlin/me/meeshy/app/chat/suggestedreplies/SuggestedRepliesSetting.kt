package me.meeshy.app.chat.suggestedreplies

/**
 * Le réglage des réponses suggérées, en UN seul endroit (décision D4 : activées). Le réglage visible de l'utilisateur
 * (#22911) remplacera cette constante ; aucun autre site ne la lit.
 */
internal object SuggestedRepliesSetting {
    const val ENABLED: Boolean = true
}
