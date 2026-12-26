package me.meeshy.sdk.translation

import me.meeshy.sdk.lang.LanguageCodeNormalizer

/**
 * **Ce qu'un écran propose sous un contenu : « Voir en français », « Voir l'original », ou rien (#26314).**
 *
 * L'écran dit une fois ce que la personne lit, ses réglages et ce qu'il a le droit de demander ; chaque contenu n'y ajoute
 * que ses langues, la version qu'on y a choisie et ce que l'appareil sait de ses demandes. Miroir de
 * `packages/shared/utils/translation-offer.ts`, qui fait foi (vecteurs `translation-offer.vectors.json`).
 */
data class TranslationOffer(
    val settings: TranslationDisplaySettings.Settings,
    val interfaceLanguage: String,
    val readerLanguages: List<String>,
    /** Un moteur a le droit de traduire ce contenu, et sait le faire. */
    val canRequest: Boolean = false,
    /** Les langues demandées pour ce contenu, pas encore arrivées ; pour un hôte qui ne remet pas encore ses [requests]. */
    val runningLanguages: List<String> = emptyList(),
    /** Les entrées du registre pour ce contenu, dans sa version courante : la loi dit ce qu'elles deviennent (#26426). */
    val requests: List<TranslationRequestLedger.Entry> = emptyList(),
    /** Le réseau de l'appareil : une demande gardée hors ligne se dit en attente, pas en cours. */
    val isOnline: Boolean = true,
) {
    /** [chosen] : la langue choisie sur CE contenu ; la langue d'origine y vaut « l'original ». */
    fun action(
        kind: TranslationDisplay.ContentKind,
        originalLanguage: String?,
        languages: List<String>,
        chosen: String?,
    ): TranslationAction {
        val action = TranslationAction.resolve(
            TranslationDisplay.Input(
                kind = kind,
                originalLanguage = originalLanguage,
                translations = languages.associateWith { TranslationDisplay.Stored(it) },
                interfaceLanguage = interfaceLanguage,
                readerLanguages = readerLanguages,
                choice = chosen?.let { choice(it, originalLanguage, languages) },
                conversationDisplay = settings.conversation,
                accountDisplay = settings.account,
                defaultRules = settings.rules,
            ),
            canRequest = canRequest,
            requests = requests,
            isOnline = isOnline,
        )
        val isUnderWay = action is TranslationAction.Translate && action.state == TranslationAction.State.REQUEST &&
            action.language isIn runningLanguages
        return if (isUnderWay) (action as TranslationAction.Translate).copy(state = TranslationAction.State.PENDING) else action
    }

    /** La langue choisie, tant qu'elle vaut encore quelque chose : l'original, une version servie, ou une qui arrive. */
    fun standingChoice(chosen: String?, originalLanguage: String?, languages: List<String>): String? =
        chosen?.takeIf { choice(it, originalLanguage, languages) != null }

    /** Une langue choisie qui n'est ni là ni en route n'attend plus rien : la demande a échoué, elle se repropose. */
    private fun choice(chosen: String, originalLanguage: String?, languages: List<String>): TranslationDisplay.Choice? = when {
        originalLanguage != null && chosen isIn listOf(originalLanguage) -> TranslationDisplay.Choice.Original
        chosen isIn languages || chosen isIn underWay -> TranslationDisplay.Choice.Language(chosen)
        else -> null
    }

    private val underWay: List<String>
        get() = runningLanguages + requests.filterNot { it.request.state.isSettled }.map { it.request.targetLanguage }

    private infix fun String.isIn(languages: List<String>): Boolean {
        val key = LanguageCodeNormalizer.normalizeForDedup(this)
        return languages.any { LanguageCodeNormalizer.normalizeForDedup(it) == key }
    }
}
