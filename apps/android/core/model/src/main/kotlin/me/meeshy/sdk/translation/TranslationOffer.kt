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
    ): TranslationAction = TranslationAction.resolve(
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

    /** Une demande vers cette langue n'est pas encore conclue. */
    fun isUnderWay(language: String): Boolean =
        language isIn requests.filterNot { it.request.state.isSettled }.map { it.request.targetLanguage }

    /** La langue choisie, tant qu'elle vaut encore quelque chose : l'original, une version servie, ou une qui arrive. */
    fun standingChoice(chosen: String?, originalLanguage: String?, languages: List<String>): String? =
        chosen?.takeIf { choice(it, originalLanguage, languages) != null }

    /** Une langue choisie qui n'est ni là ni en route n'attend plus rien : la demande a échoué, elle se repropose. */
    private fun choice(chosen: String, originalLanguage: String?, languages: List<String>): TranslationDisplay.Choice? = when {
        originalLanguage != null && chosen isIn listOf(originalLanguage) -> TranslationDisplay.Choice.Original
        chosen isIn languages || isUnderWay(chosen) -> TranslationDisplay.Choice.Language(chosen)
        else -> null
    }

    private infix fun String.isIn(languages: List<String>): Boolean {
        val key = LanguageCodeNormalizer.normalizeForDedup(this)
        return languages.any { LanguageCodeNormalizer.normalizeForDedup(it) == key }
    }
}

/**
 * Ce que l'appareil sait des demandes d'UN contenu, et le réseau pour les lire (#26426). La marque en tire ce qu'elle dit :
 * en cours, en attente du réseau, à retenter, indisponible.
 */
data class TranslationUnderWay(val requests: List<TranslationRequestLedger.Entry>, val isOnline: Boolean) {
    companion object {
        /** Une bascule du réseau ne redessine rien quand aucune demande n'attend de partir ; une demande aboutie ne dit plus rien. */
        fun of(requests: List<TranslationRequestLedger.Entry>, isOnline: Boolean): TranslationUnderWay {
            val telling = requests.filter { !it.request.state.isSettled || it.request.state == TranslationRequest.State.FAILED }
                .sortedBy { it.request.requestedAt }
            return TranslationUnderWay(telling, isOnline || telling.none { it.isToSend })
        }
    }
}
